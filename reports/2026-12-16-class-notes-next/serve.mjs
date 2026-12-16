/**
 * Minimal HTTP host for the #160 Before/After evidence.
 *
 * It mounts the real plugin's `apply()` on a fake Cordis context (same shape
 * the plugin's host tests use) so the four `/sokonanoda-notes*` routes are the
 * production handlers and the page is the production renderer. It does NOT
 * boot the full DSH shell: the evidence screenshots are of the notes route
 * page itself (the same scope the 2026-11-29 scheme-A evidence used).
 *
 *   node serve.mjs --plugin <plugin-dir> --data <data-dir> --repo <repo> --port 3981
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((pair) => {
  const space = pair.indexOf(' ')
  return space < 0 ? [pair.trim(), '1'] : [pair.slice(0, space).trim(), pair.slice(space + 1).trim()]
}))
const PLUGIN = path.resolve(args.plugin)
const DATA = path.resolve(args.data)
const REPO = path.resolve(args.repo || path.join(PLUGIN, '..', '..', '..'))
const PORT = Number(args.port || 3981)
fs.mkdirSync(DATA, { recursive: true })

const routes = []
const ctx = {
  effect(callback) {
    const disposer = callback()
    return () => { try { if (typeof disposer === 'function') disposer() } catch { /* best effort */ } }
  },
  on() { return () => {} },
  get(name) {
    if (name === 'webServer') return webServer
    return undefined
  },
  inject() { return () => {} },
  commands: { register() { return () => {} } },
  tools: { register() { return () => {} } },
  llm: {},
}
const webServer = {
  routes,
  register(route) { routes.push(route); return () => {} },
}

const plugin = await import(pathToFileURL(path.join(PLUGIN, 'index.js')).href)
await plugin.apply(ctx, { dataDir: DATA, repoRoot: REPO, timeoutMs: 20000 })

const OWNER = { principal: { kind: 'owner' } }
const server = http.createServer((request, response) => {
  try {
    const pathname = new URL(request.url || '/', 'http://dsh.invalid').pathname
    const route = routes.find((candidate) => candidate.path === pathname)
    if (route === undefined) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('not found: ' + pathname)
      return
    }
    route.handler(request, response, OWNER)
  } catch (error) {
    try {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('error: ' + String(error && error.stack ? error.stack : error))
    } catch { /* socket gone */ }
  }
})
server.listen(PORT, '127.0.0.1', () => {
  console.log('READY http://127.0.0.1:' + PORT)
})
