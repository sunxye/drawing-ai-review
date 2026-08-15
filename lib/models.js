// lib/models.js —— 模型调用与密钥配置
// 密钥只存放在 config/local.json（gitignored），不写入代码、不入数据库
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '..', 'config', 'local.json');

// 非密钥的接口默认值（模型 ID 与 base URL 不属于密钥；K3 的 baseUrl 需在设置中补充）
const DEFAULT_PROVIDERS = {
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.7-flash' },
  k3: { baseUrl: 'https://api.kimi.com/coding/v1', model: 'k3' },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' },
};

function ensureConfigFile() {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(
      CONFIG_FILE,
      JSON.stringify(
        { provider: 'gemini', geminiApiKey: '', k3ApiKey: '', deepseekApiKey: '', k3BaseUrl: '' },
        null,
        2
      ),
      'utf8'
    );
  }
}

function readLocalConfig() {
  ensureConfigFile();
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveLocalConfig(patch) {
  ensureConfigFile();
  const cfg = { ...readLocalConfig(), ...patch };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

// 返回配置状态（只含是否已配置，绝不返回密钥本身），供前端提示
function getConfigStatus() {
  const c = readLocalConfig();
  return {
    provider: c.provider === 'k3' ? 'k3' : 'gemini',
    geminiConfigured: Boolean(c.geminiApiKey),
    k3Configured: Boolean(c.k3ApiKey),
    k3BaseUrlConfigured: Boolean(c.k3BaseUrl),
    deepseekConfigured: Boolean(c.deepseekApiKey),
  };
}

// 解析当前选用的视觉模型（Gemini 3.7 Flash 或 K3 high）
function resolveProvider(provider) {
  const c = readLocalConfig();
  const name = provider === 'k3' ? 'k3' : 'gemini';
  // 模型 ID 与 baseUrl 允许在 local.json 中覆盖（非密钥，默认值见 DEFAULT_PROVIDERS）
  const model =
    (name === 'k3' ? c.k3Model : c.geminiModel) || DEFAULT_PROVIDERS[name].model;
  const baseUrl =
    (name === 'k3' ? c.k3BaseUrl : c.geminiBaseUrl) ||
    DEFAULT_PROVIDERS[name].baseUrl;
  return {
    name,
    apiKey: (name === 'k3' ? c.k3ApiKey : c.geminiApiKey) || '',
    baseUrl,
    model,
  };
}

// 解析 DeepSeek V4 Pro（纯文字复核模型）
function resolveDeepSeek() {
  const c = readLocalConfig();
  const model = c.deepseekModel || DEFAULT_PROVIDERS.deepseek.model;
  const baseUrl = c.deepseekBaseUrl || DEFAULT_PROVIDERS.deepseek.baseUrl;
  return { apiKey: c.deepseekApiKey || '', baseUrl, model };
}

// —— Gemini 3.7 Flash（官方接口，图片 + 提示词）——
async function callGemini({ apiKey, baseUrl, model }, prompt, imagePng) {
  const url = `${baseUrl.replace(/\/$/, '')}/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType: 'image/png', data: imagePng.toString('base64') } },
          ],
        },
      ],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    }),
  });
  if (!resp.ok) {
    if (resp.status === 401) {
      throw new Error('Gemini 认证失败：API 密钥无效或已过期');
    }
    const text = await resp.text().catch(() => '');
    throw new Error(`Gemini 接口返回错误 ${resp.status}：${text.slice(0, 200)}`);
  }
  const data = await resp.json();
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('') || '';
  if (!text) throw new Error('Gemini 未返回内容');
  return text;
}

// —— K3 high（Kimi coding plan：OpenAI 兼容接口，模型 k3 + thinking 高）——
async function callK3({ apiKey, baseUrl, model }, prompt, imagePng) {
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      reasoning_effort: 'high', // K3 high：高推理模式
      max_tokens: 8192,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${imagePng.toString('base64')}` } },
          ],
        },
      ],
    }),
  });
  if (!resp.ok) {
    if (resp.status === 401) {
      throw new Error('K3 认证失败：API 密钥无效或已过期，请到密钥签发平台核对');
    }
    const text = await resp.text().catch(() => '');
    throw new Error(`K3 接口返回错误 ${resp.status}：${text.slice(0, 200)}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('K3 未返回内容');
  return content;
}

// —— DeepSeek V4 Pro：纯文字复核（只接收文字，绝不接收 PDF / 图片 / 密钥 / 路径）——
async function callDeepSeekText({ apiKey, baseUrl, model }, prompt) {
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
    }),
  });
  if (!resp.ok) {
    if (resp.status === 401) {
      throw new Error('DeepSeek 认证失败：API 密钥无效或已过期');
    }
    const text = await resp.text().catch(() => '');
    throw new Error(`DeepSeek 接口返回错误 ${resp.status}：${text.slice(0, 200)}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('DeepSeek 未返回内容');
  return content;
}

module.exports = {
  readLocalConfig,
  saveLocalConfig,
  getConfigStatus,
  resolveProvider,
  resolveDeepSeek,
  callGemini,
  callK3,
  callDeepSeekText,
};
