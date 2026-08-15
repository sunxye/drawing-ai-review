// lib/pdf.js —— PDF 解析与首页预览渲染
// 使用 mupdf（ESM 模块，需动态 import）
let mupdfPromise;

/**
 * 解析 PDF：返回总页数，并把第一页渲染成 PNG 图片
 * @param {Buffer} pdfBuffer PDF 文件内容
 * @returns {Promise<{pageCount:number, previewPng:Buffer}>}
 */
async function parseAndPreview(pdfBuffer) {
  if (!mupdfPromise) {
    mupdfPromise = import('mupdf');
  }
  const mupdf = await mupdfPromise;
  const doc = mupdf.Document.openDocument(new Uint8Array(pdfBuffer), 'application/pdf');
  try {
    const pageCount = doc.countPages();
    if (pageCount < 1) {
      throw new Error('该 PDF 没有页面');
    }
    // 渲染第一页，缩放 1.2 倍保证预览清晰度
    const pixmap = doc.loadPage(0).toPixmap(
      mupdf.Matrix.scale(1.2, 1.2),
      mupdf.ColorSpace.DeviceRGB,
      false,
      true
    );
    return { pageCount, previewPng: Buffer.from(pixmap.asPNG()) };
  } finally {
    doc.destroy();
  }
}

module.exports = { parseAndPreview };
