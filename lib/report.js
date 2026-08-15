// lib/report.js —— 审核报告的持久化与中文 Markdown 渲染
const fs = require('fs');
const path = require('path');

const REPORTS_DIR = path.join(__dirname, '..', 'data', 'reports');
const LATEST_FILE = path.join(REPORTS_DIR, 'latest.json');

function ensureDir() {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
}

// 保存报告：按 id 存档 + 覆盖「最近一次」（供刷新后恢复展示）
function saveReport(report) {
  if (!report || !report.id) return;
  ensureDir();
  fs.writeFileSync(path.join(REPORTS_DIR, `${report.id}.json`), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(LATEST_FILE, JSON.stringify(report, null, 2), 'utf8');
}

function readLatestReport() {
  try {
    return JSON.parse(fs.readFileSync(LATEST_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function readReport(id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(REPORTS_DIR, `${id}.json`), 'utf8'));
  } catch {
    return null;
  }
}

// 渲染为中文 Markdown 报告（交付文档约定为中文 Markdown）
function renderMarkdown(report) {
  const lines = [];
  lines.push('# 《图纸 AI 审核报告》');
  lines.push('');
  lines.push(`- **文件名**：${report.fileName || '未命名图纸'}`);
  lines.push(`- **页数**：${report.pageCount} 页`);
  lines.push(`- **审核时间**：${report.reviewedAt || ''}`);
  lines.push(`- **审核模型**：${report.model || 'AI 视觉模型'}`);
  lines.push(`- **结论**：**${report.conclusion}**`);
  lines.push('');

  if (report.noIssues || (report.problems || []).length === 0) {
    lines.push('## 审核结果');
    lines.push('');
    lines.push('未发现问题（图纸内容审核通过）。');
    lines.push('');
  } else {
    lines.push(`## 问题清单（共 ${report.problems.length} 条）`);
    lines.push('');
    for (const p of report.problems) {
      lines.push(`### 第 ${p.page} 页`);
      lines.push('');
      lines.push(`- **问题**：${p.issue}`);
      lines.push(`- **证据**：${p.evidence}`);
      lines.push(`- **建议**：${p.suggestion}`);
      lines.push(`- **文字复核**：${p.verifyStatus || '未执行'}`);
      lines.push('');
    }
  }

  lines.push('## 说明');
  lines.push('');
  lines.push('- 本报告由「图纸 AI 审核助手」自动生成。');
  lines.push(`- 结论统一为「${report.conclusion}」，最终是否合格需由工程人员确认。`);
  return lines.join('\n');
}

module.exports = { saveReport, readLatestReport, readReport, renderMarkdown };
