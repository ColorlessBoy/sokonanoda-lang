#!/usr/bin/env node
/**
 * Before/After evidence capture for #158 (class-notes figure dead link).
 *
 * Boots the real plugin Host half (`apply()` + registered routes) in a mock
 * Host, serves `/sokonanoda-notes-view` and `/sokonanoda-notes-asset` over a
 * real HTTP server, then uses Chrome DevTools Protocol to scroll the
 * `image-elim` note into view and screenshot that one card.
 *
 * Usage: node capture.mjs <pluginDir> <ledgerFile> <out.png>
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const [pluginDir, ledgerFile, outFile] = process.argv.slice(2)
if (!pluginDir || !ledgerFile || !outFile) {
  console.error('usage: capture.mjs <pluginDir> <ledgerFile> <out.png>')
  process.exit(2)
}
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* ---- mock Host (same shape as test/host.test.mjs captureHost) ---- */
function captureWebServer() {
  const routes = []
  return {
    routes,
    register(route) {
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
  }
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-figure-404-data-'))
fs.mkdirSync(path.join(dataDir, 'notes'), { recursive: true })
fs.copyFileSync(ledgerFile, path.join(dataDir, 'notes', 'set-theory.json'))

const webServer = captureWebServer()
const disposers = []
const ctx = {
  effect(callback) {
    const disposer = callback()
    disposers.push(typeof disposer === 'function' ? disposer : () => {})
    return () => {}
  },
  on() { return () => {} },
  get(name) { return name === 'webServer' ? webServer : undefined },
  inject(deps, callback) { if (deps.includes('webServer')) callback({ webServer }); return () => {} },
  commands: { register() { return () => {} } },
  tools: { register() { return () => {} } },
}

const plugin = await import(pathToFileURL(path.join(pluginDir, 'index.js')).href)
await plugin.apply(ctx, { dataDir, notesCourse: 'set-theory' })

const OWNER = { principal: { kind: 'owner' } }
const server = http.createServer(async (request, response) => {
  let pathname = '/'
  try { pathname = new URL(String(request.url || '/'), 'http://dsh.invalid').pathname } catch { /* 400-ish below */ }
  const route = webServer.routes.find((candidate) => candidate.path === pathname)
  if (route === undefined) {
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('route not found')
    return
  }
  try {
    const result = route.handler(request, response, OWNER)
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') await result
  } catch (error) {
    try { response.writeHead(500); response.end(String(error)) } catch { /* socket gone */ }
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
console.log('[capture] plugin', pluginDir)
console.log('[capture] routes', webServer.routes.map((route) => route.path).join(','))
console.log('[capture] origin', origin)

/* ---- drive Chrome over CDP ---- */
const debugPort = 9411 + Math.floor(Math.random() * 200)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-figure-404-chrome-'))
const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--force-device-scale-factor=2',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: 'ignore' })

async function browserWsUrl() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
      const page = list.find((target) => target.type === 'page' && target.webSocketDebuggerUrl !== undefined)
      if (page !== undefined) return page.webSocketDebuggerUrl
    } catch { /* chrome not up yet */ }
    await sleep(100)
  }
  throw new Error('Chrome DevTools endpoint did not come up')
}

const ws = new WebSocket(await browserWsUrl())
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true })
  ws.addEventListener('error', reject, { once: true })
})
let nextId = 1
const pending = new Map()
ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  const entry = pending.get(message.id)
  if (entry === undefined) return
  pending.delete(message.id)
  if (message.error !== undefined) entry.reject(new Error(JSON.stringify(message.error)))
  else entry.resolve(message.result)
})
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++
  pending.set(id, { resolve, reject })
  ws.send(JSON.stringify({ id, method, params }))
})
const evaluate = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails !== undefined) throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result?.value
}

await send('Page.enable')
await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 640, height: 1200, deviceScaleFactor: 2, mobile: false })
await send('Page.navigate', { url: origin + '/sokonanoda-notes-view' })
for (let attempt = 0; attempt < 200; attempt += 1) {
  const ready = await evaluate('location.href.startsWith("http") && document.readyState === "complete"')
  if (ready === true) break
  await sleep(50)
}
/* The note must be in the served ledger at all (migration check) and the lazy
 * image must be scrolled into the viewport so Chrome actually fetches it. */
const noteInfo = await evaluate(`(function () {
  var note = document.querySelector('#note-image-elim')
  if (!note) return null
  document.querySelectorAll('img').forEach(function (img) { img.loading = 'eager' })
  note.scrollIntoView({ block: 'start' })
  var img = note.querySelector('img')
  return {
    figure: note.querySelectorAll('.cn-figure').length,
    naturalWidth: img ? img.naturalWidth : -1,
    complete: img ? img.complete : false,
    src: img ? img.getAttribute('src') : '',
  }
})()`)
console.log('[capture] note', JSON.stringify(noteInfo))
if (noteInfo === null) {
  console.log('[capture] page debug', JSON.stringify(await evaluate('({url: location.href, title: document.title, notes: document.querySelectorAll(".cn-note").length, text: (document.body ? document.body.innerText : "").slice(0, 200)})')))
  throw new Error('note-image-elim missing from the served page')
}
for (let attempt = 0; attempt < 60; attempt += 1) {
  const state = await evaluate(`(function () {
    var img = document.querySelector('#note-image-elim img')
    return img ? { complete: img.complete, naturalWidth: img.naturalWidth } : null
  })()`)
  if (state !== null && state.complete) break
  await sleep(100)
}
const geometry = await evaluate(`(function () {
  var note = document.querySelector('#note-image-elim')
  var rect = note.getBoundingClientRect()
  return {
    x: rect.left + window.scrollX,
    y: rect.top + window.scrollY,
    width: rect.width,
    height: Math.min(rect.height, 1100),
    img: (function () {
      var img = note.querySelector('img')
      var r = img ? img.getBoundingClientRect() : null
      return r ? { width: r.width, height: r.height, naturalWidth: img.naturalWidth, currentSrc: img.currentSrc } : null
    })(),
  }
})()`)
console.log('[capture] geometry', JSON.stringify(geometry))
await sleep(400)
const shot = await send('Page.captureScreenshot', {
  format: 'png',
  captureBeyondViewport: true,
  clip: {
    x: Math.max(0, geometry.x - 8),
    y: Math.max(0, geometry.y - 8),
    width: Math.ceil(geometry.width + 16),
    height: Math.ceil(geometry.height + 16),
    scale: 2,
  },
})
fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, Buffer.from(shot.data, 'base64'))
console.log('[capture] wrote', outFile, fs.statSync(outFile).size, 'bytes')

ws.close()
chrome.kill('SIGKILL')
for (const dispose of disposers.reverse()) { try { dispose() } catch { /* best effort */ } }
server.close()
process.exit(0)
