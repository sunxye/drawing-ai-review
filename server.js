// 图纸AI审核助手 —— 本地服务入口
// 第 3 步：AI 图纸审核（上传与预览在第 2 步已完成）
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const { parseAndPreview } = require('./lib/pdf');
const { readRegistry, writeRegistry } = require('./lib/registry');
const { runReview, ReviewError } = require('./lib/review');
const models = require('./lib/models');
const reportLib = require('./lib/report');

const app = express();
const PORT = 3000;
const MAX_SIZE_MB = 20;

// 私有数据目录（仅本机保存，已被 gitignore 忽略，页面不会暴露路径）
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads'); // 原 PDF
const PREVIEW_DIR = path.join(DATA_DIR, 'previews'); // 首页预览图

for (const dir of [DATA_DIR, UPLOAD_DIR, PREVIEW_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

// 判断文件头是否为 PDF（魔数 %PDF），比扩展名/类型更可靠
function isPdfBuffer(buf) {
  return buf.length > 4 && buf.subarray(0, 4).toString('latin1') === '%PDF';
}

// 上传：先收进内存，校验通过后再写入私有目录
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SIZE_MB * 1024 * 1024, files: 1 },
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 上传 PDF：校验 → 解析页数 / 渲染首页 → 存入私有目录（全程不调用 AI）
app.post('/api/upload', (req, res) => {
  upload.single('pdf')(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `文件过大，请选择 ${MAX_SIZE_MB}MB 以内的 PDF` });
      }
      return res.status(400).json({ error: `上传失败：${err.message}` });
    }

    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: '未收到文件，请选择 PDF 后再上传' });
    }
    if (!isPdfBuffer(file.buffer)) {
      return res.status(400).json({ error: '请选择 PDF 文件' });
    }

    let parsed;
    try {
      parsed = await parseAndPreview(file.buffer);
    } catch (e) {
      return res.status(400).json({ error: '无法解析该 PDF 文件，请确认文件未损坏' });
    }

    const id = crypto.randomBytes(8).toString('hex');
    // 原始文件名仅用于页面展示；multer 对中文名按 latin1 解码，需转回 UTF-8
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');

    fs.writeFileSync(path.join(UPLOAD_DIR, `${id}.pdf`), file.buffer);
    fs.writeFileSync(path.join(PREVIEW_DIR, `${id}.png`), parsed.previewPng);

    const registry = readRegistry();
    registry.uploads[id] = {
      originalName,
      pageCount: parsed.pageCount,
      uploadedAt: new Date().toISOString(),
    };
    writeRegistry(registry);

    res.json({
      id,
      fileName: originalName,
      pageCount: parsed.pageCount,
      previewUrl: `/api/preview/${id}`,
    });
  });
});

// 返回首页预览图（按上传记录校验 ID，避免路径穿越）
app.get('/api/preview/:id', (req, res) => {
  const id = req.params.id;
  const registry = readRegistry();
  if (!registry.uploads[id]) {
    return res.status(404).json({ error: '预览不存在' });
  }
  res.sendFile(path.join(PREVIEW_DIR, `${id}.png`));
});

// 配置状态（只含是否已配置，绝不返回密钥）
app.get('/api/config', (req, res) => {
  res.json(models.getConfigStatus());
});

// 保存密钥到本地私有配置文件 config/local.json（不入代码、不入数据库）
app.post('/api/settings', (req, res) => {
  const { provider, geminiApiKey, k3ApiKey, deepseekApiKey, k3BaseUrl } = req.body || {};
  if (provider !== 'gemini' && provider !== 'k3') {
    return res.status(400).json({ error: '模型组合无效，仅支持 Gemini + DeepSeek 或 K3 + DeepSeek' });
  }
  models.saveLocalConfig({
    provider,
    geminiApiKey: typeof geminiApiKey === 'string' ? geminiApiKey.trim() : undefined,
    k3ApiKey: typeof k3ApiKey === 'string' ? k3ApiKey.trim() : undefined,
    deepseekApiKey: typeof deepseekApiKey === 'string' ? deepseekApiKey.trim() : undefined,
    k3BaseUrl: typeof k3BaseUrl === 'string' ? k3BaseUrl.trim() : undefined,
  });
  res.json({ ok: true });
});

// 运行 AI 审核（失败时明确报错，前端负责清除旧结果）
app.post('/api/review', async (req, res) => {
  const { id, provider } = req.body || {};
  if (!id) {
    return res.status(400).json({ error: '缺少图纸 ID，请重新上传' });
  }
  const chosen = provider === 'k3' ? 'k3' : 'gemini';
  try {
    const report = await runReview({ id, provider: chosen });
    reportLib.saveReport(report); // 持久化，刷新后仍可查看/下载
    res.json(report);
  } catch (e) {
    if (e instanceof ReviewError) {
      return res.status(400).json({ error: e.message });
    }
    console.error('审核发生未预期错误：', e);
    res.status(500).json({ error: `审核失败：${e.message}` });
  }
});

// 最近一次审核结果（页面刷新后恢复展示用）
app.get('/api/last-review', (req, res) => {
  res.json({ report: reportLib.readLatestReport() });
});

// 下载《图纸 AI 审核报告》（中文 Markdown）
app.get('/api/report/:id', (req, res) => {
  const report = reportLib.readReport(req.params.id);
  if (!report) {
    return res.status(404).json({ error: '报告不存在，请先完成审核' });
  }
  const md = reportLib.renderMarkdown(report);
  const filename = `图纸AI审核报告_${(report.fileName || '图纸').replace(/\.pdf$/i, '')}.md`;
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="report.md"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  res.send(md);
});

app.listen(PORT, () => {
  console.log(`图纸AI审核助手已启动：http://127.0.0.1:${PORT}`);
});
