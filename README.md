# 图纸 AI 审核助手

一个本地演示应用：**上传 PDF 图纸 → AI 逐页审核 → 查看页码与证据 → 下载审核报告**。

## 快速运行

```bash
npm install     # 安装依赖（首次）
npm start       # 启动服务
```

浏览器打开 <http://127.0.0.1:3000>。

## 使用流程

1. **打开页面**：首页只有一个「AI 图纸审核」入口，点击进入上传。
2. **上传 PDF**：选择图纸文件，显示文件名、页数、第一页预览。非 PDF / 过大 / 损坏文件会给出明确提示。
3. **AI 审核**：逐页分析图纸，按页展示问题（每条带页码 + 证据 + 建议），结论统一为「**待工程确认**」。审核失败会明确显示原因。
4. **下载报告**：审核完成后点「下载审核报告」，得到中文 Markdown 报告。

> 刷新页面后，最近一次审核结果仍会恢复显示。

## 设置（模型组合与密钥）

- 页面右上角「⚙ 设置」只提供两组模型组合：
  - **Gemini + DeepSeek**（Gemini 3.7 Flash 读图 + DeepSeek V4 Pro 文字复核）
  - **K3 + DeepSeek**（K3 高推理读图 + DeepSeek V4 Pro 文字复核）
- 密钥在设置面板输入，**仅保存在本机 `config/local.json`**（已 gitignore），不写入代码或数据库。
- K3 走 Kimi coding plan 接口，baseUrl 填 `https://api.kimi.com/coding/v1`。

## 目录结构

```
server.js            服务入口（上传 / 审核 / 报告接口）
lib/
  pdf.js             PDF 解析与首页渲染（mupdf）
  review.js          AI 审核流程编排与结果校验
  models.js          模型调用与密钥配置
  report.js          报告持久化与 Markdown 渲染
  registry.js        上传记录
public/              前端页面
data/                上传文件 / 预览图 / 报告（本机私有，gitignore）
config/local.json    密钥（本机私有，gitignore）
```

## UI 设计稿

- `docs/ui-mockup.html`：Figma 风格 UI 设计稿（静态 HTML），含 7 个界面状态（首页 / 上传 / 预览 / 运行中 / 结果 / 失败 / 设置）+ 设计规范（配色 / 字体 / 间距 / 圆角 / 组件），用浏览器打开即可查看。

## 说明

- 审核过程会真实调用所选模型 API，请确认设置中已配置有效密钥。
- 报告结论统一为「待工程确认」，最终是否合格由工程人员确认。
