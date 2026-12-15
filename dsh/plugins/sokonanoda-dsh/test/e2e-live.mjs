#!/usr/bin/env node
/**
 * 闭环检测（live）：把一条「自然语言步骤」真的送进正在跑的宿主，看它
 * 路由 → 翻译（真模型）→ 内核判卷 → 引擎状态 → 卡片，全链路走一遍。
 *
 * 为什么单独一个脚本：
 *  - `test/run.mjs` 是**单元层**：翻译器用注入的假函数，确定性、离线、进 CI；
 *  - 本脚本是**闭环层**：翻译器是宿主注入的真模型（ctx.llm.stream），
 *    判卷是真内核，状态写真的引擎 state 文件（跑完还原）。
 *
 * 用法：
 *   node test/e2e-live.mjs                        # 默认场景（I.11 的 compl_inter_subset，3 步）
 *   node test/e2e-live.mjs --steps "intro x hx|对 h 分情况讨论"
 *   node test/e2e-live.mjs --url http://127.0.0.1:57140 --keep-state
 *   node test/e2e-live.mjs --json
 *
 * 约束（脚本自己会做）：
 *  - 跑前快照 `~/.dsh/state/sokonanoda-dsh/quiz/default.json`，跑完**还原**
 *    （除非 `--keep-state`）；正常失败也会还原（try/finally）。
 *  - 它不跑 llm/stream 拦截本身：入口是 quiz service 的 `/v1/chat/completions`
 *    （与插件快速路径调的是同一个端点、同一份 body）。路由判定用
 *    `decideFast` 纯函数在本地另核一遍（打印 route=…）。
 *  - 它不渲染 GUI：卡片只把 JSON 打出来；渲染在 client 侧由 client.smoke 守。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  LEARN_CARD_TOOL_DECLARATION,
  composeReplyText,
  decideFast,
  loadQuizCore,
} from '../index.js'

const DEFAULT_PROOF = 'set-theory/I.11/unit28-set-algebra/compl_inter_subset'
/* 用户 2026-12-15：「太快了……应该只到 apply Or.elim h 才对，然后变成两个目标」。
 * 默认场景钉死「分解不抢答」：第 3 步只允许留下分解后的 **2 个**分支目标（#309 已把
 * `Or.elim` 参数序对齐 Lean 4：`apply Or.elim h` ⇒ `a → c`、`b → c`）；若翻译器抢答把
 * 整段证完，状态会变 `closed` ⇒ WRONG_STATE。 */
const DEFAULT_STEPS = [
  { text: 'intro x hx', expect: 'open', goals: 1 },
  { text: 'have h : x ∈ Aᶜ ∨ x ∈ Bᶜ := hx', expect: 'open', goals: 1 },
  { text: '用 Or.elim 来分类讨论 h', expect: 'open', goals: 2 },
]
const DEFAULT_ROUTE = { provider: 'opencode-go-pool', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' }

function parseArgs(argv) {
  const out = { proof: DEFAULT_PROOF, steps: DEFAULT_STEPS, json: false, keepState: false, url: '', state: '', route: { ...DEFAULT_ROUTE } }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--proof') out.proof = next()
    else if (arg === '--steps') out.steps = String(next() || '').split('|').map((item) => item.trim()).filter((item) => item !== '').map((text) => ({ text, expect: '' }))
    else if (arg === '--url') out.url = next()
    else if (arg === '--state') out.state = next()
    else if (arg === '--provider') out.route.provider = next()
    else if (arg === '--model') out.route.model = next()
    else if (arg === '--effort') out.route.reasoningEffort = next()
    else if (arg === '--json') out.json = true
    else if (arg === '--keep-state') out.keepState = true
    else if (arg === '--help' || arg === '-h') out.help = true
    else throw new Error('未知参数：' + arg)
  }
  return out
}

function dataDir() {
  return process.env.SOKO_DSH_DATA ? path.resolve(process.env.SOKO_DSH_DATA) : path.join(os.homedir(), '.dsh', 'state', 'sokonanoda-dsh')
}

/** 从 decisions.jsonl 最后一条 service-start 读正在跑的那个 quiz service 的地址。 */
function discoverServiceUrl() {
  const file = path.join(dataDir(), 'history', 'decisions.jsonl')
  let url = ''
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('"service-start"')) continue
      try {
        const entry = JSON.parse(line)
        if (typeof entry.url === 'string' && entry.url !== '') url = entry.url
      } catch { /* skip broken line */ }
    }
  } catch { /* no history yet */ }
  return url
}

function systemMsg() { return { role: 'system', content: 'e2e-live' } }
function userMsg(content) { return { role: 'user', content } }

/** 把一份 state 重置成「从这道证明的第 0 步开始」，返回新对象。 */
function resetProof(state, proofId) {
  const next = JSON.parse(JSON.stringify(state || {}))
  next.issued_proof = proofId
  next.issued_at = new Date().toISOString()
  next.proof_body = []
  if (next.proof_stage && typeof next.proof_stage === 'object') delete next.proof_stage[proofId]
  if (next.proof_done && typeof next.proof_done === 'object') delete next.proof_done[proofId]
  if (next.proof_skipped && typeof next.proof_skipped === 'object') delete next.proof_skipped[proofId]
  return next
}

function fenceCardOf(replyText) {
  const match = /```learn-card\n([\s\S]*?)\n```/.exec(String(replyText || ''))
  if (match === null) return null
  try { return JSON.parse(match[1]) } catch { return null }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0])
    return 0
  }
  const stateFile = args.state !== '' ? path.resolve(args.state) : path.join(dataDir(), 'quiz', 'default.json')
  const serviceUrl = args.url !== '' ? args.url : discoverServiceUrl()
  if (serviceUrl === '') throw new Error('找不到 quiz service：先确认宿主在跑，或用 --url 指定')
  const originalState = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8') : null
  const original = originalState !== null ? JSON.parse(originalState) : {}
  const core = await loadQuizCore()
  const history = [systemMsg()]
  const report = { at: new Date().toISOString(), serviceUrl, stateFile, proof: args.proof, route: args.route, steps: [] }

  let failed = false
  try {
    /* 1) 从第 0 步开始 + 发卡（与真实快速路径『证明题 <id>』同一个端点/body） */
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    fs.writeFileSync(stateFile, JSON.stringify(resetProof(original, args.proof), null, 2) + '\n')
    const step0 = [
      { role: 'user', content: '证明题 ' + args.proof },
    ]
    history.push(step0[0])
    const first = await send(serviceUrl, history, args.route)
    report.proofCard = summarizeCard(first.card, first.ms, first.raw)
    history.push({ role: 'assistant', content: first.replyText })

    /* 2) 逐条自然语言步骤 */
    let index = 0
    for (const spec of args.steps) {
      const step = typeof spec === 'string' ? spec : spec.text
      const expect = typeof spec === 'string' ? '' : (spec.expect || '')
      index += 1
      const text = '> ' + args.proof + ' · 提交这一步\n' + step
      history.push(userMsg(text))
      /* 路由层先本地核一遍（纯函数）：这条消息是不是被认成 proof-step？ */
      const route = decideFast({ sessionId: 'e2e-live', messages: [systemMsg(), userMsg(text)] }, core, { proofIssued: true })
      const routeType = route === null ? null : route.fast.type
      if (routeType !== 'proof-step') failed = true
      const result = await send(serviceUrl, history, args.route)
      history.push({ role: 'assistant', content: result.replyText })
      const card = result.card
      const payload = card && card.payload ? card.payload : {}
      const accepted = payload.status === 'open' || payload.status === 'closed'
      const expectGoals = typeof spec === 'object' && spec !== null && Number.isFinite(spec.goals) ? spec.goals : null
      const goalCount = Array.isArray(payload.goals) ? payload.goals.length : null
      const expectationMet = (expect === '' || payload.status === expect)
        && (expectGoals === null || goalCount === expectGoals)
      if (!accepted || !expectationMet) failed = true
      const entry = {
        step, expect, expectGoals, goalCount, index, route: routeType, ms: result.ms, kind: card ? card.kind : null,
        status: payload.status || null, tactics: payload.tactics || null,
        goals: (payload.goals || []).map((goal) => goal.goal),
        diagnostics: payload.diagnostics || [],
        note: payload.note || '',
        translated: Array.isArray(payload.tactics) ? payload.tactics : null,
        accepted,
      }
      report.steps.push(entry)
      const status = !entry.accepted ? 'REJECTED' : (expectationMet ? 'ACCEPTED' : `WRONG_STATE(expect=${expect}, goals=${expectGoals ?? 'any'} got ${goalCount ?? '?'})`)
      console.error(`[${index}/${args.steps.length}] ${status} · route=${routeType} · ${result.ms}ms · ${step}`)
      if (entry.tactics) console.error('    tactics: ' + JSON.stringify(entry.tactics.slice(-1)))
      for (const diag of entry.diagnostics) console.error('    ' + diag.code + ' · ' + String(diag.message || '').split('\n')[0].slice(0, 120))
      if (entry.note) console.error('    note: ' + entry.note.slice(0, 140))
    }
  } finally {
    if (originalState !== null && !args.keepState) fs.writeFileSync(stateFile, originalState)
    else if (originalState === null && !args.keepState) fs.rmSync(stateFile, { force: true })
  }
  report.passed = !failed
  if (args.json) console.log(JSON.stringify(report, null, 2))
  else {
    const accepted = report.steps.filter((step) => step.accepted).length
    console.log(`闭环：${accepted}/${report.steps.length} 步被内核接受` + (report.passed ? ' · PASS' : ' · FAIL'))
    if (report.proofCard) console.log(`发卡：${report.proofCard.kind} · ${report.proofCard.ms}ms`)
  }
  return failed ? 1 : 0
}

function summarizeCard(card, ms, raw) {
  if (!card) return { kind: null, ms, raw: String(raw || '').slice(0, 200) }
  const payload = card.payload && typeof card.payload === 'object' ? card.payload : {}
  return { kind: card.kind, ms, status: payload.status || null, stage: payload.stage ?? null }
}

async function send(serviceUrl, messages, route) {
  const t0 = Date.now()
  const res = await fetch(serviceUrl.replace(/\/$/, '') + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'quiz-auto',
      stream: false,
      tools: [LEARN_CARD_TOOL_DECLARATION],
      messages,
      proofRoute: route,
      proofSessionId: 'e2e-live',
    }),
  })
  const ms = Date.now() - t0
  const text = await res.text()
  let payload = null
  try { payload = JSON.parse(text) } catch { /* non-json */ }
  if (payload === null) throw new Error('service 返回非 JSON（HTTP ' + res.status + '）：' + text.slice(0, 200))
  const reply = composeReplyText(payload)
  return { ms, replyText: reply, card: fenceCardOf(reply), raw: text }
}

main().then((code) => { process.exitCode = code }).catch((error) => {
  console.error('e2e-live 失败：' + String(error && error.stack ? error.stack : error))
  process.exitCode = 1
})
