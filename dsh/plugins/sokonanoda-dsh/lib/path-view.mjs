/**
 * Render the self-contained learning-path page framed by the sidebar tab.
 *
 * The template lives next to this module (`path-view.html`) so the page's CSS
 * and DOM code stay readable; this module only injects one JSON snapshot. All
 * user-visible text comes from the snapshot, never from hand-written counts.
 */

import fs from 'node:fs'

const TEMPLATE = fs.readFileSync(new URL('./path-view.html', import.meta.url), 'utf8')
const PLACEHOLDER = '__PATH_DATA__'

/** Escape a JSON payload for a `<script>` block. */
export function pathDataLiteral(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** One self-contained HTML page with the snapshot embedded. */
export function renderPathHtml(data) {
  if (!TEMPLATE.includes(PLACEHOLDER)) {
    throw new Error('path-view.html 缺少数据占位符')
  }
  return TEMPLATE.replace(PLACEHOLDER, pathDataLiteral(data))
}
