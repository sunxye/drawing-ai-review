// lib/registry.js —— 上传记录（文件名 → 存储 ID）读写
// 仅记录原始文件名等展示信息，绝不记录本机路径
const fs = require('fs');
const path = require('path');

const REGISTRY_FILE = path.join(__dirname, '..', 'data', 'registry.json');

function readRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
  } catch {
    return { uploads: {} };
  }
}

function writeRegistry(registry) {
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(registry, null, 2), 'utf8');
}

module.exports = { readRegistry, writeRegistry };
