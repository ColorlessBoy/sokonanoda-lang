/**
 * Self-contained HTML for the right-sidebar "形式化证明" (learning progress) page.
 *
 * The page is a same-origin iframe served by the Host (like class notes):
 * CSS + JS are inlined, initial model JSON is embedded so the first paint needs
 * no extra request, and the runtime polls the JSON endpoint to stay live.
 * No external fonts/CDNs/images are referenced (works offline and inside the
 * local DSH profile).
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))

/** Read a page asset at render time (not module import time), so edits to the
 * CSS/JS are served on the next view request without restarting the Host. */
function readAsset(name) {
  return fs.readFileSync(`${HERE}${name}`, 'utf8')
}

export const PROGRESS_VIEW_TITLE = '形式化证明 · 学习进度'

/** Escape JSON for an inline `<script>` (no `</script>` breakout, no raw U+2028/9). */
export function safeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * Render the whole page.
 * @param {object} model - payload from buildProgressModel/loadProgressModel.
 * @param {{remote?: boolean}} options - remote pages use document-relative API URLs.
 */
export function renderProgressHtml(model, options = {}) {
  const CSS = readAsset('progress-view.css')
  const CLIENT_JS = readAsset('progress-view-client.js')
  const remote = options.remote === true
  const api = remote ? 'sokonanoda-progress' : '/sokonanoda-progress'
  const ack = remote ? 'sokonanoda-progress-seen' : '/sokonanoda-progress-seen'
  const payload = model !== null && typeof model === 'object' ? model : { ok: false, error: 'empty-model' }
  return '<!doctype html>\n' +
    '<html lang="zh-CN">\n<head>\n' +
    '<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="color-scheme" content="light dark">\n' +
    '<title>' + PROGRESS_VIEW_TITLE + '</title>\n' +
    '<style>\n' + CSS + '\n</style>\n' +
    '</head>\n<body>\n' +
    '<div class="pv-app" id="pv-app" data-ready="0" data-api="' + api + '" data-ack="' + ack + '">\n' +
      '<div class="pv-content" id="pv-content"><div class="pv-loading" role="status" aria-live="polite">正在读取学习进度…</div></div>\n' +
      '<div class="pv-toast" id="pv-toast" role="status" aria-live="polite"></div>\n' +
      '<div class="pv-confetti" id="pv-confetti" aria-hidden="true"></div>\n' +
    '</div>\n' +
    '<noscript><div class="pv-noscript">需要启用 JavaScript 才能查看实时学习进度。</div></noscript>\n' +
    '<script id="pv-data" type="application/json">' + safeInlineJson(payload) + '</script>\n' +
    '<script>\n' + CLIENT_JS + '\n</script>\n' +
    '</body>\n</html>\n'
}
