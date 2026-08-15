// lib/review.js —— AI 图纸审核流程编排
// 视觉模型读图找问题 → 程序校验页码与证据 → DeepSeek 按需复核文字 → 生成《图纸 AI 审核报告》
const fs = require('fs');
const path = require('path');
const models = require('./models');
const { readRegistry } = require('./registry');

const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'uploads');

// 对用户友好的业务错误
class ReviewError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReviewError';
  }
}

const VISION_PROMPT = `你是专业的机械图纸审核工程师。请仔细查看这张图纸，找出其中可能存在的设计问题或标注问题。
只输出 JSON，不要输出其他内容。格式如下：
{"problems":[{"page":页码,"issue":"问题描述","evidence":"证据：图纸上具体的位置/文字标注/尺寸数值","suggestion":"修改建议","verify":true或false}]}

要求：
1. page 必须是本图所在页面的页码（1、2、3……），与要求审核的页面对应。
2. evidence 必须写清楚证据来自图纸的哪个位置或哪些文字标注，不能为空。
3. 只有当证据依赖图纸上的具体文字或数字（如尺寸、公差、技术要求等）时，verify 设为 true，表示需要复核文字。
4. 图纸没有问题时应输出 problems 空数组。
5. 无法确定证据的问题不要输出。`;

const DEEPSEEK_PROMPT = (pageText, issue, evidence) => `你是图纸审核助手。下面是从图纸某一页提取的文字内容，以及视觉模型给出的一个问题。请复核其中的文字信息是否与图纸一致。
只输出 JSON，不要输出其他内容，格式：{"consistent":true或false,"note":"说明"}

图纸文字（OCR 提取，可能有误差）：
"""
${pageText}
"""

待复核问题：${issue}
待复核证据：${evidence}

请判断：证据中的文字/数字与图纸文字是否一致？一致输出 consistent=true；不一致或无法确认输出 consistent=false，并在 note 中简要说明差异。`;

// 渲染某页为 PNG 图片
function renderPagePng(mupdf, doc, pageIndex) {
  const pixmap = doc.loadPage(pageIndex).toPixmap(
    mupdf.Matrix.scale(1.5, 1.5),
    mupdf.ColorSpace.DeviceRGB,
    false,
    true
  );
  return Buffer.from(pixmap.asPNG());
}

// 提取某页文字（供 DeepSeek 复核；失败返回空串）
function extractPageText(mupdf, doc, pageIndex) {
  try {
    const st = doc.loadPage(pageIndex).toStructuredText('preserve-whitespace');
    return st.asText() || '';
  } catch {
    return '';
  }
}

// 校验单条问题：页码必须等于当前正在审核的页、证据与描述完整
// 缺证据 / 页码错误 / 内容不完整 → 返回 null，不作为有效结果
function validateProblem(raw, expectedPage) {
  if (!raw || typeof raw !== 'object') return null;
  const page = Number(raw.page);
  const issue = String(raw.issue || '').trim();
  const evidence = String(raw.evidence || '').trim();
  const suggestion = String(raw.suggestion || '').trim();
  // 页码必须与「当前正在审核的页」严格一致，防止问题被标到错误页面
  if (!Number.isInteger(page) || page !== expectedPage) return null;
  if (issue.length < 4 || evidence.length < 4) return null;
  return {
    page,
    issue,
    evidence,
    suggestion: suggestion || '建议由工程人员核对后确定',
    verify: Boolean(raw.verify),
    verifyStatus: '未复核',
  };
}

// 解析视觉模型输出并过滤出有效问题
// 返回 { valid: 通过校验的问题, rawCount: 模型声称的问题总数 }
function parseProblems(rawText, expectedPage) {
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    // 兼容模型偶尔把 JSON 包在代码块中的情况
    const m = String(rawText).match(/\{[\s\S]*\}/);
    if (m) {
      try {
        data = JSON.parse(m[0]);
      } catch {
        data = null;
      }
    }
  }
  if (!data || !Array.isArray(data.problems)) return { valid: [], rawCount: 0 };
  const valid = [];
  for (const raw of data.problems) {
    const p = validateProblem(raw, expectedPage);
    if (p) valid.push(p);
  }
  return { valid, rawCount: data.problems.length };
}

function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const m = String(text).match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * 运行 AI 审核
 * @param {{id:string, provider:'gemini'|'k3'}} opts
 * @returns {Promise<{fileName, pageCount, reviewedAt, conclusion, problems}>}
 */
async function runReview({ id, provider }) {
  const vision = models.resolveProvider(provider);
  const visionName = vision.name === 'gemini' ? 'Gemini' : 'K3';
  if (!vision.apiKey) {
    throw new ReviewError(`未配置 ${visionName} 密钥，请先在「设置」中填写`);
  }
  if (vision.name === 'k3' && !vision.baseUrl) {
    throw new ReviewError('K3 接口地址未配置，请在「设置」中填写 baseUrl');
  }
  const deepseek = models.resolveDeepSeek();

  const pdfPath = path.join(UPLOAD_DIR, `${id}.pdf`);
  if (!fs.existsSync(pdfPath)) {
    throw new ReviewError('图纸文件不存在，请重新上传');
  }
  const pdfBuffer = fs.readFileSync(pdfPath);

  const mupdf = await import('mupdf');
  const doc = mupdf.Document.openDocument(new Uint8Array(pdfBuffer), 'application/pdf');

  const validProblems = [];
  let totalRawCount = 0;
  let pageCount;
  try {
    pageCount = doc.countPages();
    // 1. 逐页：渲染图片 → 视觉模型找问题 → 程序校验（页码必须等于当前审核的页）
    for (let i = 0; i < pageCount; i++) {
      const pagePng = renderPagePng(mupdf, doc, i);
      let rawText;
      try {
        rawText =
          vision.name === 'gemini'
            ? await models.callGemini(vision, VISION_PROMPT, pagePng)
            : await models.callK3(vision, VISION_PROMPT, pagePng);
      } catch (e) {
        throw new ReviewError(`${visionName} 审核失败：${e.message}`);
      }
      const { valid, rawCount } = parseProblems(rawText, i + 1);
      validProblems.push(...valid);
      totalRawCount += rawCount;
    }

    // 2. DeepSeek V4 Pro 按需复核：仅对标记需核对文字的问题，只传该页文字
    for (const p of validProblems) {
      if (!p.verify) continue;
      if (!deepseek.apiKey) {
        p.verifyStatus = '文字复核未执行（未配置 DeepSeek 密钥）';
        continue;
      }
      try {
        const pageText = extractPageText(mupdf, doc, p.page - 1).slice(0, 4000);
        if (!pageText) {
          p.verifyStatus = '文字复核未执行（该页无可用文字）';
          continue;
        }
        const resultText = await models.callDeepSeekText(
          deepseek,
          DEEPSEEK_PROMPT(pageText, p.issue, p.evidence)
        );
        const res = safeParseJson(resultText);
        if (res && res.consistent === true) {
          p.verifyStatus = '文字复核：一致';
        } else if (res && res.consistent === false) {
          p.verifyStatus = '文字复核：发现不一致，需人工确认';
          if (res.note) {
            p.evidence = `${p.evidence}（复核提示：${res.note}）`;
          }
        } else {
          p.verifyStatus = '文字复核：无法确认';
        }
      } catch (e) {
        p.verifyStatus = `文字复核未执行（${e.message}）`;
      }
    }
  } finally {
    doc.destroy();
  }

  // 3. 处理结果：模型明确「无问题」（空数组）→ 有效空结果；声称有问题但全部无效 → 明确失败
  const registry = readRegistry();
  const originalName = registry.uploads[id]?.originalName || '未命名图纸';
  const model = vision.name === 'gemini' ? 'Gemini 3.7 Flash' : 'K3 high（Kimi）';

  if (validProblems.length === 0) {
    if (totalRawCount === 0) {
      // 图纸没有识别到问题，属于有效空结果，不是失败
      return {
        id,
        fileName: originalName,
        pageCount,
        reviewedAt: new Date().toISOString(),
        model,
        conclusion: '待工程确认',
        problems: [],
        noIssues: true,
      };
    }
    throw new ReviewError('识别到的问题均缺少有效证据或页码，无法生成有效报告）');
  }

  validProblems.sort((a, b) => a.page - b.page);

  // 4. 生成《图纸 AI 审核报告》，结论统一写「待工程确认」
  return {
    id,
    fileName: originalName,
    pageCount,
    reviewedAt: new Date().toISOString(),
    model,
    conclusion: '待工程确认',
    problems: validProblems,
  };
}

module.exports = { runReview, ReviewError, parseProblems, validateProblem };
