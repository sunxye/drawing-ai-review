// 图纸AI审核助手 —— 前端交互
// 第 3 步：AI 审核 + 设置（密钥仅保存到本机私有配置文件）
const $ = (sel) => document.querySelector(sel);

const viewHome = $('#view-home');
const viewUpload = $('#view-upload');
const viewPreview = $('#view-preview');
const viewResults = $('#view-results');

// 首页
const entryBtn = $('#entry-btn');
// 上传
const fileInput = $('#file-input');
const chooseBtn = $('#choose-btn');
const uploadBtn = $('#upload-btn');
const fileChosen = $('#file-chosen');
const uploadStatus = $('#upload-status');
const backHomeBtn = $('#back-home-btn');
// 预览
const previewName = $('#preview-name');
const previewPages = $('#preview-pages');
const previewImg = $('#preview-img');
const reviewBtn = $('#review-btn');
const reuploadBtn = $('#reupload-btn');
// 审核结果
const resultFile = $('#result-file');
const resultConclusion = $('#result-conclusion');
const reviewProgress = $('#review-progress');
const problemsList = $('#problems-list');
const resultSummary = $('#result-summary');
const backPreviewBtn = $('#back-preview-btn');
const downloadBtn = $('#download-btn');
const backHomeResultsBtn = $('#back-home-results-btn');
// 设置
const settingsBtn = $('#settings-btn');
const settingsModal = $('#settings-modal');
const settingsSaveBtn = $('#settings-save-btn');
const settingsCloseBtn = $('#settings-close-btn');
const geminiKeyField = $('#gemini-key-field');
const k3KeyField = $('#k3-key-field');
const geminiKeyInput = $('#gemini-key-input');
const k3KeyInput = $('#k3-key-input');
const k3BaseUrlInput = $('#k3-base-url-input');
const deepseekKeyInput = $('#deepseek-key-input');
const geminiKeyStatus = $('#gemini-key-status');
const k3KeyStatus = $('#k3-key-status');
const deepseekKeyStatus = $('#deepseek-key-status');
const settingsStatus = $('#settings-status');

let selectedFile = null;
let currentUpload = null; // { id, fileName, pageCount }
let currentReportId = null; // 最近一次成功审核的报告 id（用于下载）

function showView(view) {
  [viewHome, viewUpload, viewPreview, viewResults].forEach((v) => { v.hidden = true; });
  view.hidden = false;
}

function setStatus(el, text, isError = false) {
  el.textContent = text;
  el.hidden = false;
  el.classList.toggle('error', isError);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// —— 首页 ——
entryBtn.addEventListener('click', () => showView(viewUpload));

// —— 上传 ——
chooseBtn.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (!file) return;
  // 只展示文件名（浏览器已不含完整路径），不展示任何本机路径
  selectedFile = file;
  fileChosen.textContent = `已选择：${file.name}`;
  fileChosen.hidden = false;
  uploadBtn.disabled = false;
  uploadStatus.hidden = true;
});

uploadBtn.addEventListener('click', async () => {
  if (!selectedFile) return;
  uploadBtn.disabled = true;
  setStatus(uploadStatus, '正在上传…');

  const form = new FormData();
  form.append('pdf', selectedFile);
  try {
    const resp = await fetch('/api/upload', { method: 'POST', body: form });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || '上传失败，请重试');
    }
    currentUpload = { id: data.id, fileName: data.fileName, pageCount: data.pageCount };
    showPreview();
  } catch (e) {
    setStatus(uploadStatus, e.message || '上传失败，请重试', true);
    uploadBtn.disabled = false;
  }
});

// —— 预览 ——
function showPreview() {
  previewName.textContent = `文件名：${currentUpload.fileName}`;
  previewPages.textContent = `页数：${currentUpload.pageCount} 页`;
  previewImg.src = `/api/preview/${currentUpload.id}`;
  showView(viewPreview);
}

reuploadBtn.addEventListener('click', () => {
  resetUpload();
  showView(viewUpload);
});

backHomeBtn.addEventListener('click', () => {
  resetUpload();
  showView(viewHome);
});

function resetUpload() {
  selectedFile = null;
  fileInput.value = '';
  fileChosen.hidden = true;
  uploadBtn.disabled = true;
  uploadStatus.hidden = true;
}

// —— 审核 ——
reviewBtn.addEventListener('click', startReview);

function getSelectedProvider() {
  const radio = document.querySelector('input[name="model-group"]:checked');
  return radio && radio.value === 'k3-deepseek' ? 'k3' : 'gemini';
}

async function startReview() {
  if (!currentUpload) return;
  // 先清除旧结果，保证失败时绝不残留上一次结果
  problemsList.innerHTML = '';
  resultFile.textContent = '';
  resultFile.classList.remove('error-text');
  resultSummary.textContent = '';
  resultConclusion.textContent = '待工程确认';
  downloadBtn.hidden = true;
  backPreviewBtn.hidden = true;

  reviewBtn.disabled = true;
  showView(viewResults);
  reviewProgress.hidden = false; // 运行中：spinner + 提示

  try {
    const resp = await fetch('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: currentUpload.id, provider: getSelectedProvider() }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || '审核失败，请稍后重试');
    }
    renderReport(data);
  } catch (e) {
    // 审核失败：清楚显示失败原因，旧结果已被清空
    reviewProgress.hidden = true;
    resultFile.textContent = `审核失败：${e.message}`;
    resultFile.classList.add('error-text');
  } finally {
    reviewBtn.disabled = false;
  }
}

function renderReport(report) {
  currentReportId = report.id || null;
  resultFile.classList.remove('error-text');
  resultFile.textContent = `文件名：${report.fileName}（共 ${report.pageCount} 页）`;
  resultConclusion.textContent = report.conclusion;
  reviewProgress.hidden = true;
  downloadBtn.hidden = !currentReportId;
  backPreviewBtn.hidden = !currentUpload;

  problemsList.innerHTML = '';
  if (report.noIssues || report.problems.length === 0) {
    // 图纸没有识别到问题：展示有效空结果，不当作失败
    const note = document.createElement('p');
    note.className = 'no-issues';
    note.textContent = '未发现问题（图纸内容审核通过）';
    problemsList.appendChild(note);
    resultSummary.textContent = `未识别到问题，结论：${report.conclusion}`;
    return;
  }
  for (const p of report.problems) {
    const card = document.createElement('div');
    card.className = 'problem-card';
    card.innerHTML = `
      <div class="problem-head">
        <span class="page-badge">第 ${p.page} 页</span>
        <span class="verify-status">${escapeHtml(p.verifyStatus)}</span>
      </div>
      <p class="problem-issue">${escapeHtml(p.issue)}</p>
      <p class="problem-evidence">证据：${escapeHtml(p.evidence)}</p>
      <p class="problem-suggestion">建议：${escapeHtml(p.suggestion)}</p>
    `;
    problemsList.appendChild(card);
  }
  resultSummary.textContent = `共识别 ${report.problems.length} 条问题，结论：${report.conclusion}`;
}

backPreviewBtn.addEventListener('click', () => {
  if (currentUpload) {
    showView(viewPreview);
  }
});

backHomeResultsBtn.addEventListener('click', () => showView(viewHome));

// 下载《图纸 AI 审核报告》
downloadBtn.addEventListener('click', () => {
  if (currentReportId) {
    window.location.href = `/api/report/${currentReportId}`;
  }
});

// —— 设置 ——
function setProviderUI(provider) {
  const isK3 = provider === 'k3';
  const radio = document.querySelector(
    `input[name="model-group"][value="${isK3 ? 'k3-deepseek' : 'gemini-deepseek'}"]`
  );
  if (radio) radio.checked = true;
  geminiKeyField.hidden = isK3;
  k3KeyField.hidden = !isK3;
}

settingsBtn.addEventListener('click', async () => {
  settingsStatus.hidden = true;
  setProviderUI(getSelectedProvider());
  // 拉取配置状态（只含是否已配置，绝不返回密钥值）
  try {
    const resp = await fetch('/api/config');
    const cfg = await resp.json();
    geminiKeyStatus.textContent = cfg.geminiConfigured ? '（已配置）' : '（未配置）';
    k3KeyStatus.textContent = cfg.k3Configured ? '（已配置）' : '（未配置）';
    deepseekKeyStatus.textContent = cfg.deepseekConfigured ? '（已配置）' : '（未配置）';
    k3BaseUrlInput.placeholder = cfg.k3BaseUrlConfigured ? '已配置 baseUrl，留空则保留' : '如 https://api.kimi.com/coding/v1';
  } catch {
    // 拉取失败不阻塞设置面板打开
  }
  settingsModal.hidden = false;
});

document.querySelectorAll('input[name="model-group"]').forEach((radio) => {
  radio.addEventListener('change', () => setProviderUI(getSelectedProvider()));
});

settingsSaveBtn.addEventListener('click', async () => {
  settingsStatus.hidden = true;
  const body = {
    provider: getSelectedProvider(),
    geminiApiKey: geminiKeyInput.value,
    k3ApiKey: k3KeyInput.value,
    deepseekApiKey: deepseekKeyInput.value,
    k3BaseUrl: k3BaseUrlInput.value,
  };
  try {
    const resp = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || '保存失败');
    }
    // 保存成功后清空输入框，避免密钥残留在页面上
    geminiKeyInput.value = '';
    k3KeyInput.value = '';
    deepseekKeyInput.value = '';
    k3BaseUrlInput.value = '';
    settingsStatus.classList.remove('error');
    settingsStatus.textContent = '已保存到本机私有配置文件';
    settingsStatus.hidden = false;
  } catch (e) {
    settingsStatus.classList.add('error');
    settingsStatus.textContent = e.message || '保存失败';
    settingsStatus.hidden = false;
  }
});

settingsCloseBtn.addEventListener('click', () => {
  settingsModal.hidden = true;
});

settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) {
    settingsModal.hidden = true;
  }
});

// 初始化：恢复模型组合；若存在上次审核结果，刷新后直接恢复展示
(async function init() {
  const saved = localStorage.getItem('modelGroup');
  if (saved === 'k3-deepseek') {
    setProviderUI('k3');
  }
  try {
    const resp = await fetch('/api/last-review');
    const data = await resp.json();
    if (data && data.report) {
      renderReport(data.report);
      showView(viewResults);
    }
  } catch {
    // 恢复失败不阻塞页面
  }
})();
