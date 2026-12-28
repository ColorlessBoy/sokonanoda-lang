/**
 * #364 Before/After real-application evidence: proof-card actions carry the
 * card's state/stage (`@s=<stage>#<hash>`), old cards re-base on their own
 * state with a recoverable future branch, future cards never write, stale
 * tokens never write, legacy tags stay current-stage, feedback carries
 * stage + token + a larger recent-input snippet, and cards show a badge
 * (`旧卡 · 第 S 步（当前第 C 步）`).
 *
 * Scenarios (each starts from a FRESH isolated data dir with the same seeded
 * engine state on both sides; every action is a real composer send, a real
 * in-card textarea + CDP mouse click, or a real CDP mouse click; readings come
 * from the rendered DOM at 1440x1000 (zh-CN, light), the quiz state file,
 * `decisions.jsonl`, mock LLM request records and the Host server log):
 *
 *   a-old-submit     seed live proof P=set-theory/I.11/unit32-pointwise/isSup_pointwise
 *                    at stage 4; type `回到证明` → stage-4 goal card stays in chat
 *                    as the OLD card; submit three literal steps on the current
 *                    card (`intro a`; `have hsup : ...`; 4-line `apply And.left ...`)
 *                    → stage 7; then type `intro a` in the OLD stage-4 card and
 *                    real-click its 【提交】.
 *                    Before: applied on the current stage 7 → stage 8 (wrong base).
 *                    After:  rebases to stage 4, applies → stage 5; note
 *                            `已回到第 4 步（旧卡）继续；原第 5–7 步已保留为可恢复的后续分支（第 7 步）`;
 *                            proof_future holds the old 7-step branch; badges.
 *   b-old-readonly   same seed → stage 4 old card; advance to stage 7.
 *                    real-click the OLD stage-4 card's 【提示】;
 *                    type a 218-char draft in the OLD stage-4 card and real-click
 *                    its 【反馈】; then hand-send `> P · 撤销一步 @s=4#3b438605`
 *                    through the real composer.
 *                    Before: hint at stage 7; feedback has no `@s=` and the recent
 *                            input is cut at 60 chars; the suffixed undo tag is not
 *                            parsed → slow mock model, state stays stage 7.
 *                    After:  hint at stage 4 (old-card base) + note suffix; feedback
 *                            carries `阶段 4，@s=4#3b438605` and 200-char snippet; undo
 *                            re-bases on the old card: 7 → 3, future = the 7-step branch.
 *   c-future-restore same walk as a; after the old stage-4 submit the state is
 *                    stage 5 with the old 7-step branch saved as future. Type
 *                    `intro c hc` in the OLD stage-7 card and real-click its 【提交】;
 *                    then real-click the returned card's 【恢复第 7 步】 button.
 *                    Before: no future concept; the old stage-7 card submit lands on
 *                            the current state (stage 8 → 9 or rejected), no restore
 *                            button; the restore click step does not run.
 *                    After:  no write + future-branch note + 【恢复第 7 步】; restore
 *                            swaps branches: state stage 7, proof_body == old 7 steps,
 *                            future = the stage-5 branch.
 *   e-legacy         seed → stage 7; hand-type `> P · 提交这一步\nintro a` (no token)
 *                    through the real composer. Both sides apply at the current
 *                    stage 7 → stage 8; After audit `cardState=legacy`, no rebase.
 *   f-stale-token    AFTER ONLY: seed → stage 7; old stage-4 card submit `intro b`
 *                    → stage 5 (future = 7-step branch); old stage-4 card submit
 *                    `intro c` → stage 5 (future overwritten by the `intro b`
 *                    stage-5 branch); then submit on the OLD stage-7 card → the
 *                    stage-7 token no longer matches current / future → stale note,
 *                    no write.
 *
 *   node reports/2026-12-28-proof-card-state/capture.mjs
 *
 * Env overrides (all optional):
 *   PROOFSTATE_SIDE / SIDE          before | after | both (default both)
 *   PROOFSTATE_SCENARIOS / SCENARIOS comma list of keys or `<side>-<key>`
 *   PROOFSTATE_BEFORE_WT            baseline worktree (default /private/tmp/proof364-before-wt)
 *   PROOFSTATE_BEFORE_REV           baseline revision (default 76860770)
 *   PROOFSTATE_CAP / CAP            scratch dir under /tmp/proofstate* (default /tmp/proofstatecap)
 *   PROOFSTATE_PORT_BASE            first DSH Web port (default 3990; before +0..+4, after +10..+14)
 *   PROOFSTATE_MOCK_PORT_BASE       first mock LLM port (default 4020; before +0..+4, after +10..+14)
 *   PROOFSTATE_CDP_PORT             headless Chrome CDP port (default 9387)
 *   SOKONANODA_BIN                  kernel binary for BOTH sides (default fresh
 *                                   baseline build /private/tmp/proof364-before-wt/target/release/sokonanoda;
 *                                   the cached ~/.local/share/sokonanoda/bin binary is stale for proof tests)
 *   SOKONANODA_BEFORE_BIN / SOKONANODA_AFTER_BIN   per-side kernel override
 *   CHROME                          headless Chrome binary
 *   DSH_BIN                         dsh executable (default `dsh` from PATH)
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(DIR, '../..')
const REPORT_REL = 'reports/2026-12-28-proof-card-state'
const BEFORE_WT = process.env.PROOFSTATE_BEFORE_WT || process.env.BEFORE_WT || '/private/tmp/proof364-before-wt'
const BEFORE_REV = process.env.PROOFSTATE_BEFORE_REV || '76860770'
const CAP = path.resolve(process.env.PROOFSTATE_CAP || process.env.CAP || '/tmp/proofstatecap')
const SIDE = String(process.env.PROOFSTATE_SIDE || process.env.SIDE || 'both').toLowerCase()
const CHROME = process.env.CHROME || '/Users/penglingwei/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'
const DSH_BIN = process.env.DSH_BIN || 'dsh'
const PORT_BASE = Number(process.env.PROOFSTATE_PORT_BASE || 3990)
const MOCK_PORT_BASE = Number(process.env.PROOFSTATE_MOCK_PORT_BASE || 4020)
const CDP_PORT = Number(process.env.PROOFSTATE_CDP_PORT || 9387)
const VIEWPORT = { width: 1440, height: 1000 }
const LOCALE = 'zh-CN'
const THEME = 'light (default)'

/* The fresh baseline-source release build (2026-12-28) — the cached
 * ~/.local/share/sokonanoda/bin binary is stale for proof tests (see README). */
const DEFAULT_KERNEL = '/private/tmp/proof364-before-wt/target/release/sokonanoda'
const BEFORE_KERNEL = process.env.SOKONANODA_BEFORE_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL
const AFTER_KERNEL = process.env.SOKONANODA_AFTER_BIN || process.env.SOKONANODA_BIN || DEFAULT_KERNEL

/* ---------------------------------------------------------- #364 fixtures */
const P = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const STEPS4 = [
  'unfold IsSup',
  'constructor',
  'unfold UpperBound',
  'intro f hf\nunfold PointwiseLe',
]
const STEP5 = 'intro a'
const STEP6 = 'have hsup : IsSup β r (fun (y : β) => ∃ (f : α → β), F f ∧ (f a) = y) (h a) := hh a'
const STEP7 = 'apply And.left hsup (f a)\napply Exists.intro f\napply And.intro hf\nrfl'
const STEPS7 = [...STEPS4, STEP5, STEP6, STEP7]
const STEP_FUTURE = 'intro c hc'
const STEP_B = 'intro b'
const STEP_C = 'intro c'
const PATH_OLD_SUBMIT = 'intro a'

/* ---------------------------------------------------- state token (contract §1) */
function proofStateHash(proofId, stage, tactics) {
  const st = Number.isInteger(stage) && stage >= 0 ? stage : 0
  const arr = (Array.isArray(tactics) ? tactics : []).map((item) => String(item))
  const input = JSON.stringify([String(proofId), st, arr])
  let h = 0x811c9dc5 >>> 0
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
function proofStateToken(proofId, stage, tactics) {
  const st = Number.isInteger(stage) && stage >= 0 ? stage : 0
  return 's=' + st + '#' + proofStateHash(proofId, st, tactics)
}
const TOKEN_VECTORS = [
  { pid: 'set-theory/I.1/unit104-classical/not_forall_imp_exists', stage: 0, tactics: [], token: 's=0#ac0701ed' },
  { pid: 'set-theory/I.1/unit01-sets-membership/mem_of_subset', stage: 2, tactics: ['apply Set.ext', 'intro x'], token: 's=2#220b1831' },
  { pid: 'set-theory/I.11/unit32-pointwise/isSup_pointwise', stage: 4, tactics: STEPS4, token: 's=4#3b438605' },
]
const STAGE4_TOKEN = proofStateToken(P, 4, STEPS4)
const STAGE5A_TOKEN = proofStateToken(P, 5, [...STEPS4, STEP5])
const STAGE5B_TOKEN = proofStateToken(P, 5, [...STEPS4, STEP_B])
const STAGE5C_TOKEN = proofStateToken(P, 5, [...STEPS4, STEP_C])
const STAGE7_TOKEN = proofStateToken(P, 7, STEPS7)
const STAGE8_BODY = [...STEPS7, PATH_OLD_SUBMIT]
const STAGE8_TOKEN = proofStateToken(P, 8, STAGE8_BODY)
const TOKEN_BY_STAGE = { 4: STAGE4_TOKEN, 5: STAGE5A_TOKEN, 7: STAGE7_TOKEN, 8: STAGE8_TOKEN }

const LONG_DRAFT = '旧卡补充：' + '甲'.repeat(120) + 'TAIL-364-MARK' + '乙'.repeat(80)
function snippetOf(value, max) {
  const cleaned = String(value === null || value === undefined ? '' : value)
    .replace(/\s+/g, ' ').replace(/[\[\]|]/g, ' ').trim()
  if (cleaned === '') return ''
  return cleaned.length > max ? cleaned.slice(0, max - 1) + '…' : cleaned
}
const MOCK_MODEL_REPLY = '这是慢模型的通用回复（capture mock）。'
const MOCK_TITLE_REPLY = '做题会话'
const MOCK_TRANSLATOR_REPLY = JSON.stringify({ step: 'exact hwc\' a', note: '用 hwc\' a 收尾即可' })
const MOCK_SLOW_DELAY_MS = 1400

const OLD_BADGE = (s, c) => `旧卡 · 第 ${s} 步（当前第 ${c} 步）`
const badgeNone = { all: 'none' }

const SCENARIO_KEYS = ['a-old-submit', 'b-old-readonly', 'c-future-restore', 'e-legacy', 'f-stale-token']
const SCENARIO_DESCRIPTIONS = {
  'a-old-submit': 'stage 4 → 回到证明 → 3 steps to stage 7 → OLD stage-4 card inline submit `intro a`',
  'b-old-readonly': 'stage 4 → stage 7 → OLD stage-4 card 【提示】 → long draft + OLD stage-4 【反馈】 → hand-sent `撤销一步 @s=4#3b438605`',
  'c-future-restore': 'same walk as a (stage 5 + future 7) → OLD stage-7 card submit `intro c hc` → 【恢复第 7 步】',
  'e-legacy': 'stage 4 → stage 7 → hand-typed legacy tag `> P · 提交这一步\\nintro a` (no token)',
  'f-stale-token': 'After only: stage 7 → OLD stage-4 `intro b` (5, future 7) → OLD stage-4 `intro c` (5, future overwritten) → OLD stage-7 submit → stale',
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* ------------------------------------------------------------ check ledger */
const checks = new Map()
const failures = []
function check(label, condition, detail) {
  if (!checks.has(label)) checks.set(label, { ok: true, fails: [] })
  if (condition === true) return true
  checks.get(label).ok = false
  const line = label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail))
  checks.get(label).fails.push(detail)
  failures.push(line)
  return false
}

/* --------------------------------------------------------------- helpers */
function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 20000 }).trim()
}
function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function readTailText(file, max = 20000) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    return text.length > max ? text.slice(-max) : text
  } catch { return '' }
}
function norm(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}
function redact(text) {
  return String(text ?? '')
    .replace(/https?:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/g, '<dsh-web-url-redacted>')
    .replace(/token=[A-Za-z0-9_-]+/g, 'token:[redacted]')
}
function kernelVersion(file) {
  try { return execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' }
}
function sha256File(file) {
  try { return execFileSync('shasum', ['-a', '256', file], { encoding: 'utf8', timeout: 20000 }).trim().split(/\s+/)[0] || '' } catch { return '' }
}
function countKind(requests, kind) {
  return (Array.isArray(requests) ? requests : []).filter((item) => item && item.kind === kind).length
}
function mockCountsOf(requests) {
  return {
    translator: countKind(requests, 'translator'),
    title: countKind(requests, 'title'),
    model: countKind(requests, 'model'),
    total: Array.isArray(requests) ? requests.length : 0,
  }
}
function dirtyPaths(worktree) {
  try {
    return execFileSync('git', ['-C', worktree, 'status', '--porcelain'], { encoding: 'utf8', timeout: 20000 })
      .split('\n').map((line) => line.trim()).filter((line) => line !== '')
      .map((line) => {
        const m = /^[A-Z?!]{1,2}\s+(.*)$/.exec(line)
        return (m ? m[1] : line).split(' -> ').pop().trim()
      })
  } catch { return [] }
}
function logLinesSince(logPath, offset) {
  try {
    const buf = fs.readFileSync(logPath)
    const text = redact(buf.slice(Math.max(0, Number(offset) || 0)).toString('utf8'))
    return text.split('\n').map((line) => line.replace(/\s+$/, '')).filter((line) => line !== '' && !/^dsh web:/.test(line))
  } catch { return [] }
}
function serverLogSlice(lines) {
  return {
    lineCount: lines.length,
    routeLines: lines.filter((line) => /route=/.test(line)),
    cardLines: lines.filter((line) => /card fp=/.test(line)),
    proofLines: lines.filter((line) => /proof-|proof |advisor|consult|close|rewind|reopen|interleave/.test(line)),
    proofTries: lines.filter((line) => /\bproof-try\b/.test(line)),
    proofTriesRejected: lines.filter((line) => /\bproof-try-rejected\b/.test(line)),
    proofCardStateLines: lines.filter((line) => /\bproof-card-state\b/.test(line)),
    advisors: lines.filter((line) => /\bproof-advisor/.test(line)),
    translates: lines.filter((line) => /\bproof-translat|\bproof-plan\b/.test(line)),
    slowLines: lines.filter((line) => /\bslow |guard:|route=slow/.test(line)),
  }
}
function serverLogOf(logPath) {
  const lines = logLinesSince(logPath, 0)
  return Object.assign(serverLogSlice(lines), { tail: lines.slice(-50).join('\n') })
}

/* ------------------------------------------------------- worktrees/kernels */
if (!path.isAbsolute(CAP) || !CAP.startsWith('/tmp/proofstate')) {
  throw new Error('PROOFSTATE_CAP must be an absolute scratch dir under /tmp/proofstate*, got ' + JSON.stringify(CAP))
}
if (!fs.existsSync(path.join(BEFORE_WT, 'dsh/plugins/sokonanoda-dsh/index.js'))) {
  if (fs.existsSync(BEFORE_WT)) throw new Error('baseline worktree has no plugin: ' + BEFORE_WT)
  fs.mkdirSync(path.dirname(BEFORE_WT), { recursive: true })
  execFileSync('git', ['-C', REPO, 'worktree', 'add', '--detach', BEFORE_WT, BEFORE_REV], { stdio: 'inherit' })
}
const BEFORE_REV_RESOLVED = git(BEFORE_WT, ['rev-parse', 'HEAD'])
const AFTER_REV_RESOLVED = git(REPO, ['rev-parse', 'HEAD'])
if (!BEFORE_REV_RESOLVED.startsWith(BEFORE_REV)) {
  throw new Error(`baseline worktree ${BEFORE_WT} is at ${BEFORE_REV_RESOLVED}, expected ${BEFORE_REV}*`)
}
const AFTER_COMMITS = (() => {
  try { return git(REPO, ['log', '--oneline', `${BEFORE_REV_RESOLVED}..${AFTER_REV_RESOLVED}`]).split('\n').filter(Boolean) } catch { return [] }
})()
const AFTER_DIRTY_AT_START = dirtyPaths(REPO)

/* --------------------------------------------------- scenario table / seeds */
const S_OPEN = { stage: 4, status: 'open' }
const S_LAST = { last: true }
const SCENARIOS = [
  {
    key: 'a-old-submit',
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      { name: 'step5', kind: 'card-submit', target: S_LAST, text: STEP5 },
      { name: 'step6', kind: 'card-submit', target: S_LAST, text: STEP6 },
      { name: 'step7', kind: 'card-submit', target: S_LAST, text: STEP7 },
      {
        name: 'badge-before',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 7) },
            { stage: 5, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(5, 7) },
            { stage: 6, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(6, 7) },
            { stage: 7, status: 'open', which: 'first', state: null },
          ]
          : 'none',
        shots: [{ kind: 'viewport', target: S_OPEN, name: 'a-1-old-card.png' }],
      },
      {
        name: 'old-submit',
        kind: 'card-submit',
        target: S_OPEN,
        text: PATH_OLD_SUBMIT,
        shots: [
          { kind: 'span', from: { stage: 7, status: 'open' }, name: 'a-2-old-submit.png' },
          { kind: 'viewport', target: S_LAST, name: 'a-3-new-card.png' },
        ],
      },
      {
        name: 'badge-after',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 5) },
            { stage: 5, status: 'open', which: 'first', state: null },
            { stage: 5, status: 'open', which: 'last', state: null },
            { stage: 6, status: 'open', which: 'first', state: 'future', text: OLD_BADGE(6, 5) },
            { stage: 7, status: 'open', which: 'first', state: 'future', text: OLD_BADGE(7, 5) },
          ]
          : 'none',
        shots: [{ kind: 'viewport', target: S_OPEN, name: 'a-4-old-card-after.png' }],
      },
    ],
  },
  {
    key: 'b-old-readonly',
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      { name: 'step5', kind: 'card-submit', target: S_LAST, text: STEP5 },
      { name: 'step6', kind: 'card-submit', target: S_LAST, text: STEP6 },
      { name: 'step7', kind: 'card-submit', target: S_LAST, text: STEP7 },
      {
        name: 'badge-before',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 7) },
            { stage: 7, status: 'open', which: 'first', state: null },
          ]
          : 'none',
      },
      {
        name: 'old-hint',
        kind: 'card-click',
        target: S_OPEN,
        selector: 'button[data-action="proof-hint"]',
        shots: [{ kind: 'span', from: { stage: 7, status: 'open' }, name: 'b-1-old-hint.png' }],
      },
      {
        name: 'badge-after-hint',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 7) },
            { stage: 4, status: 'note', which: 'last', state: 'old', text: OLD_BADGE(4, 7) },
            { stage: 7, status: 'open', which: 'first', state: null },
          ]
          : 'none',
      },
      {
        name: 'old-feedback',
        kind: 'card-feedback',
        target: S_OPEN,
        draft: LONG_DRAFT,
        shots: [{ kind: 'user', name: 'b-2-feedback.png' }],
      },
      {
        name: 'undo-token',
        kind: 'send',
        text: `> ${P} · 撤销一步 @${STAGE4_TOKEN}`,
        shots: [{ kind: 'user', name: 'b-3-undo.png' }],
      },
      {
        name: 'badge-after-undo',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'future', text: OLD_BADGE(4, 3) },
            { stage: 7, status: 'open', which: 'first', state: 'future', text: OLD_BADGE(7, 3) },
            { stage: 3, status: 'open', which: 'last', state: null },
          ]
          : 'none',
        shots: [{ kind: 'viewport', target: S_OPEN, name: 'b-4-old4-after-undo.png' }],
      },
    ],
  },
  {
    key: 'c-future-restore',
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      { name: 'step5', kind: 'card-submit', target: S_LAST, text: STEP5 },
      { name: 'step6', kind: 'card-submit', target: S_LAST, text: STEP6 },
      { name: 'step7', kind: 'card-submit', target: S_LAST, text: STEP7 },
      {
        name: 'old-submit',
        kind: 'card-submit',
        target: S_OPEN,
        text: PATH_OLD_SUBMIT,
        shots: [{ kind: 'viewport', target: S_LAST, name: 'c-0-after-rebase.png' }],
      },
      {
        name: 'badge-before-future',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 5) },
            { stage: 7, status: 'open', which: 'first', state: 'future', text: OLD_BADGE(7, 5) },
            { stage: 5, status: 'open', which: 'last', state: null },
          ]
          : 'none',
      },
      {
        name: 'future-submit',
        kind: 'card-submit',
        target: { stage: 7, status: 'open' },
        text: STEP_FUTURE,
        shots: [{ kind: 'span', from: { stage: 7, status: 'open' }, name: 'c-1-future-submit.png' }],
      },
      {
        name: 'restore',
        kind: 'card-click',
        target: S_LAST,
        selector: 'button[data-action="proof-restore-future"]',
        only: 'after',
        shots: [{ kind: 'span', from: { index: -2 }, name: 'c-2-restored.png' }],
      },
      {
        name: 'badge-final',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 7) },
            { stage: 5, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(5, 7) },
            { stage: 6, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(6, 7) },
            { stage: 7, status: 'open', which: 'first', state: null },
            { stage: 7, status: 'open', which: 'last', state: null },
          ]
          : 'none',
      },
    ],
  },
  {
    key: 'e-legacy',
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      { name: 'step5', kind: 'card-submit', target: S_LAST, text: STEP5 },
      { name: 'step6', kind: 'card-submit', target: S_LAST, text: STEP6 },
      { name: 'step7', kind: 'card-submit', target: S_LAST, text: STEP7 },
      {
        name: 'legacy',
        kind: 'send',
        text: `> ${P} · 提交这一步\n${PATH_OLD_SUBMIT}`,
        shots: [{ kind: 'span', from: { stage: 7, status: 'open' }, name: 'e-1-legacy.png' }],
      },
      {
        name: 'badge-after',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 8) },
            { stage: 7, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(7, 8) },
            { stage: 8, status: 'open', which: 'last', state: null },
          ]
          : 'none',
      },
      {
        name: 'restore-nofuture',
        kind: 'send',
        text: `> ${P} · 恢复后续 @${STAGE8_TOKEN}`,
        shots: [{ kind: 'user', name: 'e-2-restore-nofuture.png' }],
      },
      {
        name: 'badge-after-restore',
        kind: 'wait-badge',
        expect: (side) => side === 'after'
          ? [
            { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 8) },
            { stage: 7, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(7, 8) },
            { stage: 8, status: 'open', which: 'last', state: null },
          ]
          : 'none',
      },
    ],
  },
  {
    key: 'f-stale-token',
    only: 'after',
    steps: [
      { name: 'resume', kind: 'send', text: '回到证明' },
      { name: 'step5', kind: 'card-submit', target: S_LAST, text: STEP5 },
      { name: 'step6', kind: 'card-submit', target: S_LAST, text: STEP6 },
      { name: 'step7', kind: 'card-submit', target: S_LAST, text: STEP7 },
      {
        name: 'old4-b',
        kind: 'card-submit',
        target: S_OPEN,
        text: STEP_B,
      },
      {
        name: 'old4-c',
        kind: 'card-submit',
        target: S_OPEN,
        text: STEP_C,
        shots: [{ kind: 'viewport', target: S_LAST, name: 'f-0-second-rebase.png' }],
      },
      {
        name: 'badge-before-stale',
        kind: 'wait-badge',
        expect: [
          { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 5) },
          { stage: 7, status: 'open', which: 'first', state: 'future', text: OLD_BADGE(7, 5) },
          { stage: 5, status: 'open', which: 'last', state: null },
        ],
        shots: [{ kind: 'viewport', target: { stage: 7, status: 'open' }, name: 'f-1-old7-future-badge.png' }],
      },
      {
        name: 'old7-stale',
        kind: 'card-submit',
        target: { stage: 7, status: 'open' },
        text: STEP_FUTURE,
        shots: [{ kind: 'span', from: { stage: 7, status: 'open' }, name: 'f-2-stale.png' }],
      },
      {
        name: 'badge-final',
        kind: 'wait-badge',
        expect: [
          { stage: 4, status: 'open', which: 'first', state: 'old', text: OLD_BADGE(4, 5) },
          { stage: 7, status: 'open', which: 'first', state: 'future', text: OLD_BADGE(7, 5) },
          { stage: 5, status: 'open', which: 'last', state: null },
        ],
      },
    ],
  },
]
const KEYS = SCENARIO_KEYS

const SIDE_LABEL = SIDE === 'both' ? 'both' : SIDE
if (!['before', 'after', 'both'].includes(SIDE)) throw new Error('PROOFSTATE_SIDE must be before|after|both, got ' + JSON.stringify(SIDE))
const selectedRaw = String(process.env.PROOFSTATE_SCENARIOS || process.env.SCENARIOS || '')
  .split(',').map((item) => item.trim()).filter((item) => item !== '')
function keyMatches(key, side) {
  if (selectedRaw.length === 0) return true
  return selectedRaw.includes(key) || selectedRaw.includes(`${side}-${key}`)
}
function scenarioForSide(base, side) { return base.only === undefined || base.only === side }
const sides = SIDE === 'both' ? ['before', 'after'] : [SIDE]
for (const side of sides) {
  if (!SCENARIOS.some((base) => scenarioForSide(base, side) && keyMatches(base.key, side))) {
    throw new Error(`PROOFSTATE_SCENARIOS selected no scenario for side ${side}: ` + selectedRaw.join(','))
  }
}

/* Common seed: live proof P in flight at stage 4 (the first four accepted
 * steps); no question in flight, history empty, no done/skip/close. */
function buildSeed(key) {
  return {
    version: 1,
    session: '',
    order_mode: 'sequential',
    issued_qid: null,
    issued_at: null,
    issued_code: null,
    history: [],
    flow: { served: 0, lastExercise: 0 },
    issued_proof: P,
    proof_body: STEPS4.slice(),
    proof_stage: {},
    proof_done: {},
    proof_skipped: [],
    skipped: [],
    last_card: 'proof',
    last_decision: null,
    calibration: { step: 0, done: false },
    taught: {},
    proof_future: null,
  }
}

/* ------------------------------------------------------ isolated profiles */
fs.rmSync(CAP, { recursive: true, force: true })
fs.mkdirSync(CAP, { recursive: true })
const credSrc = path.join(process.env.HOME || '', '.dsh/.credentials.yaml')
const hasCreds = fs.existsSync(credSrc)

function profilePatch(mockPort) {
  return `- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      opencode-go-pool:
        displayName: Capture Mock
        apiKeyEnv: CAP_MOCK_TOKEN
        api: openai-completions
        baseURL: http://127.0.0.1:${mockPort}/v1
        reasoning: high
        models:
          - id: deepseek-v4.1-flash
            contextWindow: 1000000
            maxTokens: 384000
            compat:
              thinkingFormat: deepseek
              maxTokensField: max_tokens
              requiresReasoningContentOnAssistantMessages: true
            reasoningEfforts:
              off: null
              low: low
              high: high
              max: max

- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: opencode-go-pool
    model: deepseek-v4.1-flash
    reasoningEffort: max

- id: locale
  name: '@deepseek-ai/dsh-client-locale'
  config:
    preference: zh
`
}

function prepareHome(sc) {
  const home = path.join(CAP, `home-${sc.id}`)
  const data = path.join(CAP, `data-${sc.id}`)
  if (typeof home !== 'string' || !path.isAbsolute(home) || !home.startsWith(CAP)) {
    throw new Error('bad isolated DSH_HOME: ' + JSON.stringify(home))
  }
  if (typeof data !== 'string' || !path.isAbsolute(data) || !data.startsWith(CAP)) {
    throw new Error('bad isolated SOKO_DSH_DATA: ' + JSON.stringify(data))
  }
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  if (hasCreds) {
    fs.copyFileSync(credSrc, path.join(home, '.credentials.yaml'))
    fs.chmodSync(path.join(home, '.credentials.yaml'), 0o600)
  }
  execFileSync(DSH_BIN, ['plugin', '--profile', 'web', 'add', path.join(sc.worktree, 'dsh/plugins/sokonanoda-dsh')], {
    env: { ...process.env, DSH_HOME: home }, stdio: 'pipe', timeout: 60000,
  })
  fs.mkdirSync(path.join(home, 'profiles/web'), { recursive: true })
  fs.writeFileSync(path.join(home, 'profiles/web/cordis.patch.yml'), profilePatch(sc.mockPort), 'utf8')
  return { home, data }
}

/* ------------------------------------------------------------- mock LLM */
/* One local mock for proof-translator, session title and the slow model.
 *   - translator requests (system contains `tactic 翻译器`) → MOCK_TRANSLATOR_REPLY
 *   - session-title requests (`Create a concise title…`) → MOCK_TITLE_REPLY (immediate)
 *   - everything else (the slow agent model, streaming SSE) → MOCK_MODEL_REPLY
 *     after MOCK_SLOW_DELAY_MS.
 * `kind` is decided from the system prompt, never from state. The last user
 * message is recorded in full (`lastUserText`) so feedback text delivered to
 * the main model can be asserted. */
function startMock(sc) {
  const logFile = path.join(CAP, `mock-${sc.id}.jsonl`)
  const requests = []
  const flatten = (content) => {
    if (typeof content === 'string') return content
    if (Array.isArray(content)) return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join(' ')
    return ''
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      let parsed = null
      try { parsed = JSON.parse(raw) } catch { /* non-JSON */ }
      const messages = Array.isArray(parsed?.messages) ? parsed.messages : []
      const system = String(messages[0]?.content ?? '')
      const flat = messages.map((item) => flatten(item?.content)).join('\n')
      const lastUserMsg = [...messages].reverse().find((item) => item && item.role === 'user') || null
      const isTranslate = /tactic 翻译器/.test(system) || (/sokonanoda/.test(system) && /翻译器/.test(system))
      const isTitle = !isTranslate && /^Create a concise title/.test(system)
      const kind = isTranslate ? 'translator' : (isTitle ? 'title' : 'model')
      const content = kind === 'translator' ? MOCK_TRANSLATOR_REPLY : (kind === 'title' ? MOCK_TITLE_REPLY : MOCK_MODEL_REPLY)
      const stream = parsed?.stream === true
      const entry = {
        at: new Date().toISOString(), kind, translator: kind === 'translator', stream,
        model: String(parsed?.model ?? ''), systemHead: norm(system).slice(0, 140), userHead: norm(flat).slice(-200),
        lastUserText: norm(lastUserMsg === null ? '' : flatten(lastUserMsg.content)).slice(0, 4000),
        delayMs: kind === 'model' ? MOCK_SLOW_DELAY_MS : 0,
      }
      requests.push(entry)
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      const send = () => {
        if (!stream) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            id: 'chatcmpl-proofstate-' + requests.length, object: 'chat.completion',
            created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
        const base = { id: 'chatcmpl-proofstate-' + requests.length, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: entry.model || 'capture-mock' }
        res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })) + '\n\n')
        res.write('data: ' + JSON.stringify(Object.assign({}, base, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })) + '\n\n')
        res.write('data: [DONE]\n\n')
        res.end()
      }
      if (kind === 'model' && MOCK_SLOW_DELAY_MS > 0) setTimeout(send, MOCK_SLOW_DELAY_MS)
      else send()
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(sc.mockPort, '127.0.0.1', () => {
      resolve({ server, requests, logFile, counts: () => mockCountsOf(requests) })
    })
  })
}

async function startServer(sc, home, data) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw new Error(`${sc.id}: DSH_HOME must be absolute, got ${JSON.stringify(home)}`)
  if (typeof data !== 'string' || !path.isAbsolute(data)) throw new Error(`${sc.id}: SOKO_DSH_DATA must be absolute, got ${JSON.stringify(data)}`)
  const logPath = path.join(CAP, `${sc.id}-server.log`)
  const out = fs.openSync(logPath, 'w')
  const env = {
    ...process.env,
    DSH_HOME: home,
    SOKO_DSH_DATA: data,
    CAP_MOCK_TOKEN: 'capture-mock-token',
    LANG: 'zh_CN.UTF-8',
    SOKONANODA_BIN: sc.kernel,
  }
  const child = spawn(DSH_BIN, ['--profile', 'web', '--no-open', '--port', String(sc.port)], { cwd: sc.worktree, env, stdio: ['ignore', out, out] })
  const re = new RegExp(`http://127\\.0\\.0\\.1:${sc.port}/\\?token=([A-Za-z0-9_-]+)`)
  for (let i = 0; i < 300; i += 1) {
    const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
    const match = log.match(re)
    if (match !== null) return { child, url: `http://127.0.0.1:${sc.port}/?token=${match[1]}`, logPath }
    if (child.exitCode !== null) throw new Error(`dsh web (${sc.id}) exited: ` + redact(readTailText(logPath)))
    await sleep(200)
  }
  throw new Error(`dsh web (${sc.id}) did not print its token URL: ` + redact(readTailText(logPath)))
}

async function startScenario(sc) {
  const { home, data } = prepareHome(sc)
  const seed = buildSeed(sc.key)
  fs.mkdirSync(path.join(data, 'quiz'), { recursive: true })
  fs.writeFileSync(path.join(data, 'quiz', 'default.json'), JSON.stringify(seed, null, 2) + '\n')
  const mock = await startMock(sc)
  let server = null
  try {
    server = await startServer(sc, home, data)
  } catch (error) {
    try { mock.server.close() } catch { /* best effort */ }
    throw error
  }
  return { home, data, mock, seedRaw: seed, ...server }
}

async function stopScenario(info) {
  if (info === null || info === undefined) return
  const { child, mock } = info
  try { child.kill('SIGKILL') } catch { /* gone */ }
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve()
    const timer = setTimeout(resolve, 3000)
    child.once('exit', () => { clearTimeout(timer); resolve() })
  })
  mock.server.closeAllConnections?.()
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 1500)
    try { mock.server.close(() => { clearTimeout(timer); resolve() }) } catch { clearTimeout(timer); resolve() }
  })
  await sleep(450)
}

/* -------------------------------------------------------------- CDP client */
function launchChrome() {
  const dir = path.join(CAP, 'chrome')
  fs.mkdirSync(dir, { recursive: true })
  return spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${VIEWPORT.width},${VIEWPORT.height}`, '--lang=zh-CN', 'about:blank',
  ], { stdio: 'ignore' })
}

async function connectChrome() {
  for (let i = 0; i < 160; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()
      const page = list.find((entry) => entry.type === 'page')
      if (page !== undefined) {
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
        return ws
      }
    } catch { /* retry */ }
    await sleep(150)
  }
  throw new Error('chrome CDP did not come up')
}

function makeDriver(ws) {
  const pending = new Map()
  const eventWaiters = []
  let nextId = 1
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id !== undefined) {
      const entry = pending.get(message.id)
      if (entry === undefined) return
      pending.delete(message.id)
      if (message.error !== undefined) entry.reject(new Error(JSON.stringify(message.error)))
      else entry.resolve(message.result)
      return
    }
    for (let index = eventWaiters.length - 1; index >= 0; index -= 1) {
      if (eventWaiters[index].method === message.method) {
        eventWaiters.splice(index, 1)[0].resolve(message.params)
      }
    }
  }
  const send = (method, params = {}) => {
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  const once = (method, timeoutMs = 30000) => new Promise((resolve, reject) => {
    const waiter = { method, resolve }
    eventWaiters.push(waiter)
    setTimeout(() => {
      const index = eventWaiters.indexOf(waiter)
      if (index >= 0) { eventWaiters.splice(index, 1); reject(new Error('timeout waiting ' + method)) }
    }, timeoutMs)
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (result.exceptionDetails !== undefined) {
      throw new Error('evaluate failed: ' + JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails.text))
    }
    return result.result.value
  }
  const navigate = async (url) => {
    const loaded = once('Page.loadEventFired')
    await send('Page.navigate', { url })
    await loaded
    await sleep(900)
    await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true')
    await sleep(300)
  }
  const shot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.writeFileSync(path.join(DIR, name), Buffer.from(result.data, 'base64'))
  }
  const waitFor = async (expression, timeoutMs = 30000, stepMs = 250) => {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      try { if (await evaluate(expression) === true) return Date.now() - started } catch { /* navigating */ }
      await sleep(stepMs)
    }
    return -1
  }
  /* 1440x1000 viewport screenshot of one fence (scrolled to the top of the
   * chat viewport; DOM readings are always taken at 1440x1000 first). */
  const shotViewport = async (name, target) => {
    const pre = await evaluate(`(() => {
      const meta = (${pageLocateFence.toString()})(${JSON.stringify(target || { last: true })});
      if (!meta.match) return { error: 'fence not found', metas: meta.metas };
      const fences = [...document.querySelectorAll('.dslc-fence')];
      fences[meta.match.index].scrollIntoView({ block: 'start' });
      return { meta: meta.match };
    })()`)
    if (pre === null || pre.error !== undefined) return { mode: 'viewport', name, error: pre && pre.error, pre }
    await sleep(700)
    const measure = async () => evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[${Number(pre.meta.index)}] || null;
      if (f === null) return null;
      const r = f.getBoundingClientRect();
      const badges = [...f.querySelectorAll('[data-proof-state-badge]')].map((el) => ({ text: String(el.textContent || '').trim(), state: el.getAttribute('data-proof-card-state') || '' }));
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), viewportW: window.innerWidth, viewportH: window.innerHeight, badges };
    })()`)
    const rect0 = await measure()
    if (rect0 === null) return { mode: 'viewport', name, target: pre.meta, error: 'measure failed' }
    /* Grow the 1440-wide viewport only when the target card is taller than 1000. */
    const tall = Math.min(5600, Math.max(VIEWPORT.height, Math.ceil(rect0.bottom + 130)))
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
      await sleep(650)
    }
    const rect = await measure()
    await sleep(380)
    await shot(name)
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
      await sleep(600)
    }
    return {
      mode: 'viewport', name, target: pre.meta,
      tall,
      exact1000: tall === VIEWPORT.height,
      rect,
      fits: rect !== null && rect.top >= 0 && rect.bottom <= tall - 20 && rect.viewportW === VIEWPORT.width,
      viewport: VIEWPORT,
    }
  }
  /* 1440x1000 viewport screenshot scrolled to the last (or chosen) user bubble,
   * showing the sent message + the reply below it. */
  const shotUser = async (name, userIndex = -1) => {
    const pre = await evaluate(`(() => {
      const nodes = [...document.querySelectorAll('[data-chat-node-key]')];
      const users = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'user');
      const want = ${Number(userIndex)};
      const u = users[want >= 0 ? Math.min(want, users.length - 1) : users.length - 1] || null;
      if (u === null) return null;
      u.scrollIntoView({ block: 'start' });
      return { userIndex: users.indexOf(u), userCount: users.length };
    })()`)
    if (pre === null) return { mode: 'user', name, error: 'no user node' }
    await sleep(700)
    const measure = async () => evaluate(`(() => {
      const nodes = [...document.querySelectorAll('[data-chat-node-key]')];
      const users = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'user');
      const assists = nodes.filter((n) => n.getAttribute('data-chat-flow-kind') === 'assistant-step');
      const u = users[${Number(pre.userIndex)}] || null;
      const a = assists[assists.length - 1] || null;
      if (u === null) return null;
      const ur = u.getBoundingClientRect();
      const ar = a === null ? null : a.getBoundingClientRect();
      return { userTop: Math.round(ur.top), userBottom: Math.round(ur.bottom), lastAssistantTop: ar === null ? null : Math.round(ar.top), lastAssistantBottom: ar === null ? null : Math.round(ar.bottom), viewportW: window.innerWidth, viewportH: window.innerHeight };
    })()`)
    const m0 = await measure()
    if (m0 === null) return { mode: 'user', name, error: 'measure failed' }
    const tall = Math.min(5600, Math.max(VIEWPORT.height, Math.ceil((m0.lastAssistantBottom === null ? m0.userBottom : m0.lastAssistantBottom) + 130)))
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
      await sleep(650)
    }
    const rect = await measure()
    await sleep(380)
    await shot(name)
    if (tall > VIEWPORT.height) {
      await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
      await sleep(600)
    }
    return {
      mode: 'user', name,
      pre,
      tall,
      exact1000: tall === VIEWPORT.height,
      rect,
      fits: rect !== null && rect.userTop >= 0 && rect.lastAssistantBottom !== null && rect.lastAssistantBottom <= tall - 20 && rect.viewportW === VIEWPORT.width,
      viewport: VIEWPORT,
    }
  }
  /* Tall span screenshot: scroll `from` fence to the top, grow the 1440-wide
   * viewport to the bottom of the last fence, capture, restore 1440x1000. */
  const shotSpan = async (name, fromTarget) => {
    const pre = await evaluate(`(() => {
      const from = (${pageLocateFence.toString()})(${JSON.stringify(fromTarget || {})});
      if (!from.match) return { error: 'from fence not found', metas: from.metas };
      const fences = [...document.querySelectorAll('.dslc-fence')];
      fences[from.match.index].scrollIntoView({ block: 'start' });
      return { from: from.match, lastIndex: fences.length - 1 };
    })()`)
    if (pre === null || pre.error !== undefined) return { mode: 'span', name, error: pre && pre.error, pre }
    await sleep(650)
    const measure = async () => evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const first = fences[${Number(pre.from.index)}] || null;
      const last = fences[fences.length - 1] || null;
      if (first === null || last === null) return null;
      const fr = first.getBoundingClientRect();
      const lr = last.getBoundingClientRect();
      const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\\s+$/, '').trim());
      const label = (f) => {
        const stageText = textOf(f.querySelector('.dslc-proof-id'));
        const m = /阶段\\s*(\\d+)/.exec(stageText);
        return { stage: m ? Number(m[1]) : null, stageText, badge: textOf(f.querySelector('[data-proof-state-badge]')) };
      };
      return { firstTop: Math.round(fr.top), firstBottom: Math.round(fr.bottom), lastTop: Math.round(lr.top), lastBottom: Math.round(lr.bottom), firstFence: label(first), lastFence: label(last), viewportW: window.innerWidth, viewportH: window.innerHeight, docHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) };
    })()`)
    const first = await measure()
    if (first === null) return { mode: 'span', name, error: 'measure failed', pre }
    const tall = Math.min(5600, Math.max(VIEWPORT.height, Math.ceil(first.lastBottom + 150)))
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: tall, deviceScaleFactor: 1, mobile: false })
    await sleep(650)
    const second = await measure()
    await sleep(450)
    await shot(name)
    await send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
    await sleep(600)
    return {
      mode: 'span', name, tall,
      from: pre.from,
      first, second,
      fits: second !== null && second.viewportW === VIEWPORT.width && second.firstTop >= -4 && second.lastBottom <= tall - 20,
      viewport: VIEWPORT,
    }
  }
  return { send, evaluate, navigate, shot, shotViewport, shotUser, shotSpan, waitFor }
}
/* --------------------------------------------------------- browser-side DOM */
function countAssistants() {
  return [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step').length
}
function countUsers() {
  return [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'user').length
}
/* A new turn is complete when a new assistant-step exists, is non-empty, and is
 * no longer streaming (neither the markdown root nor a card fence is streaming). */
function newReplyReady(beforeCount) {
  const steps = [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step')
  if (steps.length <= beforeCount) return false
  const last = steps[steps.length - 1]
  if (last.querySelector('[data-streaming]')) return false
  if (last.querySelector('.dslc-fence.is-streaming')) return false
  if (String(last.innerText || '').trim().length === 0) return false
  return true
}
/* Comprehensive DOM reading: every card fence (kind/stage/status/proof id/
 * badges/buttons/restore-future button/note/hints/goals/tactics/diags/input),
 * every assistant step (full text + text without fences) and every user
 * message (bubble text/raw/quote previews). */
function readDom() {
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const attrOf = (el, name) => (el === null || el === undefined ? '' : (el.getAttribute(name) || ''))
  const stripFences = (node) => {
    const clone = node.cloneNode(true)
    clone.querySelectorAll('.dslc-fence').forEach((el) => el.remove())
    clone.style.position = 'fixed'
    clone.style.left = '-100000px'
    clone.style.top = '0'
    clone.style.width = Math.max(240, Math.round(node.getBoundingClientRect().width || 640)) + 'px'
    clone.style.pointerEvents = 'none'
    document.body.appendChild(clone)
    const out = String(clone.innerText || clone.textContent || '').trim()
    clone.remove()
    return out
  }
  const allFences = [...document.querySelectorAll('.dslc-fence')]
  const readFence = (f, index) => {
    const cardEl = f.querySelector('[data-learn-card]')
    const kind = attrOf(f, 'data-learn-card-fence')
    const codeEl = f.querySelector('.dslc-code-line')
    const proofIdEl = f.querySelector('.dslc-proof-id')
    const proofIdText = textOf(proofIdEl)
    const stageMatch = /阶段\s*(\d+)/.exec(proofIdText)
    const stage = stageMatch !== null ? Number(stageMatch[1]) : null
    const badges = [...f.querySelectorAll('[data-proof-state-badge]')].map((el) => ({
      text: textOf(el),
      state: attrOf(el, 'data-proof-card-state'),
    }))
    const options = [...f.querySelectorAll('.dslc-opt')].map((o) => ({
      letter: attrOf(o, 'data-letter'),
      picked: attrOf(o, 'data-picked') === '1',
      pickable: attrOf(o, 'data-pickable') === '1',
      text: textOf(o.querySelector('.dslc-opttext') || o),
    }))
    const rows = [...f.querySelectorAll('.dslc-tactic-row')]
    const latestRows = rows.filter((r) => attrOf(r, 'data-tactic-latest') === '1')
    const goals = [...f.querySelectorAll('.dslc-goal')].map((g) => ({
      index: attrOf(g, 'data-goal-index'),
      head: textOf(g.querySelector('.dslc-goal-head')),
      text: textOf(g),
    }))
    const diags = [...f.querySelectorAll('.dslc-diag')].map((row) => ({
      code: attrOf(row, 'data-diag-code') || textOf(row.querySelector('.dslc-diag-code')),
      step: attrOf(row, 'data-diag-step'),
      line: attrOf(row, 'data-diag-line'),
      msg: textOf(row.querySelector('.dslc-diag-msg')),
      text: textOf(row),
    }))
    const buttons = [...f.querySelectorAll('button[data-action]')].map((b) => ({
      action: attrOf(b, 'data-action'),
      label: textOf(b),
      reopen: attrOf(b, 'data-reopen'),
      restoreFuture: attrOf(b, 'data-restore-future'),
      disabled: b.disabled === true,
    }))
    const noteEls = [...f.querySelectorAll('.dslc-goal-note')]
    const actionHintEls = noteEls.filter((el) => el.closest('[data-action="proof-actions"]') !== null)
    const serverNoteEls = noteEls.filter((el) => el.closest('[data-action="proof-actions"]') === null)
    const noteTexts = serverNoteEls.map(textOf)
    const actionHintText = actionHintEls.length > 0 ? textOf(actionHintEls[0]) : ''
    const stateNotices = [...f.querySelectorAll('[data-card-state-notice]')].map(textOf)
    const stateNoticeText = stateNotices.length > 0 ? stateNotices[0] : ''
    const hints = [...f.querySelectorAll('.dslc-proof-hint')].map(textOf)
    return {
      index,
      isLast: index === allFences.length - 1,
      kind,
      cardKind: cardEl === null ? '' : attrOf(cardEl, 'data-learn-card'),
      stage,
      stageText: proofIdText,
      code: textOf(codeEl),
      pathText: textOf(f.querySelector('.dslc-path-line')),
      stem: textOf(f.querySelector('.dslc-stem')),
      headingText: textOf(f.querySelector('.dslc-heading')),
      statementText: textOf(f.querySelector('.dslc-statement')),
      sourceText: textOf(f.querySelector('.dslc-proof-source')),
      optionCount: options.length,
      options,
      picked: options.filter((o) => o.picked).map((o) => o.letter),
      pickable: options.filter((o) => o.pickable).map((o) => o.letter),
      proofIdText,
      proofId: proofIdText.replace(/\s*·\s*阶段\s*\d+\s*$/, '').trim(),
      statusData: attrOf(f.querySelector('.dslc-chip[data-status]'), 'data-status'),
      statusText: textOf(f.querySelector('.dslc-chip[data-status]')),
      hasProofChip: f.querySelector('.dslc-chip-proof') !== null,
      closeOrigins: [...f.querySelectorAll('[data-close-origin]')].map((el) => attrOf(el, 'data-close-origin')),
      consultKinds: [...f.querySelectorAll('[data-consult-kind]')].map((el) => attrOf(el, 'data-consult-kind')),
      goalCount: goals.length,
      goals,
      tacticRows: rows.length,
      tacticRowTexts: rows.map((r) => textOf(r.querySelector('.dslc-tactics-code') || r)),
      tacticRowFullTexts: rows.map((r) => textOf(r)),
      latestTacticRows: latestRows.length,
      latestTacticText: latestRows.length > 0 ? textOf(latestRows[latestRows.length - 1].querySelector('.dslc-tactics-code') || latestRows[latestRows.length - 1]) : '',
      lastTacticText: rows.length > 0 ? textOf(rows[rows.length - 1].querySelector('.dslc-tactics-code') || rows[rows.length - 1]) : '',
      noteText: noteTexts.length > 0 ? noteTexts[0] : '',
      noteTexts,
      actionHintText,
      stateNoticeText,
      stateNotices,
      hints,
      hintCount: hints.length,
      hintSuggestionFolded: f.querySelector('[data-hint-suggestion="1"]') !== null,
      badges,
      diagCount: diags.length,
      diags,
      buttons,
      futureButtons: buttons.filter((b) => b.action === 'proof-restore-future'),
      inputPresent: f.querySelector('[data-action="proof-step-input"]') !== null,
      inputValue: f.querySelector('[data-action="proof-step-input"]') === null ? null : String(f.querySelector('[data-action="proof-step-input"]').value || ''),
      fenceText: textOf(f),
      cardText: cardEl === null ? textOf(f) : textOf(cardEl),
    }
  }
  const fences = allFences.map((f, index) => readFence(f, index))
  const assistantNodes = [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'assistant-step')
  const assistants = assistantNodes.map((node) => ({
    full: textOf(node),
    bareText: stripFences(node),
    hasFence: node.querySelector('.dslc-fence') !== null,
    fenceCount: node.querySelectorAll('.dslc-fence').length,
  }))
  const userNodes = [...document.querySelectorAll('[data-chat-node-key]')]
    .filter((node) => node.getAttribute('data-chat-flow-kind') === 'user')
  const users = userNodes.map((node) => {
    const bubble = node.querySelector('[data-message-bubble]')
    const el = bubble === null ? node : bubble
    const quotes = [...el.querySelectorAll('[data-quote-preview]')].map((q) => String(q.innerText || q.textContent || '').trim())
    return {
      text: String(el.innerText || '').replace(/\s+$/, '').trim(),
      raw: String(el.textContent || '').trim(),
      quoteCount: quotes.length,
      quotes,
    }
  })
  const lastFence = fences.length > 0 ? fences[fences.length - 1] : null
  const lastAssistant = assistants.length > 0 ? assistants[assistants.length - 1] : null
  const allBadges = fences.flatMap((f) => f.badges.map((b) => ({ fence: f.index, stage: f.stage, ...b })))
  return {
    fenceCount: fences.length,
    fences,
    allBadges,
    badgeCount: allBadges.length,
    lastFence,
    assistants,
    assistantCount: assistants.length,
    lastAssistant,
    users,
    userNodeCount: users.length,
    bodyTail: String(document.body.innerText || '').slice(-900),
  }
}
/* Locate one fence by `{last:true}`, `{index:-1|-2|N}`, or `{stage,status,kind,proofId}`
 * (+ `which:'first'|'last'`). A negative index counts from the end. */
function pageLocateFence(target) {
  const t = target !== null && typeof target === 'object' ? target : { last: true }
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const attrOf = (el, name) => (el === null || el === undefined ? '' : (el.getAttribute(name) || ''))
  const fences = [...document.querySelectorAll('.dslc-fence')]
  const metas = fences.map((f, index) => {
    const stageText = textOf(f.querySelector('.dslc-proof-id'))
    const m = /阶段\s*(\d+)/.exec(stageText)
    const statusEl = f.querySelector('.dslc-chip[data-status]')
    return {
      index,
      kind: attrOf(f, 'data-learn-card-fence'),
      stage: m !== null ? Number(m[1]) : null,
      stageText,
      proofId: stageText.replace(/\s*·\s*阶段\s*\d+\s*$/, '').trim(),
      status: attrOf(statusEl, 'data-status'),
      badges: [...f.querySelectorAll('[data-proof-state-badge]')].map((el) => ({ text: textOf(el), state: attrOf(el, 'data-proof-card-state') })),
    }
  })
  let matches = metas
  if (t.last === true || t.index === -1) {
    matches = metas.slice(-1)
  } else if (t.index !== undefined) {
    const want = Number(t.index) < 0 ? metas.length + Number(t.index) : Number(t.index)
    matches = metas.filter((m) => m.index === want)
  } else {
    matches = metas.filter((m) => (t.stage === undefined || m.stage === t.stage)
      && (t.status === undefined || m.status === t.status)
      && (t.kind === undefined || m.kind === t.kind)
      && (t.proofId === undefined || m.proofId === t.proofId))
    if (t.which === 'last') matches = matches.slice(-1)
    else matches = matches.slice(0, 1)
  }
  return { total: metas.length, matchCount: matches.length, match: matches[0] || null, metas }
}
/* Check a badge expectation list against the live DOM (0/1 badge per fence,
 * exact text where given; `state:null` = no badge). */
function pageBadgeCheck(expectations, locateFn) {
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const items = []
  let ok = true
  for (const e of Array.isArray(expectations) ? expectations : []) {
    const meta = locateFn(e)
    const found = meta.match
    const actual = found ? found.badges.map((b) => ({ text: b.text, state: b.state })) : []
    let itemOk = false
    if (found) {
      if (e.state === null) itemOk = actual.length === 0
      else itemOk = actual.length === 1 && actual[0].state === e.state && (e.text === undefined || actual[0].text === e.text)
    }
    if (!itemOk) ok = false
    items.push({
      expect: e,
      found: found ? { index: found.index, stage: found.stage, status: found.status, kind: found.kind, stageText: found.stageText } : null,
      actual,
      ok: itemOk,
    })
  }
  return { ok, items }
}
function pageAllBadges() {
  const textOf = (node) => (node === null || node === undefined ? '' : String(node.innerText || node.textContent || '').replace(/\s+$/, '').trim())
  const attrOf = (el, name) => (el === null || el === undefined ? '' : (el.getAttribute(name) || ''))
  const fences = [...document.querySelectorAll('.dslc-fence')]
  const items = fences.map((f, index) => {
    const stageText = textOf(f.querySelector('.dslc-proof-id'))
    const m = /阶段\s*(\d+)/.exec(stageText)
    const statusEl = f.querySelector('.dslc-chip[data-status]')
    return {
      index,
      stage: m !== null ? Number(m[1]) : null,
      stageText,
      status: attrOf(statusEl, 'data-status'),
      badges: [...f.querySelectorAll('[data-proof-state-badge]')].map((el) => ({ text: textOf(el), state: attrOf(el, 'data-proof-card-state') })),
    }
  })
  return { fenceCount: items.length, badgeCount: items.reduce((n, it) => n + it.badges.length, 0), items }
}

/* ------------------------------------------------------- action helpers */
/* Dismiss product dialogs (the versioned preview notice / onboarding) with a
 * real mouse click. The notice can mount a moment after Page.loadEventFired,
 * so poll until the matching button is gone AND #root is no longer inert. */
async function dismissDialogs(d, timeoutMs = 15000) {
  const labels = ['继续', 'Continue', '知道了', '开始使用', 'Get started']
  const started = Date.now()
  let clicks = 0
  let lastInfo = null
  while (Date.now() - started < timeoutMs) {
    const info = await d.evaluate(`(() => {
      const labels = ${JSON.stringify(labels)};
      const btns = [...document.querySelectorAll('button')].filter((btn) => labels.includes((btn.innerText || '').trim()));
      const root = document.getElementById('root');
      return { count: btns.length, labels: btns.map((b) => (b.innerText || '').trim()), disabled: btns.map((b) => b.disabled === true), inert: root ? root.inert === true : false };
    })()`)
    lastInfo = info
    if (info.count === 0 && info.inert === false) {
      if (clicks > 0 || Date.now() - started > 1200) return { clicks, waitedMs: Date.now() - started, info }
      await sleep(300)
      continue
    }
    if (info.count > 0) {
      const rect = await d.evaluate(`(() => {
        const labels = ${JSON.stringify(labels)};
        const b = [...document.querySelectorAll('button')].find((btn) => labels.includes((btn.innerText || '').trim()) && btn.disabled !== true);
        if (!b) return null;
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: (b.innerText || '').trim() };
      })()`)
      if (rect !== null) {
        await sleep(150)
        await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
        await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
        await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
        clicks += 1
      }
    }
    await sleep(500)
  }
  return { clicks, timedOut: true, waitedMs: Date.now() - started, info: lastInfo }
}

function fastThinkEnabled(dataDir) {
  try { return /:\s*true/.test(fs.readFileSync(path.join(dataDir, 'sessions.json'), 'utf8')) } catch { return false }
}

/* Enable the local fast path for this fresh session. The slash command can be
 * swallowed while the client is still booting or a product dialog is open, so:
 * dismiss dialogs, wait for the client to settle, send the command, and retry
 * (up to 3 attempts) with a second Enter when the text is still sitting in the
 * composer or the session flag never flipped. Every attempt is recorded. */
async function enableFastThink(d, dataDir) {
  const tries = []
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const dismissed = await dismissDialogs(d, 6000)
    await sleep(attempt === 1 ? 2200 : 1300)
    const leftover = await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); return el ? String(el.innerText || el.textContent || '').trim() : ''; })()`)
    if (leftover !== '') {
      await d.evaluate(`(() => {
        const el = document.querySelector('[contenteditable="true"][role="textbox"]');
        if (!el) return false;
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      })()`)
      await sleep(150)
      await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await sleep(250)
    }
    await sendText(d, '/sokonanoda-fast-think on')
    let enabled = false
    for (let i = 0; i < 45; i += 1) { if (fastThinkEnabled(dataDir)) { enabled = true; break } await sleep(200) }
    const record = { attempt, dismissedClicks: dismissed.clicks, leftoverBefore: leftover.slice(0, 80), enabledAfterFirstEnter: enabled, secondEnter: false }
    tries.push(record)
    if (enabled) return { enabled: true, tries }
    await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); if (el) { el.focus(); el.click(); } return true; })()`)
    await sleep(300)
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    for (let i = 0; i < 25; i += 1) { if (fastThinkEnabled(dataDir)) { enabled = true; break } await sleep(200) }
    record.secondEnter = enabled
    if (enabled) return { enabled: true, tries }
  }
  return { enabled: false, tries }
}

async function sendText(d, text) {
  const focused = await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); if (!el) return false; el.focus(); el.click(); return true })()`)
  if (focused !== true) throw new Error('composer not found')
  await sleep(300)
  const existing = await d.evaluate(`(() => { const el = document.querySelector('[contenteditable="true"][role="textbox"]'); return el ? String(el.innerText || el.textContent || '').trim() : ''; })()`)
  if (existing !== '') {
    await d.evaluate(`(() => {
      const el = document.querySelector('[contenteditable="true"][role="textbox"]');
      if (!el) return false;
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    })()`)
    await sleep(120)
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await sleep(250)
  }
  await d.send('Input.insertText', { text })
  await sleep(350)
  await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
}

/* Real CDP mouse click on a control inside one fence. The fence is located by
 * `target` (see pageLocateFence): an OLD card can stay clickable on screen. */
async function clickInFence(d, target, selector) {
  const pre = await d.evaluate(`(() => {
    const meta = (${pageLocateFence.toString()})(${JSON.stringify(target || { last: true })});
    if (!meta.match) return { error: 'fence not found', metas: meta.metas };
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[meta.match.index];
    const el = f.querySelector(${JSON.stringify(selector)});
    if (el === null) return { error: 'selector not found in fence', target: meta.match, buttons: [...f.querySelectorAll('button[data-action]')].map((b) => b.getAttribute('data-action')) };
    el.scrollIntoView({ block: 'center' });
    return {
      meta: meta.match, matchCount: meta.matchCount, total: meta.total,
      label: String(el.innerText || el.textContent || '').trim(),
      action: el.getAttribute('data-action') || '',
      restoreFuture: el.getAttribute('data-restore-future') || '',
      disabled: el.disabled === true,
    };
  })()`)
  if (pre === null || pre.error !== undefined) return { clicked: false, ...(pre || {}) }
  if (pre.disabled === true) return { clicked: false, error: 'target disabled', ...pre }
  await sleep(500)
  const rect = await d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[${Number(pre.meta.index)}] || null;
    if (f === null) return null;
    const el = f.querySelector(${JSON.stringify(selector)});
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    const stageText = (() => { const e = f.querySelector('.dslc-proof-id'); return e ? String(e.textContent || '').trim() : ''; })();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: Math.round(r.top), bottom: Math.round(r.bottom), viewportH: window.innerHeight, stageText };
  })()`)
  if (rect === null) return { clicked: false, error: 'target rect lost', ...pre }
  await sleep(200)
  await d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  await d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  return {
    clicked: true,
    target: pre.meta,
    wasLastFence: pre.meta.index === pre.total - 1,
    matchCount: pre.matchCount,
    fenceStage: pre.meta.stage,
    fenceStatus: pre.meta.status,
    fenceBadges: pre.meta.badges,
    label: pre.label,
    action: pre.action,
    restoreFuture: pre.restoreFuture,
    rect,
  }
}

/* Type into one fence's inline proof textarea with real `Input.insertText`
 * (a native-value fallback is recorded as `usedFallback=true` and is NOT the
 * preferred path). Does not submit. */
async function typeInFence(d, target, text) {
  const pre = await d.evaluate(`(() => {
    const meta = (${pageLocateFence.toString()})(${JSON.stringify(target || { last: true })});
    if (!meta.match) return { error: 'fence not found', metas: meta.metas };
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[meta.match.index];
    const ta = f.querySelector('textarea[data-action="proof-step-input"]');
    if (ta === null) return { error: 'no proof-step-input in fence', fence: meta.match };
    ta.scrollIntoView({ block: 'center' });
    ta.focus();
    ta.click();
    return { fence: meta.match, matchCount: meta.matchCount, total: meta.total, valueBefore: String(ta.value || '') };
  })()`)
  if (pre === null || pre.error !== undefined) return { ok: false, ...(pre || {}) }
  if (pre.valueBefore !== '') {
    await d.evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[${Number(pre.fence.index)}] || null;
      if (f === null) return false;
      const ta = f.querySelector('textarea[data-action="proof-step-input"]');
      if (ta === null) return false;
      ta.focus(); ta.select(); return true;
    })()`)
    await sleep(140)
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    await sleep(200)
  }
  await sleep(260)
  await d.send('Input.insertText', { text })
  await sleep(480)
  const readValue = () => d.evaluate(`(() => {
    const fences = [...document.querySelectorAll('.dslc-fence')];
    const f = fences[${Number(pre.fence.index)}] || null;
    if (f === null) return { error: 'fence lost' };
    const ta = f.querySelector('textarea[data-action="proof-step-input"]');
    const btns = [...f.querySelectorAll('button[data-action]')].map((b) => ({ action: b.getAttribute('data-action') || '', disabled: b.disabled === true, label: String(b.innerText || b.textContent || '').trim() }));
    return { valueAfter: ta === null ? null : String(ta.value || ''), buttons: btns };
  })()`)
  let mid = await readValue()
  let usedFallback = false
  if (mid === null || mid.error !== undefined || mid.valueAfter !== text) {
    usedFallback = true
    await d.evaluate(`(() => {
      const fences = [...document.querySelectorAll('.dslc-fence')];
      const f = fences[${Number(pre.fence.index)}] || null;
      if (f === null) return false;
      const ta = f.querySelector('textarea[data-action="proof-step-input"]');
      if (ta === null) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(text)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    await sleep(380)
    mid = await readValue()
  }
  return {
    ok: mid !== null && mid.error === undefined && mid.valueAfter === text,
    fence: pre.fence,
    matchCount: pre.matchCount,
    valueBefore: pre.valueBefore,
    valueAfter: mid !== null && mid.error === undefined ? mid.valueAfter : null,
    buttonsBeforeClick: mid !== null && mid.error === undefined ? mid.buttons : [],
    usedFallback,
  }
}

/* Type into one fence's inline textarea, then real-click the chosen button in
 * the SAME fence (【提交】 / 【反馈】). */
async function typeInFenceAndClick(d, target, text, selector) {
  const typed = await typeInFence(d, target, text)
  if (typed.ok !== true) return { ok: false, error: 'typing failed', typed }
  await sleep(260)
  const click = await clickInFence(d, target, selector)
  return { ok: click !== null && click.clicked === true, typed, click }
}

async function waitNewReply(d, beforeCount, timeoutMs = 180000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    let ready = false
    try { ready = await d.evaluate(`(${newReplyReady.toString()})(${beforeCount})`) } catch { ready = false }
    if (ready === true) { await sleep(1500); return Date.now() - started }
    await sleep(300)
  }
  return -1
}

/* ---------------------------------------------------------- state reads */
function readDecisions(dataDir) {
  const file = path.join(dataDir, 'history', 'decisions.jsonl')
  const lines = readTailText(file, 400000).split('\n').filter((line) => line.trim() !== '')
  const entries = []
  for (const line of lines) {
    try { entries.push(JSON.parse(line)) } catch { /* partial line */ }
  }
  return entries
}
function stateSummary(raw) {
  const state = raw !== null && typeof raw === 'object' ? raw : {}
  const body = Array.isArray(state.proof_body) ? state.proof_body : []
  const done = state.proof_done !== null && typeof state.proof_done === 'object' ? state.proof_done : {}
  const history = Array.isArray(state.history) ? state.history : []
  const derived = state.derived_proofs !== null && typeof state.derived_proofs === 'object' ? state.derived_proofs : {}
  return {
    issued_qid: state.issued_qid ?? null,
    issued_at: state.issued_at ?? null,
    issued_code: state.issued_code ?? null,
    issued_proof: state.issued_proof ?? null,
    proof_body: body,
    proof_body_len: body.length,
    proof_done: done,
    proof_done_count: Object.keys(done).filter((id) => done[id] === true).length,
    proof_stage: state.proof_stage ?? {},
    proof_skipped: Array.isArray(state.proof_skipped) ? state.proof_skipped : [],
    skipped: Array.isArray(state.skipped) ? state.skipped : [],
    history,
    history_len: history.length,
    history_qids: history.map((entry) => entry && entry.qid),
    derived_proofs: Object.keys(derived),
    derived_proofs_count: Object.keys(derived).length,
    last_proof_close: state.last_proof_close ?? null,
    proof_last_reject: state.proof_last_reject ?? null,
    proof_pending_suggestion: state.proof_pending_suggestion ?? null,
    proof_future: state.proof_future ?? null,
    last_decision: state.last_decision ?? null,
    last_card: state.last_card ?? null,
    flow: state.flow ?? null,
    order_mode: state.order_mode ?? null,
    calibration: state.calibration ?? null,
    taught_count: state.taught !== null && typeof state.taught === 'object' ? Object.keys(state.taught).length : 0,
  }
}
function changedKeys(before, after) {
  const a = before !== null && typeof before === 'object' ? before : {}
  const b = after !== null && typeof after === 'object' ? after : {}
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  const changed = []
  for (const key of keys) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) changed.push(key)
  }
  return changed.sort()
}
function fastSummary(fastEvents) {
  return fastEvents.map((entry) => ({
    time: entry.time,
    rule: entry.rule,
    text: entry.text,
    ms: entry.ms,
    intent: entry.intent,
    chars: entry.chars,
    /* #364 audit fields on the fast row itself (action-time values). */
    cardStage: entry.cardStage,
    stateToken: entry.stateToken,
    currentStage: entry.currentStage,
    cardState: entry.cardState,
    rewoundFrom: entry.rewoundFrom,
    proof: entry.proof,
  }))
}

/* --------------------------------------------------------- scenario runner */
async function runStep(d, info, sc, step, ctx, side) {
  const { data, mock, logPath } = info
  const beforeAssist = await d.evaluate(`(${countAssistants.toString()})()`)
  const usersBefore = await d.evaluate(`(${countUsers.toString()})()`)
  const beforeFences = await d.evaluate('document.querySelectorAll(".dslc-fence").length')
  const decisionsBase = readDecisions(data).length
  const requestsBase = mock.requests.length
  const stateBeforeRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  const stateBefore = stateSummary(stateBeforeRaw)
  const logOffset = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0
  const turn = {
    name: step.name,
    kind: step.kind,
    userIndex: step.userIndex !== undefined ? step.userIndex : usersBefore,
    usersBefore,
    beforeFences,
    beforeAssistants: beforeAssist,
  }
  const startedAt = Date.now()
  let waitMs = -1
  if (step.kind === 'send') {
    turn.text = step.text
    turn.via = 'composer-Input.insertText+Enter'
    await sendText(d, step.text)
    waitMs = await waitNewReply(d, beforeAssist, 180000)
    if (waitMs < 0) turn.error = 'no new assistant reply within 180s'
  } else if (step.kind === 'card-click') {
    turn.via = 'CDP-mouse-click'
    turn.selector = step.selector
    turn.target = step.target
    const click = await clickInFence(d, step.target, step.selector)
    turn.click = click
    turn.card = { ok: click !== null && click.clicked === true, click }
    if (click === null || click.clicked !== true) turn.error = click && click.error ? click.error : 'click failed'
    if (turn.error === undefined) {
      waitMs = await waitNewReply(d, beforeAssist, 180000)
      if (waitMs < 0) turn.error = 'no new assistant reply within 180s'
    }
  } else if (step.kind === 'card-submit') {
    turn.via = 'card-inline-textarea + CDP-click(' + (step.selector || 'proof-submit') + ')'
    turn.target = step.target
    turn.text = step.text
    const res = await typeInFenceAndClick(d, step.target, step.text, step.selector || 'button[data-action="proof-submit"]')
    turn.card = res
    if (res.ok !== true) turn.error = 'card inline submit did not complete'
    if (turn.error === undefined) {
      waitMs = await waitNewReply(d, beforeAssist, 180000)
      if (waitMs < 0) turn.error = 'no new assistant reply within 180s'
    }
  } else if (step.kind === 'card-feedback') {
    turn.via = 'card-inline-textarea(draft) + CDP-click(proof-feedback)'
    turn.target = step.target
    turn.draft = step.draft
    const res = await typeInFenceAndClick(d, step.target, step.draft, 'button[data-action="proof-feedback"]')
    turn.card = res
    if (res.ok !== true) turn.error = 'card feedback click did not complete'
    if (turn.error === undefined) {
      waitMs = await waitNewReply(d, beforeAssist, 180000)
      if (waitMs < 0) turn.error = 'no new assistant reply within 180s'
    }
  } else if (step.kind === 'wait-badge') {
    const exp = typeof step.expect === 'function' ? step.expect(side) : step.expect
    const started = Date.now()
    let badge = null
    if (exp === 'none') {
      /* No badge poller on Before; wait past two 2.5s poll windows so an
       * accidental badge would have appeared, then sample twice. */
      await sleep(3000)
      const s1 = await d.evaluate(`(${pageAllBadges.toString()})()`)
      await sleep(900)
      const s2 = await d.evaluate(`(${pageAllBadges.toString()})()`)
      badge = { expect: 'none', ok: s1.badgeCount === 0 && s2.badgeCount === 0, waitedMs: Date.now() - started, samples: [s1, s2] }
    } else {
      let last = null
      for (let i = 0; i < 70; i += 1) {
        last = await d.evaluate(`(() => { const locate = ${pageLocateFence.toString()}; const check = ${pageBadgeCheck.toString()}; return check(${JSON.stringify(exp)}, locate); })()`)
        if (last !== null && last.ok === true) break
        await sleep(400)
      }
      await sleep(450)
      const all = await d.evaluate(`(${pageAllBadges.toString()})()`)
      badge = { expect: exp, ok: last !== null && last.ok === true, waitedMs: Date.now() - started, items: last ? last.items : [], allBadges: all }
    }
    turn.badge = badge
    waitMs = badge.waitedMs
    if (badge.ok !== true) turn.error = 'badge expectation not met'
  } else {
    turn.error = 'unknown step kind'
  }
  turn.waitMs = waitMs
  turn.turnMs = Date.now() - startedAt
  const dom = await d.evaluate(`(${readDom.toString()})()`)
  const stateAfterRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  const stateAfter = stateSummary(stateAfterRaw)
  const decisionsAll = readDecisions(data)
  const newDecisions = decisionsAll.slice(decisionsBase)
  const newMockRequests = mock.requests.slice(requestsBase)
  const newFastEvents = newDecisions.filter((entry) => entry.event === 'fast')
  const lastFence = dom.lastFence
  const lastUser = dom.users.length > 0 ? dom.users[dom.users.length - 1] : null
  const lastAssistant = dom.lastAssistant
  const newServerLog = serverLogSlice(logLinesSince(logPath, logOffset))
  turn.dom = dom
  turn.lastFence = lastFence
  turn.proofId = lastFence !== null && lastFence.kind !== 'question' ? lastFence.proofId : ''
  turn.leadText = lastAssistant !== null ? lastAssistant.bareText : ''
  turn.assistantFull = lastAssistant !== null ? lastAssistant.full : ''
  turn.lastUser = lastUser
  turn.stateBefore = stateBefore
  turn.state = stateAfter
  turn.stateUnchanged = JSON.stringify(stateAfterRaw) === JSON.stringify(stateBeforeRaw)
  turn.stateChangedKeys = changedKeys(stateBeforeRaw, stateAfterRaw)
  turn.fastEvents = fastSummary(newFastEvents)
  turn.newDecisions = newDecisions
  turn.newMockRequests = newMockRequests
  turn.mockCounts = mockCountsOf(newMockRequests)
  turn.newServerLog = newServerLog
  turn.newCard = dom.fenceCount > beforeFences && lastAssistant !== null && lastAssistant.hasFence === true
  turn.shots = []
  for (const sh of step.shots || []) {
    const name = `${side}-${sh.name}`
    let shotInfo = null
    if (sh.kind === 'viewport') shotInfo = await d.shotViewport(name, sh.target || { last: true })
    else if (sh.kind === 'span') shotInfo = await d.shotSpan(name, sh.from || {})
    else if (sh.kind === 'user') shotInfo = await d.shotUser(name, sh.userIndex === undefined ? -1 : sh.userIndex)
    if (shotInfo !== null) { shotInfo.name = name; turn.shots.push(shotInfo) }
  }
  if (turn.proofId !== '') ctx.proofId = turn.proofId
  return turn
}

async function captureScenario(d, sc, info) {
  const { data, mock } = info
  const stateBeforeRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  const result = {
    key: sc.key,
    side: sc.side,
    description: SCENARIO_DESCRIPTIONS[sc.key],
    revision: sc.revision,
    kernel: sc.kernel,
    kernelVersion: sc.kernelVersion,
    kernelSha: sc.kernelSha,
    worktree: sc.worktree,
    seedRaw: stateBeforeRaw,
    seedSummary: stateSummary(stateBeforeRaw),
    stepOrder: [],
    turns: {},
    screenshots: [],
  }
  await d.navigate(info.url)
  await sleep(600)
  const dismissed = await dismissDialogs(d)
  result.dismissed = dismissed
  if (dismissed.timedOut === true) throw new Error(`${sc.id}: product dialog did not dismiss: ` + JSON.stringify(dismissed))
  const composerReady = await d.waitFor(`(() => { const root = document.getElementById('root'); const el = document.querySelector('[contenteditable="true"][role="textbox"]'); return el !== null && (root === null || root.inert !== true); })()`, 30000)
  if (composerReady < 0) throw new Error(`${sc.id}: composer never became ready; page=` + (await d.evaluate('document.body.innerText')).slice(-500))
  await sleep(500)

  const enable = await enableFastThink(d, data)
  result.enabledFastThink = enable.enabled
  result.fastThinkTries = enable.tries
  if (!enable.enabled) throw new Error(`${sc.id}: fast-think session never enabled; tries=` + JSON.stringify(enable.tries) + '; page=' + (await d.evaluate('document.body.innerText')).slice(-500))
  await sleep(1200)

  const ctx = { proofId: '', side: sc.side, key: sc.key }
  for (const step of sc.steps) {
    if (step.only !== undefined && step.only !== sc.side) continue
    const turn = await runStep(d, info, sc, step, ctx, sc.side)
    result.stepOrder.push(step.name)
    result.turns[step.name] = turn
    for (const shot of turn.shots || []) {
      const file = path.join(DIR, shot.name)
      const exists = fs.existsSync(file)
      const bytes = exists ? fs.statSync(file).size : 0
      result.screenshots.push({ step: step.name, shot: shot.name, exists, bytes, info: shot })
    }
    if (turn.error !== undefined) {
      console.log(`  ! step ${step.name}: ${turn.error}`)
    } else {
      console.log(`  · ${step.name} ${turn.turnMs}ms card=${turn.lastFence ? turn.lastFence.kind + ':' + (turn.lastFence.stage ?? '-') : '(none)'} fast=${turn.fastEvents.map((e) => e.rule).join(',') || '-'} mock=${JSON.stringify(turn.mockCounts)} state(stage=${turn.state.proof_body_len},future=${turn.state.proof_future ? turn.state.proof_future.stage : '-'},qid=${turn.state.issued_qid || '-'},proof=${turn.state.issued_proof || '-'},body=${turn.state.proof_body_len},lastCard=${turn.state.last_card || '-'})${turn.badge ? ' badge=' + (turn.badge.ok ? 'ok' : 'FAIL') : ''}`)
    }
  }
  result.proofId = ctx.proofId || ''
  result.finalStateRaw = readJson(path.join(data, 'quiz', 'default.json'), null)
  result.finalState = stateSummary(result.finalStateRaw)
  const decisionsAll = readDecisions(data)
  result.decisionsAll = decisionsAll
  result.fastEventsAll = fastSummary(decisionsAll.filter((entry) => entry.event === 'fast'))
  result.mockRequests = mock.requests.slice()
  result.mockCounts = mockCountsOf(result.mockRequests)
  result.serverLog = serverLogOf(sc.logPath)
  result.scenarioMs = Date.now() - (info.startedAt || Date.now())
  return result
}

function turnMsLabel(turn) {
  return `${turn.turnMs}ms`
}

/* ------------------------------------------------------------- assertions */
const STAGE6_TOKEN = proofStateToken(P, 6, [...STEPS4, STEP5, STEP6])
const STAGE5A_BODY = [...STEPS4, STEP5]
const STAGE5B_BODY = [...STEPS4, STEP_B]
const STAGE5C_BODY = [...STEPS4, STEP_C]

function turnOf(r, name) { return r && r.turns ? r.turns[name] : null }
function lastTurnOf(r) {
  if (!r || !Array.isArray(r.stepOrder) || r.stepOrder.length === 0) return null
  return r.turns[r.stepOrder[r.stepOrder.length - 1]]
}
function L(t) { return t && t.lastFence ? t.lastFence : null }
function fastOf(t) { return t && Array.isArray(t.fastEvents) ? t.fastEvents : [] }
function fastRuleOf(t) { const f = fastOf(t); return f.length === 1 ? String(f[0].rule || '') : '' }
function fastProofOf(t) { const f = fastOf(t); return f.length === 1 && f[0].proof !== null && typeof f[0].proof === 'object' ? f[0].proof : null }
function auditOf(t) { return fastProofOf(t) || {} }
function topAudit(t) { const f = fastOf(t); return f.length === 1 ? f[0] : {} }
function leadOf(t) { return norm(t && t.leadText) }
function fullOf(t) { return norm(t && t.assistantFull) }
function noteOf(t) { const f = L(t); return norm(f !== null ? f.noteText : '') }
function rawOf(t) { const u = t && t.lastUser ? t.lastUser : null; return u === null ? '' : norm(u.raw) }
function hayOf(t) { const u = t && t.lastUser ? t.lastUser : null; return u === null ? '' : norm([u.text, u.raw, ...(u.quotes || [])].join(' ')) }
function fencesOf(t) { return t && t.dom && Array.isArray(t.dom.fences) ? t.dom.fences : [] }
function fenceAt(dom, target) {
  const fences = dom && Array.isArray(dom.fences) ? dom.fences : []
  let matches = fences
  if (target.last === true || target.index === -1) {
    matches = fences.slice(-1)
  } else if (target.index !== undefined) {
    const want = Number(target.index) < 0 ? fences.length + Number(target.index) : Number(target.index)
    matches = fences.filter((f) => f.index === want)
  } else {
    matches = fences.filter((f) => (target.stage === undefined || f.stage === target.stage)
      && (target.status === undefined || f.statusData === target.status)
      && (target.kind === undefined || f.kind === target.kind))
    if (target.which === 'last') matches = matches.slice(-1)
    else matches = matches.slice(0, 1)
  }
  return matches[0] || null
}
function tacticNorms(f) { return (f && Array.isArray(f.tacticRowTexts) ? f.tacticRowTexts : []).map(norm) }
function sameSteps(f, steps) {
  return f !== null && f !== undefined && Array.isArray(f.tacticRowTexts)
    && f.tacticRowTexts.length === steps.length
    && tacticNorms(f).join('\u0001') === steps.map(norm).join('\u0001')
}
function badgeAt(dom, target) {
  const f = fenceAt(dom, target)
  if (f === null) return null
  return { index: f.index, stage: f.stage, status: f.status, badges: f.badges || [], hit: (f.badges || []).map((b) => `${b.state}:${b.text}`).join(' | ') }
}
function oneBadge(dom, target, state, text) {
  const b = badgeAt(dom, target)
  return b !== null && b.badges.length === 1 && b.badges[0].state === state && b.badges[0].text === text
}
function noBadge(dom, target) {
  const b = badgeAt(dom, target)
  return b !== null && b.badges.length === 0
}
function restoreButtonsOf(dom) {
  const fences = dom && Array.isArray(dom.fences) ? dom.fences : []
  const out = []
  for (const f of fences) {
    for (const b of f.buttons || []) {
      if (b.action === 'proof-restore-future') out.push({ fence: f.index, stage: f.stage, label: b.label, restoreFuture: b.restoreFuture, order: (f.buttons || []).map((x) => x.action) })
    }
  }
  return out
}
function auditExpected(meta, expected) {
  const detail = {}
  let ok = true
  for (const key of Object.keys(expected)) {
    const want = expected[key]
    const got = meta[key]
    const good = want === null ? (got === undefined || got === null || got === '') : got === want
    if (!good) ok = false
    detail[key] = { want: want === null ? '(absent)' : want, got: got === undefined ? '(absent)' : got }
  }
  return { ok, detail }
}
function auditAbsent(meta) {
  return ['cardState', 'cardStage', 'currentStage', 'stateToken', 'rewoundFrom'].filter((k) => meta[k] !== undefined)
}
function seedOk(r, expectKey) {
  const s = r && r.seedSummary ? r.seedSummary : null
  return s !== null && s.issued_proof === P && s.proof_body_len === 4 && JSON.stringify(s.proof_body) === JSON.stringify(STEPS4)
    && s.proof_done_count === 0 && s.history_len === 0 && s.issued_qid === null && s.issued_at === null
    && s.proof_skipped.length === 0 && s.skipped.length === 0 && s.last_card === 'proof' && s.proof_future === null
}
function shotsOk(r, names) {
  const shots = r && Array.isArray(r.screenshots) ? r.screenshots : []
  return shots.length === names.length && shots.map((s) => s.shot).join(',') === names.join(',')
    && shots.every((s) => s.exists === true && s.bytes > 5000 && s.info !== null && s.info.fits === true && s.info.error === undefined)
}
function shotsDetail(r) {
  return (r && Array.isArray(r.screenshots) ? r.screenshots : []).map((s) => ({
    shot: s.shot, bytes: s.bytes, mode: s.info && s.info.mode, fits: s.info && s.info.fits,
    tall: s.info && s.info.tall, rect: s.info && s.info.rect, error: s.info && s.info.error,
    firstTop: s.info && s.info.second && s.info.second.firstTop,
    lastBottom: s.info && s.info.second && s.info.second.lastBottom,
  }))
}
function sideModelZero(r) {
  return r !== null && r !== undefined && r.mockCounts.translator === 0 && r.mockCounts.model === 0
}
function noCardLogOk(t) {
  const cards = t && t.newServerLog ? t.newServerLog.cardLines : []
  return cards.length === 1 && !/card=1/.test(cards[0])
}
function cardLogOk(t, kind) {
  const cards = t && t.newServerLog ? t.newServerLog.cardLines : []
  return cards.length === 1 && /card=1/.test(cards[0]) && cards[0].includes(`kind=${kind}`)
}
function proofCardStateLines(t) {
  return t && t.newServerLog && Array.isArray(t.newServerLog.proofCardStateLines) ? t.newServerLog.proofCardStateLines : []
}
function logLineHasState(line, parts) {
  return parts.every((part) => line.includes(part))
}
/* #364 audit log check: `stateToken=` (final proof-flow log format, CONTRACT §3),
 * everything else exact (`rewoundFrom=-` / `stateToken=-` when absent). */
function logHasState(line, expect) {
  const parts = []
  if (expect.state !== undefined) parts.push('cardState=' + expect.state)
  if (expect.stage !== undefined) parts.push('cardStage=' + expect.stage)
  if (expect.current !== undefined) parts.push('currentStage=' + expect.current)
  if (expect.rewoundFrom !== undefined) parts.push('rewoundFrom=' + expect.rewoundFrom)
  if (!parts.every((part) => line.includes(part))) return false
  if (expect.token !== undefined) {
    return line.includes('stateToken=' + expect.token)
  }
  return true
}
function deliverable(t) {
  return t !== null && t !== undefined && t.error === undefined
}
function stage4Open(r) { return fenceAt(r.turns.resume ? r.turns.resume.dom : null, S_OPEN) }

/* shared walk assertions (seed → 回到证明 → stage 5/6/7) */
function walkChecks(prefix, r, ok, side) {
  const resume = turnOf(r, 'resume')
  const s5 = turnOf(r, 'step5')
  const s6 = turnOf(r, 'step6')
  const s7 = turnOf(r, 'step7')
  const fResume = resume !== undefined ? L(resume) : null
  ok(`${prefix}: seed = live proof P at stage 4 (4 accepted steps; proof_done={}, history=[], issued_qid=null, issued_at=null, no future)`, seedOk(r), r && r.seedSummary)
  ok(`${prefix}: plain 回到证明 → goal card stage 4 (` + '`' + P + ' · 阶段 4`' + `), 4 tactics, 2 goals (stage-4 goals), note 已回到证明（第 4 步，2 个目标待证）`, deliverable(resume) && rawOf(resume) === '回到证明' && turnRule(resume, 'proof-resume') && fResume !== null && fResume.kind === 'goal' && fResume.statusData === 'open' && fResume.stage === 4 && fResume.stageText === `${P} · 阶段 4` && sameSteps(fResume, STEPS4) && fResume.tacticRows === 4 && fResume.goalCount === 2 && noteOf(resume).startsWith('已回到证明（第 4 步，2 个目标待证）') && fResume.goals[0].text.includes('(a : α) → r (f a) (h a)') && fResume.goals[1].text.includes('(c : α → β) → UpperBound (α → β) (PointwiseLe α β r) F c → PointwiseLe α β r h c') && resume.state.proof_body_len === 4 && JSON.stringify(resume.state.proof_body) === JSON.stringify(STEPS4) && resume.state.issued_proof === P, { raw: resume && rawOf(resume), rule: resume && fastRuleOf(resume), stage: fResume && fResume.stage, rows: fResume && fResume.tacticRows, note: resume && noteOf(resume), state: resume && resume.state })
  ok(`${prefix}: current-card submit ` + '`intro a`' + ` sends ` + '`> P · 提交这一步' + (side === 'after' ? ' @s=4#3b438605' : '') + '\\nintro a`' + ` → stage 5 open goal card, 5 tactics, proof_body = 4 steps + intro a`, deliverable(s5) && rawOf(s5) === `${P} · 提交这一步${side === 'after' ? ' @' + STAGE4_TOKEN : ''} intro a` && turnRule(s5, 'proof-step') && auditOf(s5).outcome === 'accepted' && auditOf(s5).stage === 5 && L(s5) !== null && L(s5).kind === 'goal' && L(s5).statusData === 'open' && L(s5).stage === 5 && sameSteps(L(s5), STAGE5A_BODY) && s5.state.proof_body_len === 5 && JSON.stringify(s5.state.proof_body) === JSON.stringify(STAGE5A_BODY), { raw: s5 && rawOf(s5), rule: s5 && fastRuleOf(s5), proof: s5 && auditOf(s5), stage: s5 && L(s5) && L(s5).stage, rows: s5 && L(s5) && L(s5).tacticRows, state: s5 && s5.state.proof_body })
  ok(`${prefix}: current-card submit ` + '`have hsup : … := hh a`' + ` → stage 6 open goal card, 6 tactics, proof_body = 5 steps + have hsup`, deliverable(s6) && rawOf(s6) === `${P} · 提交这一步${side === 'after' ? ' @' + STAGE5A_TOKEN : ''} ${norm(STEP6)}` && turnRule(s6, 'proof-step') && auditOf(s6).outcome === 'accepted' && auditOf(s6).stage === 6 && L(s6) !== null && L(s6).kind === 'goal' && L(s6).stage === 6 && sameSteps(L(s6), [...STEPS4, STEP5, STEP6]) && s6.state.proof_body_len === 6 && JSON.stringify(s6.state.proof_body) === JSON.stringify([...STEPS4, STEP5, STEP6]), { raw: s6 && rawOf(s6), rule: s6 && fastRuleOf(s6), proof: s6 && auditOf(s6), stage: s6 && L(s6) && L(s6).stage, rows: s6 && L(s6) && L(s6).tacticRows, state: s6 && s6.state.proof_body })
  ok(`${prefix}: current-card multi-line ` + '`apply And.left hsup (f a) … rfl`' + ` → stage 7 open goal card, 7 tactics, proof_body = STEPS7`, deliverable(s7) && rawOf(s7) === `${P} · 提交这一步${side === 'after' ? ' @' + STAGE6_TOKEN : ''} ${norm(STEP7)}` && turnRule(s7, 'proof-step') && auditOf(s7).outcome === 'accepted' && auditOf(s7).stage === 7 && L(s7) !== null && L(s7).kind === 'goal' && L(s7).stage === 7 && sameSteps(L(s7), STEPS7) && s7.state.proof_body_len === 7 && JSON.stringify(s7.state.proof_body) === JSON.stringify(STEPS7), { raw: s7 && rawOf(s7), rule: s7 && fastRuleOf(s7), proof: s7 && auditOf(s7), stage: s7 && L(s7) && L(s7).stage, rows: s7 && L(s7) && L(s7).tacticRows, state: s7 && s7.state.proof_body })
}
function turnRule(t, expected) {
  return t !== undefined && t !== null && fastOf(t).length === 1 && fastRuleOf(t) === expected
}

function runBeforeChecks(R) {
  const ok = (label, condition, detail) => check(`before-${label}`, condition, detail)

  /* ------------------------------------------------------------- a-old-submit */
  {
    const r = R['a-old-submit']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('a-old-submit: capture completed', false, { error: r && r.error }); }
    else {
      walkChecks('a-old-submit', r, ok, 'before')
      const t = turnOf(r, 'old-submit'); const f = t !== undefined ? L(t) : null
      ok('a-old-submit: OLD stage-4 card 【提交】 sends plain `> P · 提交这一步\\nintro a` (no @s token)', deliverable(t) && rawOf(t) === `${P} · 提交这一步 intro a` && !hayOf(t).includes('@s=') && turnRule(t, 'proof-step'), { raw: t && rawOf(t), hay: t && hayOf(t), fast: t && fastOf(t) })
      ok('a-old-submit: Before applies on the latest stage 7 (wrong base) → stage 8 open goal card, 8 tactics, body = STEPS7 + intro a', deliverable(t) && auditOf(t).outcome === 'accepted' && auditOf(t).stage === 8 && f !== null && f.kind === 'goal' && f.statusData === 'open' && f.stage === 8 && sameSteps(f, STAGE8_BODY) && t.state.proof_body_len === 8 && JSON.stringify(t.state.proof_body) === JSON.stringify(STAGE8_BODY), { proof: t && auditOf(t), stage: f && f.stage, rows: f && f.tacticRows, body: t && t.state.proof_body, note: t && noteOf(t) })
      ok('a-old-submit: Before has no old-card concept — no proof_future, no old-card note, no state audit fields', deliverable(t) && t.state.proof_future === null && t.state.proof_last_reject === null && !noteOf(t).includes('旧卡') && !noteOf(t).includes('已保留') && auditAbsent(auditOf(t)).length === 0, { future: t && t.state.proof_future, note: t && noteOf(t), audit: t && auditOf(t), auditExtra: t && auditAbsent(auditOf(t)) })
      ok('a-old-submit: Before shows no badges and no restore button on any card (old stage-4 card stays plain)', deliverable(t) && t.dom.badgeCount === 0 && restoreButtonsOf(t.dom).length === 0, { badgeCount: t && t.dom.badgeCount, badges: t && t.dom.allBadges, restore: t && restoreButtonsOf(t.dom) })
      ok('a-old-submit: Before badge-before/badge-after probes see no badges (would-be old stage-4 card never marked)', turnOf(r, 'badge-before') && turnOf(r, 'badge-before').badge.ok === true && turnOf(r, 'badge-after') && turnOf(r, 'badge-after').badge.ok === true, { before: turnOf(r, 'badge-before') && turnOf(r, 'badge-before').badge, after: turnOf(r, 'badge-after') && turnOf(r, 'badge-after').badge })
      ok('a-old-submit: Before has no proof-card-state server log and no state audit in decisions', deliverable(t) && proofCardStateLines(t).length === 0 && r.fastEventsAll.every((e) => !e.proof || (e.proof.cardState === undefined && e.proof.cardStage === undefined && e.proof.currentStage === undefined && e.proof.stateToken === undefined && e.proof.rewoundFrom === undefined)), { log: t && proofCardStateLines(t), fastAll: r.fastEventsAll })
      ok('a-old-submit: Before screenshots captured (a-1-old-card.png, a-2-old-submit.png, a-3-new-card.png, a-4-old-card-after.png)', shotsOk(r, ['before-a-1-old-card.png', 'before-a-2-old-submit.png', 'before-a-3-new-card.png', 'before-a-4-old-card-after.png']), shotsDetail(r))
    }
  }

  /* ----------------------------------------------------------- b-old-readonly */
  {
    const r = R['b-old-readonly']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('b-old-readonly: capture completed', false, { error: r && r.error }); }
    else {
      walkChecks('b-old-readonly', r, ok, 'before')
      const hint = turnOf(r, 'old-hint'); const fh = hint !== undefined ? L(hint) : null
      ok('b-old-readonly: OLD stage-4 card 【提示】 sends plain `> P · 提示` (no @s token); Before answers at the latest stage 7', deliverable(hint) && rawOf(hint) === `${P} · 提示` && !hayOf(hint).includes('@s=') && turnRule(hint, 'proof-hint') && auditOf(hint).outcome === 'note' && auditOf(hint).stage === 7 && auditOf(hint).source === 'hint', { raw: hint && rawOf(hint), fast: hint && fastOf(hint), proof: hint && auditOf(hint) })
      ok('b-old-readonly: Before hint card = stage 7 note card (7 tactics = STEPS7, course hints, no old-card note suffix, no badge)', deliverable(hint) && fh !== null && fh.kind === 'goal' && fh.statusData === 'note' && fh.stage === 7 && sameSteps(fh, STEPS7) && fh.tacticRows === 7 && noteOf(hint).includes('课程提示（不含答案）') && !noteOf(hint).includes('按第 4 步旧卡') && !noteOf(hint).includes('只读动作不改动进度') && hint.dom.badgeCount === 0 && fh.hintCount > 0, { stage: fh && fh.stage, rows: fh && fh.tacticRows, note: hint && noteOf(hint), hints: fh && fh.hintCount, badges: hint && hint.dom.allBadges })
      ok('b-old-readonly: Before hint leaves the proof body at STEPS7 (no pending write, body/reject unchanged)', deliverable(hint) && hint.state.proof_body_len === 7 && JSON.stringify(hint.state.proof_body) === JSON.stringify(STEPS7) && hint.state.proof_last_reject === null && hint.state.proof_pending_suggestion === null && hint.state.proof_future === null && hint.state.issued_proof === P, { body: hint && hint.state.proof_body, reject: hint && hint.state.proof_last_reject, pending: hint && hint.state.proof_pending_suggestion, changedKeys: hint && hint.stateChangedKeys })
      const fb = turnOf(r, 'old-feedback'); const fbFence = fb !== undefined ? fenceAt(fb.dom, S_OPEN) : null
      const expectedFbBefore = `反馈证明卡 bug（${P}，阶段 4）：[最近输入：${snippetOf(LONG_DRAFT, 60)}；最后一步：intro f hf unfold PointwiseLe；结果：open；diag：0]`
      ok('b-old-readonly: OLD stage-4 【反馈】 (after typing a 218-char draft) sends `反馈证明卡 bug（P，阶段 4）：[最近输入：<60-char cut>；最后一步：intro f hf unfold PointwiseLe；结果：open；diag：0]` — no @s token, 60-char snippet drops TAIL-364-MARK', deliverable(fb) && rawOf(fb) === norm(expectedFbBefore) && !hayOf(fb).includes('@s=') && !hayOf(fb).includes('TAIL-364-MARK') && fb.card && fb.card.typed && fb.card.typed.usedFallback === false && fb.card.typed.valueAfter === LONG_DRAFT && fb.card.click && fb.card.click.clicked === true, { raw: fb && rawOf(fb), expected: norm(expectedFbBefore), hayHasMarker: fb && hayOf(fb).includes('TAIL-364-MARK'), typed: fb && fb.card && fb.card.typed, click: fb && fb.card && fb.card.click })
      ok('b-old-readonly: feedback goes to the slow main model (model>=1, translator 0, no fast event, no new card); model request carries the same 60-char summary; state untouched; old-card draft kept', deliverable(fb) && fastOf(fb).length === 0 && fb.mockCounts.model >= 1 && fb.mockCounts.translator === 0 && fb.newCard === false && leadOf(fb).includes(norm(MOCK_MODEL_REPLY)) && fb.newMockRequests.some((q) => q.kind === 'model' && q.lastUserText.includes(`反馈证明卡 bug（${P}，阶段 4）：`) && q.lastUserText.includes(snippetOf(LONG_DRAFT, 60)) && !q.lastUserText.includes('TAIL-364-MARK')) && fb.stateUnchanged === true && fbFence !== null && fbFence.inputValue === LONG_DRAFT && proofCardStateLines(fb).length === 0, { fast: fb && fastOf(fb), mock: fb && fb.mockCounts, mockReq: fb && fb.newMockRequests.map((q) => ({ kind: q.kind, lastUserText: q.lastUserText.slice(0, 320) })), lead: fb && leadOf(fb).slice(0, 80), unchanged: fb && fb.stateUnchanged, draft: fbFence && fbFence.inputValue, changedKeys: fb && fb.stateChangedKeys })
      const un = turnOf(r, 'undo-token')
      ok('b-old-readonly: hand-sent `> P · 撤销一步 @s=4#3b438605` is NOT parsed by Before — falls to the slow mock model (fast=0, model>=1), state stays at stage 7', deliverable(un) && rawOf(un) === `${P} · 撤销一步 @${STAGE4_TOKEN}` && fastOf(un).length === 0 && un.mockCounts.model >= 1 && un.mockCounts.translator === 0 && leadOf(un).includes(norm(MOCK_MODEL_REPLY)) && un.stateUnchanged === true && un.state.proof_body_len === 7 && JSON.stringify(un.state.proof_body) === JSON.stringify(STEPS7) && un.state.proof_future === null, { raw: un && rawOf(un), fast: un && fastOf(un), mock: un && un.mockCounts, lead: un && leadOf(un).slice(0, 80), unchanged: un && un.stateUnchanged, body: un && un.state.proof_body, future: un && un.state.proof_future })
      ok('b-old-readonly: Before undo-token leaves no badge, no restore button, no proof-card-state log (7 → 7, not 7 → 6)', deliverable(un) && un.dom.badgeCount === 0 && restoreButtonsOf(un.dom).length === 0 && proofCardStateLines(un).length === 0 && turnOf(r, 'badge-after-undo') && turnOf(r, 'badge-after-undo').badge.ok === true, { badges: un && un.dom.allBadges, restore: un && restoreButtonsOf(un.dom), log: un && proofCardStateLines(un) })
      ok('b-old-readonly: Before screenshots captured (b-1-old-hint.png, b-2-feedback.png, b-3-undo.png, b-4-old4-after-undo.png)', shotsOk(r, ['before-b-1-old-hint.png', 'before-b-2-feedback.png', 'before-b-3-undo.png', 'before-b-4-old4-after-undo.png']), shotsDetail(r))
    }
  }

  /* ---------------------------------------------------------- c-future-restore */
  {
    const r = R['c-future-restore']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('c-future-restore: capture completed', false, { error: r && r.error }); }
    else {
      const os = turnOf(r, 'old-submit')
      ok('c-future-restore: walk part 1 — OLD stage-4 card submit `intro a` at stage 7 lands at stage 8 (same wrong-base as a; body = STEPS7 + intro a, no future)', deliverable(os) && rawOf(os) === `${P} · 提交这一步 intro a` && auditOf(os).outcome === 'accepted' && auditOf(os).stage === 8 && os.state.proof_body_len === 8 && JSON.stringify(os.state.proof_body) === JSON.stringify(STAGE8_BODY) && os.state.proof_future === null, { raw: os && rawOf(os), proof: os && auditOf(os), body: os && os.state.proof_body, future: os && os.state.proof_future })
      const t = turnOf(r, 'future-submit'); const f = t !== undefined ? L(t) : null
      ok('c-future-restore: Before has no future concept — OLD stage-7 card 【提交】 `intro c hc` sends a plain tag (no @s token) and applies on the current state (stage 8 → 9 if accepted, or rejected at 8), never "future"', deliverable(t) && rawOf(t) === `${P} · 提交这一步 ${norm(STEP_FUTURE)}` && !hayOf(t).includes('@s=') && turnRule(t, 'proof-step') && (function () {
        const body = t.state.proof_body || []; const rej = t.state.proof_last_reject
        const accepted = body.length === 9 && body[8] === STEP_FUTURE && rej === null
        const rejected = body.length === 8 && JSON.stringify(body) === JSON.stringify(STAGE8_BODY) && rej !== null
        return accepted || rejected
      })() && JSON.stringify((t.state.proof_body || []).slice(0, 8)) === JSON.stringify(STAGE8_BODY), { raw: t && rawOf(t), proof: t && auditOf(t), body: t && t.state.proof_body, reject: t && t.state.proof_last_reject, stage: f && f.stage, note: t && noteOf(t) })
      ok('c-future-restore: Before shows no restore button anywhere (`proof-restore-future` absent), no future-branch note, no badge; the restore click step never runs', deliverable(t) && restoreButtonsOf(t.dom).length === 0 && !noteOf(t).includes('后续分支') && !noteOf(t).includes('恢复') && t.dom.badgeCount === 0 && r.stepOrder.indexOf('restore') === -1 && t.state.proof_future === null, { restore: t && restoreButtonsOf(t.dom), note: t && noteOf(t), stepOrder: r.stepOrder, badges: t && t.dom.allBadges })
      ok('c-future-restore: Before final probe sees no badges; Before screenshots captured (c-0-after-rebase.png, c-1-future-submit.png)', turnOf(r, 'badge-final') && turnOf(r, 'badge-final').badge.ok === true && shotsOk(r, ['before-c-0-after-rebase.png', 'before-c-1-future-submit.png']), { badge: turnOf(r, 'badge-final') && turnOf(r, 'badge-final').badge, shots: shotsDetail(r) })
    }
  }

  /* ---------------------------------------------------------------- e-legacy */
  {
    const r = R['e-legacy']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('e-legacy: capture completed', false, { error: r && r.error }); }
    else {
      walkChecks('e-legacy', r, ok, 'before')
      const t = turnOf(r, 'legacy'); const f = t !== undefined ? L(t) : null
      ok('e-legacy: hand-typed legacy tag `> P · 提交这一步\\nintro a` (no token) applies at the current stage 7 → stage 8 open card, 8 tactics, body = STEPS7 + intro a', deliverable(t) && rawOf(t) === `${P} · 提交这一步 intro a` && !hayOf(t).includes('@s=') && turnRule(t, 'proof-step') && auditOf(t).outcome === 'accepted' && auditOf(t).stage === 8 && f !== null && f.kind === 'goal' && f.statusData === 'open' && f.stage === 8 && sameSteps(f, STAGE8_BODY) && t.state.proof_body_len === 8 && JSON.stringify(t.state.proof_body) === JSON.stringify(STAGE8_BODY), { raw: t && rawOf(t), fast: t && fastOf(t), proof: t && auditOf(t), stage: f && f.stage, rows: f && f.tacticRows, body: t && t.state.proof_body })
      ok('e-legacy: Before has no legacy audit fields (proof or fast-row top level), no future, no badges, no restore button, no proof-card-state log', deliverable(t) && auditAbsent(auditOf(t)).length === 0 && topAudit(t).cardStage === undefined && topAudit(t).stateToken === undefined && topAudit(t).currentStage === undefined && t.state.proof_future === null && t.dom.badgeCount === 0 && restoreButtonsOf(t.dom).length === 0 && proofCardStateLines(t).length === 0 && turnOf(r, 'badge-after') && turnOf(r, 'badge-after').badge.ok === true, { audit: t && auditOf(t), future: t && t.state.proof_future, badges: t && t.dom.allBadges, log: t && proofCardStateLines(t) })
      const rn = turnOf(r, 'restore-nofuture')
      ok('e-legacy: hand-sent `> P · 恢复后续 @s=8#<hash8>` on Before (unknown verb) falls to the slow mock model (fast=0, model>=1, generic reply, no new card); state stays stage 8; no badge/restore/log; no path leak', deliverable(rn) && rawOf(rn) === `${P} · 恢复后续 @${STAGE8_TOKEN}` && fastOf(rn).length === 0 && rn.mockCounts.model >= 1 && rn.mockCounts.translator === 0 && leadOf(rn).includes(norm(MOCK_MODEL_REPLY)) && rn.stateUnchanged === true && rn.state.proof_body_len === 8 && JSON.stringify(rn.state.proof_body) === JSON.stringify(STAGE8_BODY) && rn.newCard === false && rn.dom.badgeCount === 0 && restoreButtonsOf(rn.dom).length === 0 && proofCardStateLines(rn).length === 0 && !/Command failed|python3|\/private\/tmp|\/Users\/|Traceback/.test(leadOf(rn)) && turnOf(r, 'badge-after-restore') && turnOf(r, 'badge-after-restore').badge.ok === true, { raw: rn && rawOf(rn), fast: rn && fastOf(rn), mock: rn && rn.mockCounts, lead: rn && leadOf(rn).slice(0, 100), unchanged: rn && rn.stateUnchanged, body: rn && rn.state.proof_body, newCard: rn && rn.newCard, badges: rn && rn.dom.allBadges, log: rn && proofCardStateLines(rn) })
      ok('e-legacy: Before screenshots captured (e-1-legacy.png, e-2-restore-nofuture.png)', shotsOk(r, ['before-e-1-legacy.png', 'before-e-2-restore-nofuture.png']), shotsDetail(r))
    }
  }

  /* ------------------------------------------------------------------ f (after only) */
  if (R['f-stale-token'] !== undefined) {
    ok('f-stale-token: After-only scenario must not be captured on Before', false, { hint: 'f-stale-token is After-only' })
  }
}

function runAfterChecks(R) {
  const ok = (label, condition, detail) => check(`after-${label}`, condition, detail)

  /* ------------------------------------------------------------- a-old-submit */
  {
    const r = R['a-old-submit']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('a-old-submit: capture completed', false, { error: r && r.error }); }
    else {
      walkChecks('a-old-submit', r, ok, 'after')
      const s5 = turnOf(r, 'step5'); const s6 = turnOf(r, 'step6'); const s7 = turnOf(r, 'step7')
      ok('a-old-submit: current-card submits carry `@s=<card stage>#<hash>` (stage 4→4, 5→5, 6→6) and audit {cardState:current, cardStage, currentStage, stateToken} with no rewoundFrom', deliverable(s5) && hayOf(s5).includes(`@${STAGE4_TOKEN}`) && hayOf(s6).includes(`@${STAGE5A_TOKEN}`) && hayOf(s7).includes(`@${STAGE6_TOKEN}`) && auditExpected(auditOf(s5), { cardState: 'current', cardStage: 4, currentStage: 4, stateToken: STAGE4_TOKEN, rewoundFrom: null }).ok && auditExpected(auditOf(s6), { cardState: 'current', cardStage: 5, currentStage: 5, stateToken: STAGE5A_TOKEN, rewoundFrom: null }).ok && auditExpected(auditOf(s7), { cardState: 'current', cardStage: 6, currentStage: 6, stateToken: STAGE6_TOKEN, rewoundFrom: null }).ok, { step5: auditOf(s5), step6: auditOf(s6), step7: auditOf(s7), hay5: hayOf(s5), hay6: hayOf(s6), hay7: hayOf(s7) })
      const bb = turnOf(r, 'badge-before')
      ok('a-old-submit: BEFORE the old-card submit the stage-4 card shows badge `旧卡 · 第 4 步（当前第 7 步）` (old), stage-5/6 old (5/7, 6/7), stage-7 current none', deliverable(bb) && bb.badge.ok === true && bb.dom.badgeCount === 3 && oneBadge(bb.dom, S_OPEN, 'old', OLD_BADGE(4, 7)) && oneBadge(bb.dom, { stage: 5, status: 'open' }, 'old', OLD_BADGE(5, 7)) && oneBadge(bb.dom, { stage: 6, status: 'open' }, 'old', OLD_BADGE(6, 7)) && noBadge(bb.dom, { stage: 7, status: 'open' }) && bb.dom.allBadges.every((b) => b.state === 'old'), { count: bb && bb.dom.badgeCount, badges: bb && bb.dom.allBadges, items: bb && bb.badge.items })
      const t = turnOf(r, 'old-submit'); const f = t !== undefined ? L(t) : null
      ok('a-old-submit: OLD stage-4 card 【提交】 sends `> P · 提交这一步 @s=4#3b438605\\nintro a` (token = card payload stage 4 + FNV of the 4-step prefix)', deliverable(t) && rawOf(t) === `${P} · 提交这一步 @${STAGE4_TOKEN} intro a` && hayOf(t).includes(`@${STAGE4_TOKEN}`) && turnRule(t, 'proof-step') && t.card && t.card.ok === true && t.card.typed && t.card.typed.usedFallback === false && t.card.typed.valueAfter === PATH_OLD_SUBMIT && t.card.click && t.card.click.wasLastFence === false && t.card.click.fenceStage === 4 && t.card.click.label === '提交', { raw: t && rawOf(t), proof: t && auditOf(t), card: t && t.card && { ok: t.card.ok, typed: t.card.typed, click: t.card.click } })
      ok('a-old-submit: After re-bases on the old card: state goes to stage 5 (not 8) — proof_body = STEPS4 + intro a; reply = open goal card stage 5 with 5 tactics', deliverable(t) && f !== null && f.kind === 'goal' && f.statusData === 'open' && f.stage === 5 && sameSteps(f, STAGE5A_BODY) && t.state.proof_body_len === 5 && JSON.stringify(t.state.proof_body) === JSON.stringify(STAGE5A_BODY) && t.state.issued_proof === P && t.state.proof_done_count === 0, { stage: f && f.stage, rows: f && f.tacticRows, body: t && t.state.proof_body, proof: t && auditOf(t) })
      ok('a-old-submit: audit on the old-card submit = {cardState:old, cardStage:4, currentStage:7, stateToken:s=4#3b438605, rewoundFrom:7}', auditExpected(auditOf(t), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: 7 }).ok, { got: auditOf(t) })
      ok('a-old-submit: reply note = `已回到第 4 步（旧卡）继续；原第 5–7 步（共 3 步）已保留为可恢复的后续分支（第 7 步）。`; no proof_last_reject', deliverable(t) && noteOf(t) === '已回到第 4 步（旧卡）继续；原第 5–7 步（共 3 步）已保留为可恢复的后续分支（第 7 步）。' && t.state.proof_last_reject === null, { note: t && noteOf(t), reject: t && t.state.proof_last_reject })
      ok('a-old-submit: decisions fast row audit — top-level {cardStage:4, stateToken:s=4#3b438605, currentStage:7} (action-time) + proof {cardState:old, cardStage:4, currentStage:7, stateToken, rewoundFrom:7, outcome:accepted, stage:5}', deliverable(t) && topAudit(t).cardStage === 4 && topAudit(t).stateToken === STAGE4_TOKEN && topAudit(t).currentStage === 7 && auditOf(t).outcome === 'accepted' && auditOf(t).stage === 5 && auditOf(t).rewoundFrom === 7, { top: topAudit(t), proof: t && auditOf(t) })
      const fut = t.state.proof_future !== null && typeof t.state.proof_future === 'object' ? t.state.proof_future : null
      ok('a-old-submit: proof_future holds the old 7-step branch ({proofId:P, stage:7, body:STEPS7}) — the displaced branch is preserved, not discarded', fut !== null && fut.proofId === P && fut.stage === 7 && JSON.stringify(fut.body) === JSON.stringify(STEPS7), { future: fut })
      ok('a-old-submit: AFTER the submit badges = stage-4 `旧卡 · 第 4 步（当前第 5 步）` (old), stage-6 `旧卡 · 第 6 步（当前第 5 步）` (future), stage-7 `旧卡 · 第 7 步（当前第 5 步）` (future); the current stage-5 card and the identical older stage-5 card carry no badge', deliverable(t) && t.dom.badgeCount === 3 && oneBadge(t.dom, S_OPEN, 'old', OLD_BADGE(4, 5)) && oneBadge(t.dom, { stage: 6, status: 'open' }, 'future', OLD_BADGE(6, 5)) && oneBadge(t.dom, { stage: 7, status: 'open' }, 'future', OLD_BADGE(7, 5)) && noBadge(t.dom, { stage: 5, status: 'open', which: 'last' }) && noBadge(t.dom, { stage: 5, status: 'open', which: 'first' }), { count: t && t.dom.badgeCount, badges: t && t.dom.allBadges, stage4: badgeAt(t.dom, S_OPEN), stage7: badgeAt(t.dom, { stage: 7, status: 'open' }) })
      ok('a-old-submit: badge-after probe (independent poll) agrees: 4→old 4/5, 6→future 6/5, 7→future 7/5, stage-5 last none', turnOf(r, 'badge-after') && turnOf(r, 'badge-after').badge.ok === true && oneBadge(turnOf(r, 'badge-after').dom, S_OPEN, 'old', OLD_BADGE(4, 5)) && oneBadge(turnOf(r, 'badge-after').dom, { stage: 7, status: 'open' }, 'future', OLD_BADGE(7, 5)), { badge: turnOf(r, 'badge-after') && turnOf(r, 'badge-after').badge })
      const rb = restoreButtonsOf(t.dom)
      const btnOrder = f && Array.isArray(f.buttons) ? f.buttons.map((b) => b.action) : []
      ok('a-old-submit: new stage-5 card offers 【恢复第 7 步】 (`button[data-action=proof-restore-future][data-restore-future=7]`, label 恢复第 7 步), ordered after 提交/提示 and before 换题', rb.length === 1 && rb[0].label === '恢复第 7 步' && rb[0].restoreFuture === '7' && rb[0].fence === t.dom.fenceCount - 1 && btnOrder.indexOf('proof-restore-future') > btnOrder.indexOf('proof-hint') && btnOrder.indexOf('proof-restore-future') < btnOrder.indexOf('proof-swap') && btnOrder.indexOf('proof-submit') >= 0, { restore: rb, order: btnOrder })
      const logLines = proofCardStateLines(t)
      ok('a-old-submit: server log has proof-card-state for the old-card submit (cardState=old, cardStage=4, currentStage=7, token=s=4#3b438605, rewoundFrom=7) and a proof-try for `intro a`', logLines.length >= 1 && logLines.some((line) => logHasState(line, { state: 'old', stage: 4, current: 7, token: STAGE4_TOKEN, rewoundFrom: 7 })) && t.newServerLog.proofTries.some((line) => line.includes('intro a')) && sideModelZero(r), { log: logLines, proofTries: t && t.newServerLog.proofTries, mock: r.mockCounts })
      ok('a-old-submit: screenshots captured (a-1-old-card.png, a-2-old-submit.png, a-3-new-card.png, a-4-old-card-after.png)', shotsOk(r, ['after-a-1-old-card.png', 'after-a-2-old-submit.png', 'after-a-3-new-card.png', 'after-a-4-old-card-after.png']), shotsDetail(r))
    }
  }

  /* ----------------------------------------------------------- b-old-readonly */
  {
    const r = R['b-old-readonly']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('b-old-readonly: capture completed', false, { error: r && r.error }); }
    else {
      walkChecks('b-old-readonly', r, ok, 'after')
      const hint = turnOf(r, 'old-hint'); const fh = hint !== undefined ? L(hint) : null
      ok('b-old-readonly: OLD stage-4 card 【提示】 sends `> P · 提示 @s=4#3b438605`; After answers at the old-card base 4 (not the latest 7)', deliverable(hint) && rawOf(hint) === `${P} · 提示 @${STAGE4_TOKEN}` && hayOf(hint).includes(`@${STAGE4_TOKEN}`) && turnRule(hint, 'proof-hint') && auditOf(hint).outcome === 'note' && auditOf(hint).stage === 4 && auditOf(hint).source === 'hint', { raw: hint && rawOf(hint), fast: hint && fastOf(hint), proof: hint && auditOf(hint) })
      ok('b-old-readonly: hint audit = {cardState:old, cardStage:4, currentStage:7, stateToken:s=4#3b438605} with no rewoundFrom (read-only); same top-level fields on the fast row', auditExpected(auditOf(hint), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: null }).ok && topAudit(hint).cardStage === 4 && topAudit(hint).stateToken === STAGE4_TOKEN && topAudit(hint).currentStage === 7, { got: hint && auditOf(hint), top: hint && topAudit(hint) })
      ok('b-old-readonly: hint card = stage 4 note card (4 tactics = STEPS4, 2 stage-4 goals, course hints) — NOT the stage-7 hint', deliverable(hint) && fh !== null && fh.kind === 'goal' && fh.statusData === 'note' && fh.stage === 4 && sameSteps(fh, STEPS4) && fh.tacticRows === 4 && fh.goalCount === 2 && fh.goals[0].text.includes('(a : α) → r (f a) (h a)') && fh.goals[1].text.includes('(c : α → β) → UpperBound (α → β) (PointwiseLe α β r) F c → PointwiseLe α β r h c') && fh.hintCount > 0, { stage: fh && fh.stage, rows: fh && fh.tacticRows, goals: fh && fh.goals.map((g) => norm(g.text).slice(-120)), hints: fh && fh.hintCount })
      ok('b-old-readonly: hint note = course-hint note + suffix `（按第 4 步旧卡；当前最新第 7 步；只读动作不改动进度）`', deliverable(hint) && noteOf(hint).includes('课程提示（不含答案）') && noteOf(hint).includes('（按第 4 步旧卡；当前最新第 7 步；只读动作不改动进度）'), { note: hint && noteOf(hint) })
      ok('b-old-readonly: After hint is read-only — state file byte-identical (no last_decision/pending/body write), body stays STEPS7, future null, no proof-try', deliverable(hint) && hint.stateUnchanged === true && hint.state.proof_body_len === 7 && JSON.stringify(hint.state.proof_body) === JSON.stringify(STEPS7) && hint.state.proof_last_reject === null && hint.state.proof_pending_suggestion === null && hint.state.proof_future === null && hint.newServerLog.proofTries.length === 0 && hint.mockCounts.model === 0 && hint.mockCounts.translator === 0, { unchanged: hint && hint.stateUnchanged, changedKeys: hint && hint.stateChangedKeys, body: hint && hint.state.proof_body, reject: hint && hint.state.proof_last_reject, pending: hint && hint.state.proof_pending_suggestion, proofTries: hint && hint.newServerLog.proofTries, mock: r.mockCounts })
      ok('b-old-readonly: hint card + old stage-4 card show badge `旧卡 · 第 4 步（当前第 7 步）` (old); stage-7 card is current (none); badge count 4', turnOf(r, 'badge-after-hint') && turnOf(r, 'badge-after-hint').badge.ok === true && turnOf(r, 'badge-after-hint').dom.badgeCount === 4 && oneBadge(turnOf(r, 'badge-after-hint').dom, { stage: 4, status: 'note' }, 'old', OLD_BADGE(4, 7)) && oneBadge(turnOf(r, 'badge-after-hint').dom, S_OPEN, 'old', OLD_BADGE(4, 7)) && noBadge(turnOf(r, 'badge-after-hint').dom, { stage: 7, status: 'open' }), { count: turnOf(r, 'badge-after-hint') && turnOf(r, 'badge-after-hint').dom.badgeCount, badges: turnOf(r, 'badge-after-hint') && turnOf(r, 'badge-after-hint').dom.allBadges })
      const hintLog = proofCardStateLines(hint)
      ok('b-old-readonly: hint server log proof-card-state = cardState=old cardStage=4 currentStage=7 token=s=4#3b438605 rewoundFrom=-', hintLog.length >= 1 && hintLog.some((line) => logHasState(line, { state: 'old', stage: 4, current: 7, token: STAGE4_TOKEN, rewoundFrom: '-' })), { log: hintLog })
      const fb = turnOf(r, 'old-feedback'); const fbFence = fb !== undefined ? fenceAt(fb.dom, { stage: 4, status: 'open', which: 'first' }) : null
      const expectedFbAfter = `反馈证明卡 bug（${P}，阶段 4，@${STAGE4_TOKEN}）：[最近输入：${snippetOf(LONG_DRAFT, 200)}；最后一步：intro f hf unfold PointwiseLe；结果：open；diag：0]`
      ok('b-old-readonly: OLD stage-4 【反馈】 (after typing a 218-char draft) sends `反馈证明卡 bug（P，阶段 4，@s=4#3b438605）：[最近输入：<200-char snippet>；最后一步：intro f hf unfold PointwiseLe；结果：open；diag：0]` — token + 200-char snippet keeps TAIL-364-MARK', deliverable(fb) && rawOf(fb) === norm(expectedFbAfter) && hayOf(fb).includes(`@${STAGE4_TOKEN}`) && hayOf(fb).includes('TAIL-364-MARK') && fb.card && fb.card.typed && fb.card.typed.usedFallback === false && fb.card.typed.valueAfter === LONG_DRAFT && fb.card.click && fb.card.click.clicked === true, { raw: fb && rawOf(fb), expected: norm(expectedFbAfter), hayHasMarker: fb && hayOf(fb).includes('TAIL-364-MARK'), typed: fb && fb.card && fb.card.typed, click: fb && fb.card && fb.card.click })
      ok('b-old-readonly: feedback goes to the slow main model (model>=1, translator 0, no fast event, no new card); the model request carries 阶段 4 + @s=4#3b438605 + the 200-char snippet incl. TAIL-364-MARK; state untouched; old-card draft kept', deliverable(fb) && fastOf(fb).length === 0 && fb.mockCounts.model >= 1 && fb.mockCounts.translator === 0 && fb.newCard === false && leadOf(fb).includes(norm(MOCK_MODEL_REPLY)) && fb.newMockRequests.some((q) => q.kind === 'model' && q.lastUserText.includes(`反馈证明卡 bug（${P}，阶段 4，@${STAGE4_TOKEN}）：`) && q.lastUserText.includes(snippetOf(LONG_DRAFT, 200)) && q.lastUserText.includes('TAIL-364-MARK')) && fb.stateUnchanged === true && fbFence !== null && fbFence.inputValue === LONG_DRAFT && proofCardStateLines(fb).length === 0, { fast: fb && fastOf(fb), mock: fb && fb.mockCounts, mockReq: fb && fb.newMockRequests.map((q) => ({ kind: q.kind, lastUserText: q.lastUserText.slice(0, 420) })), lead: fb && leadOf(fb).slice(0, 80), unchanged: fb && fb.stateUnchanged, draft: fbFence && fbFence.inputValue, log: fb && proofCardStateLines(fb) })
      const un = turnOf(r, 'undo-token'); const fu = un !== undefined ? L(un) : null
      ok('b-old-readonly: hand-sent `> P · 撤销一步 @s=4#3b438605` goes through the fast path at the old-card base: target = 4-1 = 3 (not 7-1 = 6) → stage 3 open card, 3 tactics = STEPS4[:3]; state body = STEPS4[:3]', deliverable(un) && rawOf(un) === `${P} · 撤销一步 @${STAGE4_TOKEN}` && turnRule(un, 'proof-rewind') && auditOf(un).outcome === 'open' && auditOf(un).stage === 3 && fu !== null && fu.kind === 'goal' && fu.statusData === 'open' && fu.stage === 3 && sameSteps(fu, STEPS4.slice(0, 3)) && un.state.proof_body_len === 3 && JSON.stringify(un.state.proof_body) === JSON.stringify(STEPS4.slice(0, 3)) && un.state.proof_last_reject === null && un.mockCounts.model === 0 && un.mockCounts.translator === 0, { raw: un && rawOf(un), fast: un && fastOf(un), proof: un && auditOf(un), stage: fu && fu.stage, rows: fu && fu.tacticRows, body: un && un.state.proof_body, mock: r.mockCounts })
      ok('b-old-readonly: undo audit = {cardState:old, cardStage:4, currentStage:7, stateToken:s=4#3b438605, rewoundFrom:7} (top-level + proof); proof_future = old 7-step branch; note = 已按第 4 步旧卡回到第 3 步；原第 4–7 步（共 4 步）已保留为可恢复的后续分支（第 7 步）。 从这里接着写，点【提交】。', auditExpected(auditOf(un), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: 7 }).ok && topAudit(un).cardStage === 4 && topAudit(un).stateToken === STAGE4_TOKEN && topAudit(un).currentStage === 7 && un.state.proof_future !== null && un.state.proof_future.stage === 7 && JSON.stringify(un.state.proof_future.body) === JSON.stringify(STEPS7) && noteOf(un).startsWith('已按第 4 步旧卡回到第 3 步；原第 4–7 步（共 4 步）已保留为可恢复的后续分支（第 7 步）。') && noteOf(un).includes('从这里接着写，点【提交】') && un.newServerLog.proofTries.length === 0, { audit: un && auditOf(un), future: un && un.state.proof_future, note: un && noteOf(un), proofTries: un && un.newServerLog.proofTries })
      const unLog = proofCardStateLines(un)
      ok('b-old-readonly: undo server log proof-card-state = cardState=old cardStage=4 currentStage=7 token=s=4#3b438605 rewoundFrom=7', unLog.length >= 1 && unLog.some((line) => logHasState(line, { state: 'old', stage: 4, current: 7, token: STAGE4_TOKEN, rewoundFrom: 7 })), { log: unLog })
      const bb = turnOf(r, 'badge-after-undo')
      ok('b-old-readonly: after the old-base undo current is stage 3: stage-4 card = `旧卡 · 第 4 步（当前第 3 步）` (future), stage-7 card = `旧卡 · 第 7 步（当前第 3 步）` (future), new stage-3 card current (none); badge count 5; new stage-3 card offers 【恢复第 7 步】', deliverable(un) && bb && bb.badge.ok === true && un.dom.badgeCount === 5 && oneBadge(bb.dom, S_OPEN, 'future', OLD_BADGE(4, 3)) && oneBadge(bb.dom, { stage: 7, status: 'open' }, 'future', OLD_BADGE(7, 3)) && oneBadge(bb.dom, { stage: 4, status: 'note' }, 'future', OLD_BADGE(4, 3)) && noBadge(bb.dom, { stage: 3, status: 'open' }) && fu !== null && (fu.buttons || []).some((b) => b.action === 'proof-restore-future' && b.label === '恢复第 7 步'), { count: un && un.dom.badgeCount, badges: un && un.dom.allBadges, after: bb && bb.dom.allBadges, restore: fu && (fu.buttons || []).filter((b) => b.action === 'proof-restore-future') })
      ok('b-old-readonly: screenshots captured (b-1-old-hint.png, b-2-feedback.png, b-3-undo.png, b-4-old4-after-undo.png)', shotsOk(r, ['after-b-1-old-hint.png', 'after-b-2-feedback.png', 'after-b-3-undo.png', 'after-b-4-old4-after-undo.png']), shotsDetail(r))
    }
  }

  /* ---------------------------------------------------------- c-future-restore */
  {
    const r = R['c-future-restore']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('c-future-restore: capture completed', false, { error: r && r.error }); }
    else {
      const os = turnOf(r, 'old-submit')
      ok('c-future-restore: walk part 1 — OLD stage-4 card submit `intro a` re-bases to stage 4 → stage 5, future = old 7-step branch, restore button 【恢复第 7 步】 present', deliverable(os) && rawOf(os) === `${P} · 提交这一步 @${STAGE4_TOKEN} intro a` && auditExpected(auditOf(os), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: 7 }).ok && os.state.proof_body_len === 5 && JSON.stringify(os.state.proof_body) === JSON.stringify(STAGE5A_BODY) && os.state.proof_future !== null && os.state.proof_future.stage === 7 && JSON.stringify(os.state.proof_future.body) === JSON.stringify(STEPS7) && restoreButtonsOf(os.dom).length === 1 && restoreButtonsOf(os.dom)[0].label === '恢复第 7 步', { raw: os && rawOf(os), audit: os && auditOf(os), body: os && os.state.proof_body, future: os && os.state.proof_future, restore: os && restoreButtonsOf(os.dom) })
      const bf = turnOf(r, 'badge-before-future')
      ok('c-future-restore: before the future-card submit the old stage-7 card is marked as a saved branch: `旧卡 · 第 7 步（当前第 5 步）` (future), stage-4 `旧卡 · 第 4 步（当前第 5 步）` (old), current stage-5 card none', deliverable(bf) && bf.badge.ok === true && bf.dom.badgeCount === 3 && oneBadge(bf.dom, { stage: 7, status: 'open' }, 'future', OLD_BADGE(7, 5)) && oneBadge(bf.dom, S_OPEN, 'old', OLD_BADGE(4, 5)) && noBadge(bf.dom, { stage: 5, status: 'open', which: 'last' }) && noBadge(bf.dom, { stage: 5, status: 'open', which: 'first' }), { count: bf && bf.dom.badgeCount, badges: bf && bf.dom.allBadges })
      const t = turnOf(r, 'future-submit'); const f = t !== undefined ? L(t) : null
      ok('c-future-restore: OLD stage-7 card 【提交】 sends `> P · 提交这一步 @s=7#<hash7>\\nintro c hc`; After resolves cardState=future (card 7 > current 5)', deliverable(t) && rawOf(t) === `${P} · 提交这一步 @${STAGE7_TOKEN} ${norm(STEP_FUTURE)}` && hayOf(t).includes(`@${STAGE7_TOKEN}`) && turnRule(t, 'proof-step') && t.card && t.card.click && t.card.click.wasLastFence === false && t.card.click.fenceStage === 7, { raw: t && rawOf(t), proof: t && auditOf(t), click: t && t.card && t.card.click })
      ok('c-future-restore: audit on the future-card submit = {cardState:future, cardStage:7, currentStage:5, stateToken:s=7#<hash7>} with no rewoundFrom (top-level + proof; action-time currentStage 5)', auditExpected(auditOf(t), { cardState: 'future', cardStage: 7, currentStage: 5, stateToken: STAGE7_TOKEN, rewoundFrom: null }).ok && topAudit(t).cardStage === 7 && topAudit(t).stateToken === STAGE7_TOKEN && topAudit(t).currentStage === 5, { got: t && auditOf(t), top: t && topAudit(t) })
      ok('c-future-restore: future-card submit is NO WRITE — state byte-identical (body stays STEPS4 + intro a at stage 5; future stays stage-7 STEPS7; no proof-try); 0 model/translator', deliverable(t) && t.stateUnchanged === true && t.state.proof_body_len === 5 && JSON.stringify(t.state.proof_body) === JSON.stringify(STAGE5A_BODY) && t.state.proof_future !== null && t.state.proof_future.stage === 7 && JSON.stringify(t.state.proof_future.body) === JSON.stringify(STEPS7) && t.state.proof_last_reject === null && t.newServerLog.proofTries.length === 0 && sideModelZero(r), { unchanged: t && t.stateUnchanged, changedKeys: t && t.stateChangedKeys, body: t && t.state.proof_body, future: t && t.state.proof_future, proofTries: t && t.newServerLog.proofTries, mock: r.mockCounts })
      const rbT = t !== undefined ? restoreButtonsOf(t.dom) : []
      ok('c-future-restore: reply = current stage-5 card + note `这张卡是保留的第 7 步后续分支，当前在第 5 步…`; typed draft `intro c hc` kept for submit; TWO 【恢复第 7 步】 buttons (old-submit reply + new reply), the last fence being the new reply', deliverable(t) && f !== null && f.kind === 'goal' && f.statusData === 'open' && f.stage === 5 && sameSteps(f, STAGE5A_BODY) && noteOf(t).includes('这张卡是保留的第 7 步后续分支，当前在第 5 步') && noteOf(t).includes('没有写入这一步') && f.inputValue === STEP_FUTURE && rbT.length === 2 && rbT.every((b) => b.label === '恢复第 7 步' && b.restoreFuture === '7') && rbT[rbT.length - 1].fence === t.dom.fenceCount - 1 && oneBadge(t.dom, { stage: 7, status: 'open' }, 'future', OLD_BADGE(7, 5)) && noBadge(t.dom, { stage: 5, status: 'open', which: 'last' }), { stage: f && f.stage, rows: f && f.tacticRows, note: t && noteOf(t), input: f && f.inputValue, restore: rbT, badges: t && t.dom.allBadges })
      const futLog = proofCardStateLines(t)
      ok('c-future-restore: future-card server log proof-card-state = cardState=future cardStage=7 currentStage=5 token=s=7#<hash7> rewoundFrom=-, no proof-try', futLog.length >= 1 && futLog.some((line) => logHasState(line, { state: 'future', stage: 7, current: 5, token: STAGE7_TOKEN, rewoundFrom: '-' })) && t.newServerLog.proofTries.length === 0, { log: futLog, proofTries: t && t.newServerLog.proofTries })
      const rs = turnOf(r, 'restore'); const fr = rs !== undefined ? L(rs) : null
      ok('c-future-restore: clicking 【恢复第 7 步】 sends `> P · 恢复后续 @s=5#<hash5>` (current card token) and restores the old branch: state stage 7, proof_body == old STEPS7; future now holds the stage-5 branch (STEPS4 + intro a)', deliverable(rs) && rawOf(rs) === `${P} · 恢复后续 @${STAGE5A_TOKEN}` && hayOf(rs).includes(`@${STAGE5A_TOKEN}`) && rs.card && rs.card.click && rs.card.click.action === 'proof-restore-future' && rs.card.click.label === '恢复第 7 步' && rs.card.click.restoreFuture === '7' && rs.state.proof_body_len === 7 && JSON.stringify(rs.state.proof_body) === JSON.stringify(STEPS7) && rs.state.proof_future !== null && rs.state.proof_future.stage === 5 && JSON.stringify(rs.state.proof_future.body) === JSON.stringify(STAGE5A_BODY) && rs.state.proof_future.proofId === P && rs.state.proof_last_reject === null && fr !== null && fr.kind === 'goal' && fr.statusData === 'open' && fr.stage === 7 && sameSteps(fr, STEPS7) && sideModelZero(r), { raw: rs && rawOf(rs), click: rs && rs.card && rs.card.click, body: rs && rs.state.proof_body, future: rs && rs.state.proof_future, stage: fr && fr.stage, rows: fr && fr.tacticRows, note: rs && noteOf(rs), mock: r.mockCounts })
      ok('c-future-restore: restore audit = {cardState:current, cardStage:5, currentStage:5, stateToken:s=5#<hash5>} (the clicked card is the current stage-5 card); top-level audit same; meta = restore-future/restored/fromStage 5/futureStage 5', auditExpected(auditOf(rs), { cardState: 'current', cardStage: 5, currentStage: 5, stateToken: STAGE5A_TOKEN, rewoundFrom: null }).ok && topAudit(rs).cardStage === 5 && topAudit(rs).stateToken === STAGE5A_TOKEN && topAudit(rs).currentStage === 5 && auditOf(rs).outcome === 'open' && auditOf(rs).stage === 7 && auditOf(rs).source === 'restore-future' && auditOf(rs).restored === true && auditOf(rs).intent === 'restore-future' && auditOf(rs).fromStage === 5 && auditOf(rs).futureStage === 5, { audit: rs && auditOf(rs) })
      ok('c-future-restore: restored card note = 已恢复保留的第 7 步后续分支 + 原当前第 5 步分支已保留 + 再点【恢复第 5 步】可切回; no proof-try, no reject', deliverable(rs) && noteOf(rs).includes('已恢复保留的第 7 步后续分支') && noteOf(rs).includes('原当前第 5 步分支已保留') && noteOf(rs).includes('再点【恢复第 5 步】可切回') && rs.newServerLog.proofTries.length === 0, { note: rs && noteOf(rs), proofTries: rs && rs.newServerLog.proofTries })
      const rbRestored = rs !== undefined ? restoreButtonsOf(rs.dom) : []
      const restoreLog = rs !== undefined ? proofCardStateLines(rs) : []
      ok('c-future-restore: after restore 3 future-bearing cards: 2×【恢复第 7 步】 (stage-5 cards) + 【恢复第 5 步】 on the restored stage-7 card (last); server log = cardState=current cardStage=5 currentStage=5 token=s=5#<hash5>', deliverable(rs) && rbRestored.length === 3 && rbRestored[0].label === '恢复第 7 步' && rbRestored[1].label === '恢复第 7 步' && rbRestored[2].label === '恢复第 5 步' && rbRestored[2].restoreFuture === '5' && rbRestored[2].fence === rs.dom.fenceCount - 1 && restoreLog.some((line) => logHasState(line, { state: 'current', stage: 5, current: 5, token: STAGE5A_TOKEN, rewoundFrom: '-' })), { restore: rbRestored, log: restoreLog })
      const bfin = turnOf(r, 'badge-final')
      ok('c-future-restore: after restore current is stage 7: old stage-4/5/6 cards = `旧卡 · 第 N 步（当前第 7 步）` (old); both stage-7 cards are current (none); badge count 5', deliverable(rs) && bfin && bfin.badge.ok === true && rs.dom.badgeCount === 5 && oneBadge(bfin.dom, S_OPEN, 'old', OLD_BADGE(4, 7)) && oneBadge(bfin.dom, { stage: 5, status: 'open', which: 'first' }, 'old', OLD_BADGE(5, 7)) && oneBadge(bfin.dom, { stage: 6, status: 'open' }, 'old', OLD_BADGE(6, 7)) && noBadge(bfin.dom, { stage: 7, status: 'open', which: 'first' }) && noBadge(bfin.dom, { stage: 7, status: 'open', which: 'last' }), { count: rs && rs.dom.badgeCount, badges: rs && rs.dom.allBadges })
      ok('c-future-restore: screenshots captured (c-0-after-rebase.png, c-1-future-submit.png, c-2-restored.png)', shotsOk(r, ['after-c-0-after-rebase.png', 'after-c-1-future-submit.png', 'after-c-2-restored.png']), shotsDetail(r))
    }
  }

  /* ---------------------------------------------------------------- e-legacy */
  {
    const r = R['e-legacy']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('e-legacy: capture completed', false, { error: r && r.error }); }
    else {
      walkChecks('e-legacy', r, ok, 'after')
      const t = turnOf(r, 'legacy'); const f = t !== undefined ? L(t) : null
      const leg = auditOf(t)
      const legacyAuditOk = leg.cardState === 'legacy' && leg.currentStage === 7 && leg.cardStage === undefined && leg.stateToken === undefined && leg.rewoundFrom === undefined && topAudit(t).currentStage === 7 && topAudit(t).cardStage === undefined && topAudit(t).stateToken === undefined
      ok('e-legacy: hand-typed legacy tag `> P · 提交这一步\\nintro a` (no token) still applies at the current stage 7 → stage 8 open card, 8 tactics, body = STEPS7 + intro a (no re-base)', deliverable(t) && rawOf(t) === `${P} · 提交这一步 intro a` && !hayOf(t).includes('@s=') && turnRule(t, 'proof-step') && auditOf(t).outcome === 'accepted' && auditOf(t).stage === 8 && f !== null && f.kind === 'goal' && f.statusData === 'open' && f.stage === 8 && sameSteps(f, STAGE8_BODY) && t.state.proof_body_len === 8 && JSON.stringify(t.state.proof_body) === JSON.stringify(STAGE8_BODY) && t.state.proof_future === null, { raw: t && rawOf(t), fast: t && fastOf(t), proof: t && auditOf(t), stage: f && f.stage, rows: f && f.tacticRows, body: t && t.state.proof_body, future: t && t.state.proof_future })
      ok('e-legacy: After audit = {cardState:legacy, currentStage:7} in proof + top-level currentStage 7, with NO cardStage/stateToken/rewoundFrom (no token sent); no rebase (body first 7 == STEPS7, 8th == intro a)', legacyAuditOk && JSON.stringify((t.state.proof_body || []).slice(0, 7)) === JSON.stringify(STEPS7) && (t.state.proof_body || [])[7] === PATH_OLD_SUBMIT, { audit: leg, top: t && topAudit(t), absent: auditAbsent(leg), body: t && t.state.proof_body })
      ok('e-legacy: visible legacy notice on the reply card = `未带卡片 state，已按当前第 7 步处理；从旧卡操作请点卡片上的按钮。` (`.dslc-card-state-notice[data-card-state-notice=1]`, separate from the note)', deliverable(t) && f !== null && f.stateNoticeText === '未带卡片 state，已按当前第 7 步处理；从旧卡操作请点卡片上的按钮。' && f.noteText === '' && f.stateNotices.length === 1, { stateNotice: f && f.stateNoticeText, note: f && f.noteText, stateNotices: f && f.stateNotices })
      ok('e-legacy: After marks all older cards old after advancing to stage 8: stage-4 `旧卡 · 第 4 步（当前第 8 步）`, stage-7 `旧卡 · 第 7 步（当前第 8 步）`; last stage-8 card current (none); badge count 4', deliverable(t) && t.dom.badgeCount === 4 && oneBadge(t.dom, S_OPEN, 'old', OLD_BADGE(4, 8)) && oneBadge(t.dom, { stage: 7, status: 'open' }, 'old', OLD_BADGE(7, 8)) && noBadge(t.dom, { stage: 8, status: 'open' }) && turnOf(r, 'badge-after') && turnOf(r, 'badge-after').badge.ok === true, { count: t && t.dom.badgeCount, badges: t && t.dom.allBadges })
      const legLog = proofCardStateLines(t)
      const legacyLogOk = legLog.some((line) => logHasState(line, { state: 'legacy', current: 7, token: '-', rewoundFrom: '-' }) && line.includes('reason=legacy'))
      ok('e-legacy: server log proof-card-state for legacy = cardState=legacy currentStage=7 stateToken=- rewoundFrom=- reason=legacy', legLog.length >= 1 && legacyLogOk, { log: legLog })
      ok('e-legacy: no restore button, no proof_future; 0 model/translator; screenshots captured (e-1-legacy.png, e-2-restore-nofuture.png)', deliverable(t) && restoreButtonsOf(t.dom).length === 0 && sideModelZero(r) && shotsOk(r, ['after-e-1-legacy.png', 'after-e-2-restore-nofuture.png']), { restore: t && restoreButtonsOf(t.dom), mock: r.mockCounts, shots: shotsDetail(r) })
      const rn = turnOf(r, 'restore-nofuture'); const frn = rn !== undefined ? L(rn) : null
      const noteNoFuture = '恢复后续没有执行（没有可恢复的保留分支（可能已被新的操作覆盖））；当前状态未改动。'
      ok('e-legacy: hand-sent `> P · 恢复后续 @s=8#<hash8>` with NO preserved branch → 200 open goal card at current stage 8 + note `恢复后续没有执行（没有可恢复的保留分支（可能已被新的操作覆盖））；当前状态未改动。`; no internal command/path leak; state byte-identical; no proof-try; no model/translator', deliverable(rn) && rawOf(rn) === `${P} · 恢复后续 @${STAGE8_TOKEN}` && turnRule(rn, 'proof-restore-future') && rn.stateUnchanged === true && rn.state.proof_body_len === 8 && JSON.stringify(rn.state.proof_body) === JSON.stringify(STAGE8_BODY) && rn.state.proof_future === null && rn.state.proof_last_reject === null && rn.newServerLog.proofTries.length === 0 && sideModelZero(r) && frn !== null && frn.kind === 'goal' && frn.statusData === 'open' && frn.stage === 8 && sameSteps(frn, STAGE8_BODY) && noteOf(rn) === noteNoFuture && !/Command failed|python3|\/private\/tmp|\/Users\/|Traceback|\.py\b/.test(noteOf(rn)) && restoreButtonsOf(rn.dom).length === 0 && rn.dom.badgeCount === 4, { raw: rn && rawOf(rn), rule: rn && fastRuleOf(rn), unchanged: rn && rn.stateUnchanged, body: rn && rn.state.proof_body, stage: frn && frn.stage, note: rn && noteOf(rn), proofTries: rn && rn.newServerLog.proofTries, badges: rn && rn.dom.allBadges, mock: r.mockCounts })
      ok('e-legacy: restore-nofuture audit = {cardState:current, cardStage:8, currentStage:8, stateToken:s=8#<hash8>} (top-level + proof), no rewoundFrom; log action=proof-restore-future cardState=current cardStage=8 currentStage=8 stateToken=s=8#<hash8> rewoundFrom=-', deliverable(rn) && auditExpected(auditOf(rn), { cardState: 'current', cardStage: 8, currentStage: 8, stateToken: STAGE8_TOKEN, rewoundFrom: null }).ok && topAudit(rn).cardStage === 8 && topAudit(rn).stateToken === STAGE8_TOKEN && topAudit(rn).currentStage === 8 && proofCardStateLines(rn).some((line) => line.includes('action=proof-restore-future') && logHasState(line, { state: 'current', stage: 8, current: 8, token: STAGE8_TOKEN, rewoundFrom: '-' })), { audit: rn && auditOf(rn), top: rn && topAudit(rn), log: rn && proofCardStateLines(rn) })
    }
  }

  /* ------------------------------------------------------------ f-stale-token */
  {
    const r = R['f-stale-token']
    if (r === undefined) { /* not selected */ } else if (!r || typeof r.error === 'string') { ok('f-stale-token: capture completed', false, { error: r && r.error }); }
    else {
      const b = turnOf(r, 'old4-b'); const fb = b !== undefined ? L(b) : null
      ok('f-stale-token: OLD stage-4 submit `intro b` re-bases 7 → 5 with future = old 7-step branch; note says 第 5–7 步 preserved; body = STEPS4 + intro b', deliverable(b) && rawOf(b) === `${P} · 提交这一步 @${STAGE4_TOKEN} ${STEP_B}` && auditExpected(auditOf(b), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: 7 }).ok && b.state.proof_body_len === 5 && JSON.stringify(b.state.proof_body) === JSON.stringify(STAGE5B_BODY) && b.state.proof_future !== null && b.state.proof_future.stage === 7 && JSON.stringify(b.state.proof_future.body) === JSON.stringify(STEPS7) && fb !== null && fb.stage === 5 && sameSteps(fb, STAGE5B_BODY) && noteOf(b) === '已回到第 4 步（旧卡）继续；原第 5–7 步（共 3 步）已保留为可恢复的后续分支（第 7 步）。' && topAudit(b).cardStage === 4 && topAudit(b).currentStage === 7 && restoreButtonsOf(b.dom).length === 1 && restoreButtonsOf(b.dom)[0].label === '恢复第 7 步', { raw: b && rawOf(b), audit: b && auditOf(b), body: b && b.state.proof_body, future: b && b.state.proof_future, note: b && noteOf(b), restore: b && restoreButtonsOf(b.dom) })
      const c = turnOf(r, 'old4-c'); const fc = c !== undefined ? L(c) : null
      ok('f-stale-token: second OLD stage-4 submit `intro c` (old prefix at 4 vs current 5) re-bases 5 → 5 with future freshly saved as the displaced `intro b` stage-5 branch; old 7-step future is gone', deliverable(c) && rawOf(c) === `${P} · 提交这一步 @${STAGE4_TOKEN} ${STEP_C}` && auditExpected(auditOf(c), { cardState: 'old', cardStage: 4, currentStage: 5, stateToken: STAGE4_TOKEN, rewoundFrom: 5 }).ok && c.state.proof_body_len === 5 && JSON.stringify(c.state.proof_body) === JSON.stringify(STAGE5C_BODY) && c.state.proof_future !== null && c.state.proof_future.stage === 5 && JSON.stringify(c.state.proof_future.body) === JSON.stringify(STAGE5B_BODY) && fc !== null && fc.stage === 5 && sameSteps(fc, STAGE5C_BODY) && noteOf(c) === '已回到第 4 步（旧卡）继续；原第 5–5 步（共 1 步）已保留为可恢复的后续分支（第 5 步）。' && topAudit(c).cardStage === 4 && topAudit(c).currentStage === 5 && restoreButtonsOf(c.dom).length === 2 && restoreButtonsOf(c.dom).map((x) => x.label).join(',') === '恢复第 7 步,恢复第 5 步', { raw: c && rawOf(c), audit: c && auditOf(c), body: c && c.state.proof_body, future: c && c.state.proof_future, note: c && noteOf(c), restore: c && restoreButtonsOf(c.dom), top: c && topAudit(c) })
      const bs = turnOf(r, 'badge-before-stale')
      ok('f-stale-token: before the stale submit the old stage-7 card shows `旧卡 · 第 7 步（当前第 5 步）` (future), stage-4 `旧卡 · 第 4 步（当前第 5 步）` (old), stage-6 future 6/5, current stage-5 card none; badge count 3 (the stale `intro b` stage-5 card is stage-equal so unbadged)', deliverable(bs) && bs.badge.ok === true && bs.dom.badgeCount === 3 && oneBadge(bs.dom, { stage: 7, status: 'open' }, 'future', OLD_BADGE(7, 5)) && oneBadge(bs.dom, S_OPEN, 'old', OLD_BADGE(4, 5)) && oneBadge(bs.dom, { stage: 6, status: 'open' }, 'future', OLD_BADGE(6, 5)) && noBadge(bs.dom, { stage: 5, status: 'open', which: 'last' }), { count: bs && bs.dom.badgeCount, badges: bs && bs.dom.allBadges })
      const t = turnOf(r, 'old7-stale'); const f = t !== undefined ? L(t) : null
      ok('f-stale-token: OLD stage-7 card 【提交】 sends `> P · 提交这一步 @s=7#<hash7>\\nintro c hc`; token no longer matches current (stage 5, `intro c`) or future (stage 5, `intro b`) → cardState=stale, NO WRITE (state byte-identical, no proof-try), 0 model/translator', deliverable(t) && rawOf(t) === `${P} · 提交这一步 @${STAGE7_TOKEN} ${norm(STEP_FUTURE)}` && hayOf(t).includes(`@${STAGE7_TOKEN}`) && turnRule(t, 'proof-step') && auditOf(t).cardState === 'stale' && t.stateUnchanged === true && t.state.proof_body_len === 5 && JSON.stringify(t.state.proof_body) === JSON.stringify(STAGE5C_BODY) && t.state.proof_future !== null && t.state.proof_future.stage === 5 && JSON.stringify(t.state.proof_future.body) === JSON.stringify(STAGE5B_BODY) && t.newServerLog.proofTries.length === 0 && sideModelZero(r), { raw: t && rawOf(t), audit: t && auditOf(t), unchanged: t && t.stateUnchanged, changedKeys: t && t.stateChangedKeys, body: t && t.state.proof_body, future: t && t.state.proof_future, proofTries: t && t.newServerLog.proofTries, mock: r.mockCounts })
      ok('f-stale-token: stale audit = {cardState:stale, cardStage:7, currentStage:5, stateToken:s=7#<hash7>} with no rewoundFrom (top-level + proof); meta reason=future-unsaved', auditExpected(auditOf(t), { cardState: 'stale', cardStage: 7, currentStage: 5, stateToken: STAGE7_TOKEN, rewoundFrom: null }).ok && topAudit(t).cardStage === 7 && topAudit(t).stateToken === STAGE7_TOKEN && topAudit(t).currentStage === 5 && auditOf(t).reason === 'future-unsaved', { got: t && auditOf(t), top: t && topAudit(t) })
      ok('f-stale-token: reply = current-state card at stage 5 (open, 5 tactics = current STEPS4 + intro c), note explains the stage-7 branch was not kept and names current stage 5; draft `intro c hc` kept; no reject', deliverable(t) && f !== null && f.kind === 'goal' && f.statusData === 'open' && f.stage === 5 && sameSteps(f, STAGE5C_BODY) && noteOf(t).includes('这张卡是第 7 步（比当前最新第 5 步更靠后）') && noteOf(t).includes('该后续分支没有保留') && noteOf(t).includes('没有改动状态') && f.inputValue === STEP_FUTURE && t.state.proof_last_reject === null && t.newServerLog.proofTries.length === 0, { stage: f && f.stage, rows: f && f.tacticRows, note: t && noteOf(t), input: f && f.inputValue, reject: t && t.state.proof_last_reject })
      const staleLog = proofCardStateLines(t)
      ok('f-stale-token: server log proof-card-state = cardState=stale cardStage=7 currentStage=5 token=s=7#<hash7> rewoundFrom=- reason=future-unsaved', staleLog.length >= 1 && staleLog.some((line) => logHasState(line, { state: 'stale', stage: 7, current: 5, token: STAGE7_TOKEN, rewoundFrom: '-' }) && line.includes('reason=future-unsaved')), { log: staleLog })
      const bfin = turnOf(r, 'badge-final')
      ok('f-stale-token: final badge probe ok (old-7 still `旧卡 · 第 7 步（当前第 5 步）` future, current stage-5 card none); screenshots captured (f-0-second-rebase.png, f-1-old7-future-badge.png, f-2-stale.png)', bfin && bfin.badge.ok === true && shotsOk(r, ['after-f-0-second-rebase.png', 'after-f-1-old7-future-badge.png', 'after-f-2-stale.png']), { badge: bfin && bfin.badge.ok, shots: shotsDetail(r) })
    }
  }
}
function runSideChecks(side, R) {
  const ok = (label, condition, detail) => check(`${side}-${label}`, condition, detail)
  const vectors = TOKEN_VECTORS.map((v) => ({ ...v, got: proofStateToken(v.pid, v.stage, v.tactics), ok: proofStateToken(v.pid, v.stage, v.tactics) === v.token }))
  ok('spec: FNV-1a state-token test vectors match contract §1 (s=0#ac0701ed, s=2#220b1831, s=4#3b438605)', vectors.every((v) => v.ok), vectors)
  if (side === 'before') runBeforeChecks(R)
  else runAfterChecks(R)
}

/* ---------------------------------------------------------- compare checks */
function runCompareChecks(RB, RA, metaCtx) {
  const ok = (label, condition, detail) => check(`compare-${label}`, condition, detail)
  const b = (key) => (RB && RB[key] && typeof RB[key].error !== 'string' ? RB[key] : null)
  const a = (key) => (RA && RA[key] && typeof RA[key].error !== 'string' ? RA[key] : null)
  const cp = (key, fn) => {
    const rb = b(key); const ra = a(key)
    if (rb !== null && ra !== null) { fn(rb, ra); return }
    const rbAny = RB && RB[key] !== undefined; const raAny = RA && RA[key] !== undefined
    if (!rbAny && !raAny) return
    ok(`${key}: both sides captured`, false, { before: rb !== null, after: ra !== null, beforeError: RB && RB[key] && RB[key].error, afterError: RA && RA[key] && RA[key].error })
  }

  /* meta */
  ok('meta: Before = baseline 76860770 (clean); After = newer commit chain with #364; implementation paths clean at capture (docs/evidence may be dirty and are recorded; no dsh JS / engine.py / learn code dirty)', metaCtx.beforeRevision.startsWith('76860770') && /^[0-9a-f]{40}$/.test(metaCtx.afterRevision) && metaCtx.afterRevision !== metaCtx.beforeRevision && metaCtx.beforeWorktreeDirty.length === 0 && metaCtx.afterImplDirty.length === 0 && metaCtx.afterCommits.some((line) => /#364/.test(line)), { beforeRevision: metaCtx.beforeRevision, afterRevision: metaCtx.afterRevision, beforeWorktreeDirty: metaCtx.beforeWorktreeDirty, afterImplDirty: metaCtx.afterImplDirty, afterDocDirty: metaCtx.afterDocDirty, afterWorktreeDirty: metaCtx.afterWorktreeDirty, afterCommits: metaCtx.afterCommits })
  ok('meta: same kernel binary/version both sides (fresh baseline-source release build; sokonanoda 0.100.0; no Rust kernel change)', metaCtx.beforeKernelSha !== '' && metaCtx.beforeKernelSha === metaCtx.afterKernelSha && metaCtx.beforeKernelVersion === metaCtx.afterKernelVersion && metaCtx.beforeKernelVersion === 'sokonanoda 0.100.0', { beforeKernel: metaCtx.beforeKernel, afterKernel: metaCtx.afterKernel, beforeKernelSha: metaCtx.beforeKernelSha, afterKernelSha: metaCtx.afterKernelSha, beforeKernelVersion: metaCtx.beforeKernelVersion, afterKernelVersion: metaCtx.afterKernelVersion })
  ok('meta: real dsh 0.3.0-rc.2, node ' + metaCtx.node + ', ' + metaCtx.platform + ', 1440x1000 zh-CN light', metaCtx.dshVersion === '0.3.0-rc.2' && metaCtx.node === process.version && metaCtx.platform === `${process.platform}-${process.arch}`, { dshVersion: metaCtx.dshVersion, node: metaCtx.node, platform: metaCtx.platform })

  /* same seeds both sides */
  {
    const keys = SCENARIO_KEYS.filter((key) => (b(key) !== null || a(key) !== null))
    const diffs = keys.filter((key) => b(key) === null || a(key) === null || JSON.stringify(b(key).seedRaw) !== JSON.stringify(a(key).seedRaw))
    ok('seeds: identical seeded engine state both sides for every scenario (a, b, c, e; f after-only excluded from equality)', diffs.filter((k) => k !== 'f-stale-token').length === 0 && b('f-stale-token') === null && a('f-stale-token') !== null, { scenarios: keys, diffs })
  }

  /* a-old-submit */
  cp('a-old-submit', (rb, ra) => {
    const tb = turnOf(rb, 'old-submit'); const ta = turnOf(ra, 'old-submit')
    ok('a-old-submit: Before applies the old-card step on the latest stage 7 → stage 8 (body 8 = STEPS7 + intro a); After re-bases on the old stage-4 card → stage 5 (body 5 = STEPS4 + intro a); neither is the other', tb !== undefined && ta !== undefined && tb.state.proof_body_len === 8 && JSON.stringify(tb.state.proof_body) === JSON.stringify(STAGE8_BODY) && ta.state.proof_body_len === 5 && JSON.stringify(ta.state.proof_body) === JSON.stringify(STAGE5A_BODY) && tb.state.issued_proof === P && ta.state.issued_proof === P, { beforeBody: tb && tb.state.proof_body, afterBody: ta && ta.state.proof_body })
    ok('a-old-submit: Before old-card submit carries no token; After carries `@s=4#3b438605`; Before has no future/audit/badge, After saves the 7-step branch as proof_future + shows badges + restore button', tb !== undefined && ta !== undefined && !hayOf(tb).includes('@s=') && hayOf(ta).includes(`@${STAGE4_TOKEN}`) && tb.state.proof_future === null && ta.state.proof_future !== null && ta.state.proof_future.stage === 7 && JSON.stringify(ta.state.proof_future.body) === JSON.stringify(STEPS7) && tb.dom.badgeCount === 0 && ta.dom.badgeCount === 3 && restoreButtonsOf(tb.dom).length === 0 && restoreButtonsOf(ta.dom).length === 1 && !noteOf(tb).includes('旧卡') && noteOf(ta).startsWith('已回到第 4 步（旧卡）继续'), { before: { token: hayOf(tb).includes('@s='), future: tb && tb.state.proof_future, badges: tb && tb.dom.badgeCount, restore: tb && restoreButtonsOf(tb.dom).length, note: tb && noteOf(tb) }, after: { token: hayOf(ta).includes(`@${STAGE4_TOKEN}`), future: ta && ta.state.proof_future && ta.state.proof_future.stage, badges: ta && ta.dom.badgeCount, restore: ta && restoreButtonsOf(ta.dom).length, note: ta && noteOf(ta).slice(0, 80) } })
    ok('a-old-submit: only After records audit (cardState=old cardStage=4 currentStage=7 stateToken=s=4#3b438605 rewoundFrom=7) and a proof-card-state log line; both run the fast path only (0 model/translator)', tb !== undefined && ta !== undefined && auditAbsent(auditOf(tb)).length === 0 && proofCardStateLines(tb).length === 0 && auditExpected(auditOf(ta), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: 7 }).ok && proofCardStateLines(ta).length >= 1 && sideModelZero(rb) && sideModelZero(ra), { beforeAudit: tb && auditOf(tb), afterAudit: ta && auditOf(ta), beforeLog: tb && proofCardStateLines(tb), afterLog: ta && proofCardStateLines(ta), beforeMock: rb.mockCounts, afterMock: ra.mockCounts })
  })

  /* b-old-readonly */
  cp('b-old-readonly', (rb, ra) => {
    const hb = turnOf(rb, 'old-hint'); const ha = turnOf(ra, 'old-hint')
    ok('b-old-readonly hint: Before answers at the latest stage 7 (7 tactics, no old-card note, no token); After answers at the old-card base 4 (4 tactics, note suffix 按第 4 步旧卡…当前最新第 7 步…只读动作不改动进度, token @s=4#3b438605, hint-card badge old 4/7)', hb !== undefined && ha !== undefined && L(hb) !== null && L(hb).stage === 7 && sameSteps(L(hb), STEPS7) && !noteOf(hb).includes('按第 4 步旧卡') && !hayOf(hb).includes('@s=') && L(ha) !== null && L(ha).stage === 4 && sameSteps(L(ha), STEPS4) && noteOf(ha).includes('（按第 4 步旧卡；当前最新第 7 步；只读动作不改动进度）') && hayOf(ha).includes(`@${STAGE4_TOKEN}`) && oneBadge(ha.dom, { stage: 4, status: 'note' }, 'old', OLD_BADGE(4, 7)) && hb.dom.badgeCount === 0, { before: { stage: L(hb) && L(hb).stage, rows: L(hb) && L(hb).tacticRows, note: hb && noteOf(hb) }, after: { stage: L(ha) && L(ha).stage, rows: L(ha) && L(ha).tacticRows, note: ha && noteOf(ha), badges: ha && ha.dom.allBadges } })
    ok('b-old-readonly hint: both sides are read-only on the proof body (body STEPS7 unchanged, no pending/reject); only After stays byte-identical and records cardState=old audit + proof-card-state log', hb !== undefined && ha !== undefined && JSON.stringify(hb.state.proof_body) === JSON.stringify(STEPS7) && JSON.stringify(ha.state.proof_body) === JSON.stringify(STEPS7) && hb.state.proof_pending_suggestion === null && ha.state.proof_pending_suggestion === null && hb.state.proof_last_reject === null && ha.state.proof_last_reject === null && ha.stateUnchanged === true && auditExpected(auditOf(ha), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: null }).ok && proofCardStateLines(ha).length >= 1 && proofCardStateLines(hb).length === 0 && hb.mockCounts.model === 0 && hb.mockCounts.translator === 0 && ha.mockCounts.model === 0 && ha.mockCounts.translator === 0, { before: { body: hb && hb.state.proof_body, pending: hb && hb.state.proof_pending_suggestion, changedKeys: hb && hb.stateChangedKeys, fast: hb && auditOf(hb) }, after: { unchanged: ha && ha.stateUnchanged, body: ha && ha.state.proof_body, pending: ha && ha.state.proof_pending_suggestion, audit: ha && auditOf(ha), log: ha && proofCardStateLines(ha) }, mock: { before: rb.mockCounts, after: ra.mockCounts } })
    const fb = turnOf(rb, 'old-feedback'); const fa = turnOf(ra, 'old-feedback')
    ok('b-old-readonly feedback: Before = `阶段 4` + no @s + 60-char snippet (TAIL-364-MARK cut); After = `阶段 4，@s=4#3b438605` + 200-char snippet keeping TAIL-364-MARK; both go to the slow model (model>=1, translator 0, no new card, state untouched, draft kept)', fb !== undefined && fa !== undefined && rawOf(fb).startsWith(`反馈证明卡 bug（${P}，阶段 4）：`) && !hayOf(fb).includes('@s=') && !hayOf(fb).includes('TAIL-364-MARK') && hayOf(fb).includes(snippetOf(LONG_DRAFT, 60)) && rawOf(fa).startsWith(`反馈证明卡 bug（${P}，阶段 4，@${STAGE4_TOKEN}）：`) && hayOf(fa).includes('TAIL-364-MARK') && hayOf(fa).includes(snippetOf(LONG_DRAFT, 200)) && !hayOf(fa).includes(snippetOf(LONG_DRAFT, 60) + '；') && fb.mockCounts.model >= 1 && fa.mockCounts.model >= 1 && fb.mockCounts.translator === 0 && fa.mockCounts.translator === 0 && fb.newCard === false && fa.newCard === false && fb.stateUnchanged === true && fa.stateUnchanged === true && fb.newMockRequests.some((q) => q.lastUserText.includes(snippetOf(LONG_DRAFT, 60)) && !q.lastUserText.includes('TAIL-364-MARK')) && fa.newMockRequests.some((q) => q.lastUserText.includes('TAIL-364-MARK') && q.lastUserText.includes(snippetOf(LONG_DRAFT, 200))), { before: { raw: fb && rawOf(fb), mocked: fb && fb.newMockRequests.map((q) => q.lastUserText.slice(-120)), model: rb.mockCounts.model }, after: { raw: fa && rawOf(fa), mocked: fa && fa.newMockRequests.map((q) => q.lastUserText.slice(-120)), model: ra.mockCounts.model } })
    const ub = turnOf(rb, 'undo-token'); const ua = turnOf(ra, 'undo-token')
    ok('b-old-readonly undo `> P · 撤销一步 @s=4#3b438605`: Before does not parse it (slow model, state 7→7, no future, no fast event, no badge); After fast-rewinds on the old-card base 4 → 3 (7→3, body STEPS4[:3], future = 7-step branch, badges future)`', ub !== undefined && ua !== undefined && fastOf(ub).length === 0 && ub.mockCounts.model >= 1 && ub.stateUnchanged === true && ub.state.proof_body_len === 7 && JSON.stringify(ub.state.proof_body) === JSON.stringify(STEPS7) && ub.state.proof_future === null && ub.dom.badgeCount === 0 && ub.state.proof_body_len !== 3 && turnRule(ua, 'proof-rewind') && ua.state.proof_body_len === 3 && JSON.stringify(ua.state.proof_body) === JSON.stringify(STEPS4.slice(0, 3)) && ua.state.proof_future !== null && ua.state.proof_future.stage === 7 && JSON.stringify(ua.state.proof_future.body) === JSON.stringify(STEPS7) && auditExpected(auditOf(ua), { cardState: 'old', cardStage: 4, currentStage: 7, stateToken: STAGE4_TOKEN, rewoundFrom: 7 }).ok && proofCardStateLines(ua).length >= 1 && proofCardStateLines(ub).length === 0 && ua.dom.badgeCount === 5 && ua.mockCounts.model === 0 && ua.mockCounts.translator === 0, { before: { fast: ub && fastOf(ub), model: rb.mockCounts.model, body: ub && ub.state.proof_body, future: ub && ub.state.proof_future, changedKeys: ub && ub.stateChangedKeys }, after: { fast: ua && fastOf(ua), audit: ua && auditOf(ua), body: ua && ua.state.proof_body, future: ua && ua.state.proof_future && { stage: ua.state.proof_future.stage, body: ua.state.proof_future.body }, badges: ua && ua.dom.badgeCount, note: ua && noteOf(ua) } })
  })

  /* c-future-restore */
  cp('c-future-restore', (rb, ra) => {
    const tb = turnOf(rb, 'future-submit'); const ta = turnOf(ra, 'future-submit')
    ok('c-future-restore: Before old stage-7 card submit applies on the latest state (stage 8 → 9 accepted or rejected at 8), no restore button; After resolves it as a future branch (cardState=future, cardStage=7, currentStage=5) and does NOT write (stage stays 5, future stays 7), returns current card + future note + 【恢复第 7 步】', tb !== undefined && ta !== undefined && tb.dom.badgeCount === 0 && restoreButtonsOf(tb.dom).length === 0 && tb.state.proof_future === null && tb.state.proof_body_len !== 5 && ta.stateUnchanged === true && ta.state.proof_body_len === 5 && JSON.stringify(ta.state.proof_body) === JSON.stringify(STAGE5A_BODY) && ta.state.proof_future !== null && ta.state.proof_future.stage === 7 && restoreButtonsOf(ta.dom).length === 2 && restoreButtonsOf(ta.dom).every((b) => b.label === '恢复第 7 步') && restoreButtonsOf(ta.dom)[restoreButtonsOf(ta.dom).length - 1].fence === ta.dom.fenceCount - 1 && noteOf(ta).includes('这张卡是保留的第 7 步后续分支，当前在第 5 步') && auditExpected(auditOf(ta), { cardState: 'future', cardStage: 7, currentStage: 5, stateToken: STAGE7_TOKEN, rewoundFrom: null }).ok && ta.newServerLog.proofTries.length === 0 && auditAbsent(auditOf(tb)).length === 0, { before: { body: tb && tb.state.proof_body, stage: L(tb) && L(tb).stage, reject: tb && tb.state.proof_last_reject, badges: tb && tb.dom.badgeCount, restore: tb && restoreButtonsOf(tb.dom).length, note: tb && noteOf(tb) }, after: { unchanged: ta && ta.stateUnchanged, body: ta && ta.state.proof_body, future: ta && ta.state.proof_future && ta.state.proof_future.stage, restore: ta && restoreButtonsOf(ta.dom), note: ta && noteOf(ta), audit: ta && auditOf(ta) } })
    const rb2 = a('c-future-restore') ? turnOf(a('c-future-restore'), 'restore') : undefined
    ok('c-future-restore: After restore click → state stage 7, proof_body == old STEPS7, future = stage-5 branch (STEPS4 + intro a); Before never runs a restore click (no future concept)', rb2 !== undefined && rb2.state.proof_body_len === 7 && JSON.stringify(rb2.state.proof_body) === JSON.stringify(STEPS7) && rb2.state.proof_future !== null && rb2.state.proof_future.stage === 5 && JSON.stringify(rb2.state.proof_future.body) === JSON.stringify(STAGE5A_BODY) && rawOf(rb2) === `${P} · 恢复后续 @${STAGE5A_TOKEN}` && rb.stepOrder.indexOf('restore') === -1, { after: { body: rb2 && rb2.state.proof_body, future: rb2 && rb2.state.proof_future, raw: rb2 && rawOf(rb2), note: rb2 && noteOf(rb2) }, beforeSteps: rb.stepOrder })
  })

  /* e-legacy */
  cp('e-legacy', (rb, ra) => {
    const tb = turnOf(rb, 'legacy'); const ta = turnOf(ra, 'legacy')
    const rnb = turnOf(rb, 'restore-nofuture'); const rna = turnOf(ra, 'restore-nofuture')
    ok('e-legacy restore-nofuture (no preserved branch): Before does not know the verb → slow model reply (fast=0, model>=1, generic text, no card, state 8→8); After → fast `proof-restore-future` 200 open stage-8 card + sanitized note (no Command failed/python3/abs path), state 8→8 byte-identical, no proof-try, 0 model/translator, badge count 4', rnb !== undefined && rna !== undefined && fastOf(rnb).length === 0 && rnb.mockCounts.model >= 1 && leadOf(rnb).includes(norm(MOCK_MODEL_REPLY)) && rnb.stateUnchanged === true && rnb.newCard === false && rnb.dom.badgeCount === 0 && rnb.state.proof_body_len === 8 && turnRule(rna, 'proof-restore-future') && rna.stateUnchanged === true && rna.state.proof_body_len === 8 && JSON.stringify(rna.state.proof_body) === JSON.stringify(STAGE8_BODY) && rna.newServerLog.proofTries.length === 0 && sideModelZero(ra) && noteOf(rna) === '恢复后续没有执行（没有可恢复的保留分支（可能已被新的操作覆盖））；当前状态未改动。' && !/Command failed|python3|\/private\/tmp|\/Users\/|Traceback|\.py\b/.test(noteOf(rna) + ' ' + fullOf(rna)) && L(rna) !== null && L(rna).stage === 8 && L(rna).statusData === 'open' && rna.dom.badgeCount === 4 && restoreButtonsOf(rna.dom).length === 0 && auditExpected(auditOf(rna), { cardState: 'current', cardStage: 8, currentStage: 8, stateToken: STAGE8_TOKEN, rewoundFrom: null }).ok, { before: { fast: rnb && fastOf(rnb), model: rb.mockCounts.model, lead: rnb && leadOf(rnb).slice(0, 80), unchanged: rnb && rnb.stateUnchanged, newCard: rnb && rnb.newCard, badges: rnb && rnb.dom.badgeCount }, after: { rule: rna && fastRuleOf(rna), unchanged: rna && rna.stateUnchanged, note: rna && noteOf(rna), stage: L(rna) && L(rna).stage, status: L(rna) && L(rna).statusData, badges: rna && rna.dom.badgeCount, audit: rna && auditOf(rna), proofTries: rna && rna.newServerLog.proofTries, mock: ra.mockCounts } })
    ok('e-legacy: both sides apply the hand-typed no-token tag at the current stage 7 → stage 8, body = STEPS7 + intro a (no re-base); Before has no audit fields, After = {cardState:legacy, currentStage:7} (no cardStage/stateToken/rewoundFrom) + visible legacy stateNotice + log cardState=legacy reason=legacy', tb !== undefined && ta !== undefined && tb.state.proof_body_len === 8 && ta.state.proof_body_len === 8 && JSON.stringify(tb.state.proof_body) === JSON.stringify(STAGE8_BODY) && JSON.stringify(ta.state.proof_body) === JSON.stringify(STAGE8_BODY) && tb.state.proof_future === null && ta.state.proof_future === null && rawOf(tb) === `${P} · 提交这一步 intro a` && rawOf(ta) === `${P} · 提交这一步 intro a` && !hayOf(tb).includes('@s=') && !hayOf(ta).includes('@s=') && auditAbsent(auditOf(tb)).length === 0 && auditOf(ta).cardState === 'legacy' && auditOf(ta).currentStage === 7 && auditOf(ta).cardStage === undefined && auditOf(ta).stateToken === undefined && auditOf(ta).rewoundFrom === undefined && topAudit(ta).currentStage === 7 && topAudit(ta).cardStage === undefined && topAudit(ta).stateToken === undefined && turnOf(ra, 'legacy') !== undefined && L(turnOf(ra, 'legacy')).stateNoticeText === '未带卡片 state，已按当前第 7 步处理；从旧卡操作请点卡片上的按钮。' && proofCardStateLines(turnOf(ra, 'legacy')).some((line) => logHasState(line, { state: 'legacy', current: 7, token: '-', rewoundFrom: '-' }) && line.includes('reason=legacy')) && tb.dom.badgeCount === 0 && ta.dom.badgeCount === 4 && oneBadge(ta.dom, { stage: 7, status: 'open' }, 'old', OLD_BADGE(7, 8)), { before: { body: tb && tb.state.proof_body, audit: tb && auditOf(tb), badges: tb && tb.dom.badgeCount }, after: { body: ta && ta.state.proof_body, audit: ta && auditOf(ta), badges: ta && ta.dom.allBadges } })
  })

  /* cross-scenario invariants */
  {
    const beforeScenarios = ['a-old-submit', 'b-old-readonly', 'c-future-restore', 'e-legacy'].map((k) => b(k)).filter((x) => x !== null)
    const afterScenarios = ['a-old-submit', 'b-old-readonly', 'c-future-restore', 'e-legacy', 'f-stale-token'].map((k) => a(k)).filter((x) => x !== null)
    if (beforeScenarios.length > 0) {
      const cardActions = []
      for (const r of beforeScenarios) {
        for (const name of r.stepOrder) {
          const t = r.turns[name]
          if (['card-submit', 'card-click', 'card-feedback'].includes(t.kind)) cardActions.push({ scenario: r.key, step: name, raw: rawOf(t), hasToken: hayOf(t).includes('@s=') })
        }
      }
      ok('cross-before: every Before card-generated action (submit/click/feedback) sends NO `@s=` token; no scenario has any badge, restore button or proof-card-state log', cardActions.length >= 8 && cardActions.every((x) => x.hasToken === false) && beforeScenarios.every((r) => r.finalState && r.finalState.proof_future === null && r.fastEventsAll.every((e) => e.cardStage === undefined && e.stateToken === undefined && e.currentStage === undefined) && r.decisionsAll.every((e) => !e.proof || (e.proof.cardState === undefined && e.proof.stateToken === undefined && e.proof.cardStage === undefined && e.proof.currentStage === undefined && e.proof.rewoundFrom === undefined))), { actions: cardActions.map((x) => `${x.scenario}/${x.step}`), count: cardActions.length, allBadgeCounts: beforeScenarios.map((r) => ({ key: r.key, maxBadges: Math.max(0, ...Object.values(r.turns).map((t) => (t.dom ? t.dom.badgeCount : 0))) })), fastProofs: beforeScenarios.flatMap((r) => r.fastEventsAll.map((e) => ({ key: r.key, rule: e.rule, proof: e.proof }))) })
    }
    if (afterScenarios.length > 0) {
      const cardActions = []
      for (const r of afterScenarios) {
        for (const name of r.stepOrder) {
          const t = r.turns[name]
          if (['card-submit', 'card-click', 'card-feedback'].includes(t.kind)) cardActions.push({ scenario: r.key, step: name, raw: rawOf(t), hasToken: hayOf(t).includes('@s=') })
        }
      }
      ok('cross-after: every After card-generated action (submit/click/feedback, incl. old-card actions) sends `@s=<card stage>#<hash>`; the hand-typed legacy tag (e-legacy/legacy, send) is the only After proof action without a token', cardActions.length >= 8 && cardActions.every((x) => x.hasToken === true) && !hayOf(turnOf(a('e-legacy'), 'legacy')).includes('@s=') && afterScenarios.every((r) => r.finalState !== null), { actions: cardActions.map((x) => ({ scenario: x.scenario, step: x.step, hasToken: x.hasToken })), count: cardActions.length })
      const auditRows = []
      for (const r of afterScenarios) {
        for (const e of r.fastEventsAll) {
          auditRows.push({ key: r.key, rule: e.rule, top: { cardStage: e.cardStage, stateToken: e.stateToken, currentStage: e.currentStage }, proof: e.proof ? { cardState: e.proof.cardState, cardStage: e.proof.cardStage, currentStage: e.proof.currentStage, stateToken: e.proof.stateToken, rewoundFrom: e.proof.rewoundFrom } : null })
        }
      }
      const tokenRows = auditRows.filter((x) => x.proof && x.proof.cardState !== undefined && x.proof.cardState !== 'legacy')
      const legacyRows = auditRows.filter((x) => x.proof && x.proof.cardState === 'legacy')
      ok('cross-after: decisions fast rows carry the #364 audit — every token-bearing proof row has top-level cardStage/stateToken/currentStage + proof.cardState/cardStage/currentStage; legacy rows have proof.cardState=legacy + currentStage and no cardStage/stateToken; plain 回到证明 (intent) only logs cardState=command', tokenRows.length >= 12 && tokenRows.every((x) => x.top.cardStage !== undefined && x.top.stateToken !== undefined && x.top.currentStage !== undefined && x.proof.cardState !== undefined && x.proof.cardStage === x.top.cardStage && x.proof.stateToken === x.top.stateToken && x.proof.currentStage === x.top.currentStage) && legacyRows.length === 1 && legacyRows[0].proof.currentStage === 7 && legacyRows[0].top.currentStage === 7 && legacyRows[0].top.cardStage === undefined && legacyRows[0].top.stateToken === undefined && legacyRows[0].proof.cardStage === undefined && legacyRows[0].proof.stateToken === undefined && proofCardStateLines(turnOf(a('a-old-submit'), 'resume')).some((line) => line.includes('cardState=command') && line.includes('stateToken=-') && line.includes('currentStage=4')) && a('a-old-submit').turns.resume.fastEvents.every((e) => e.cardState === undefined && e.cardStage === undefined && e.stateToken === undefined), { tokenRows: tokenRows.length, legacyRows, rows: auditRows })
    }
  }
}

/* ------------------------------------------------------------------- main */
const browser = launchChrome()
let ws = null
let currentInfo = null
const results = {}
const capturedSides = []
try {
  ws = await connectChrome()
  const d = makeDriver(ws)
  await d.send('Page.enable')
  await d.send('Runtime.enable')
  await d.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })

  for (const side of sides) {
    const sideResults = {}
    const portOffset = side === 'before' ? 0 : 10
    for (let index = 0; index < SCENARIOS.length; index += 1) {
      const base = SCENARIOS[index]
      if (!scenarioForSide(base, side) || !keyMatches(base.key, side)) continue
      const sc = {
        key: base.key,
        steps: base.steps,
        side,
        id: `${side}-${base.key}`,
        port: PORT_BASE + portOffset + index,
        mockPort: MOCK_PORT_BASE + portOffset + index,
        kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
        worktree: side === 'before' ? BEFORE_WT : REPO,
        revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
        kernelVersion: kernelVersion(side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL),
        kernelSha: sha256File(side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL),
      }
      process.stdout.write(`\n=== ${sc.id} (worktree ${sc.worktree}, port ${sc.port}, mock ${sc.mockPort}, rev ${sc.revision.slice(0, 8)}, kernel ${sc.kernelVersion} ${sc.kernelSha.slice(0, 10)}) ===\n`)
      const startedAt = Date.now()
      try {
        currentInfo = await startScenario(sc)
        currentInfo.startedAt = startedAt
        sideResults[base.key] = await captureScenario(d, sc, currentInfo)
        const r = sideResults[base.key]
        console.log(`  done ${Date.now() - startedAt}ms · proofId=${r.proofId || '-'} · mock=${JSON.stringify(r.mockCounts)} · fast=${r.fastEventsAll.map((e) => e.rule).join(',') || '-'} · stage=${r.finalState.proof_body_len} future=${r.finalState.proof_future ? r.finalState.proof_future.stage : '-'}`)
      } catch (error) {
        sideResults[base.key] = { key: base.key, side, error: String((error && error.stack) || error) }
        console.log('  ERROR ' + String((error && error.message) || error))
      } finally {
        await stopScenario(currentInfo)
        currentInfo = null
      }
    }
    results[side] = sideResults
    capturedSides.push(side)
  }

  /* Final meta (the script only writes report files; runtime code must be
   * committed before the After capture for clean evidence). */
  const FINAL_BEFORE_DIRTY = dirtyPaths(BEFORE_WT)
  const FINAL_AFTER_DIRTY = dirtyPaths(REPO)
  const isReportPath = (file) => file === REPORT_REL || file.startsWith(REPORT_REL + '/')
  const FINAL_AFTER_REPORT_DIRTY = FINAL_AFTER_DIRTY.filter(isReportPath)
  const FINAL_AFTER_RUNTIME_DIRTY = FINAL_AFTER_DIRTY.filter((file) => !isReportPath(file))
  const FINAL_AFTER_CODE_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter((file) => /^(dsh\/|courses\/|learn\/)/.test(file))
  /* Implementation paths only (JS/engine/learn code; docs + reports + evidence excluded):
   * docs-scribe may still be writing docs/README/STATUS while the After capture runs. */
  const isImplPath = (file) => /^dsh\/plugins\/sokonanoda-dsh\/(client\.js|index\.js|lib\/[^/]+\.mjs|test\/[^/]+\.(?:mjs|cjs))$/.test(file)
    || /^courses\/set-theory\/knowledge\/engine\.py$/.test(file)
    || /^learn\/[^/]+\.py$/.test(file)
  const FINAL_AFTER_IMPL_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter(isImplPath)
  const FINAL_AFTER_DOC_DIRTY = FINAL_AFTER_RUNTIME_DIRTY.filter((file) => !isImplPath(file))
  const beforeKernelSha = sha256File(BEFORE_KERNEL)
  const afterKernelSha = sha256File(AFTER_KERNEL)
  const beforeKernelVersion = kernelVersion(BEFORE_KERNEL)
  const afterKernelVersion = kernelVersion(AFTER_KERNEL)
  const dshVersion = (() => { try { return execFileSync(DSH_BIN, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim() } catch { return 'unknown' } })()
  const meta = {
    capturedAt: new Date().toISOString(),
    issue: '#364',
    issueUrl: 'https://github.com/ColorlessBoy/sokonanoda-lang/issues/364',
    harness: 'reports/2026-12-28-proof-card-state/capture.mjs',
    sideEnv: SIDE_LABEL,
    dshVersion,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    afterCommits: AFTER_COMMITS,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterDirtyAtStart: AFTER_DIRTY_AT_START,
    afterWorktreeDirty: FINAL_AFTER_DIRTY,
    afterReportDirty: FINAL_AFTER_REPORT_DIRTY,
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
    afterImplDirty: FINAL_AFTER_IMPL_DIRTY,
    afterDocDirty: FINAL_AFTER_DOC_DIRTY,
    worktrees: { before: BEFORE_WT, after: REPO },
    beforeKernel: BEFORE_KERNEL,
    afterKernel: AFTER_KERNEL,
    beforeKernelVersion,
    afterKernelVersion,
    beforeKernelSha,
    afterKernelSha,
    viewport: VIEWPORT,
    locale: LOCALE,
    theme: THEME,
    fixtures: {
      issue: 'proof-card actions carry state/stage; old cards re-base with recoverable future; future cards no-write; stale tokens no-write; legacy tags current-stage; feedback carries stage + token + 200-char recent input; old-card badge',
      proofId: P,
      steps4: STEPS4,
      steps7: STEPS7,
      stepB: STEP_B,
      stepC: STEP_C,
      futureStep: STEP_FUTURE,
      tokens: { stage4: STAGE4_TOKEN, stage5A: STAGE5A_TOKEN, stage5B: STAGE5B_TOKEN, stage5C: STAGE5C_TOKEN, stage6: STAGE6_TOKEN, stage7: STAGE7_TOKEN },
      seed: 'version 1; order_mode sequential; issued_qid null; issued_at null; history []; flow {served:0,lastExercise:0}; issued_proof=P; proof_body=STEPS4; proof_stage {}; proof_done {}; proof_skipped []; skipped []; last_card proof; last_decision null; calibration {step:0,done:false}; taught {}; proof_future null',
      feedbackDraft: LONG_DRAFT,
      feedbackSnippet60: snippetOf(LONG_DRAFT, 60),
      feedbackSnippet200: snippetOf(LONG_DRAFT, 200),
      badge: '旧卡 · 第 S 步（当前第 C 步） (data-proof-state-badge, data-proof-card-state=old|future)',
      mock: { translator: MOCK_TRANSLATOR_REPLY, title: MOCK_TITLE_REPLY, slowModelReply: MOCK_MODEL_REPLY, slowModelDelayMs: MOCK_SLOW_DELAY_MS },
    },
  }
  const metaCtx = {
    beforeRevision: BEFORE_REV_RESOLVED,
    afterRevision: AFTER_REV_RESOLVED,
    afterCommits: AFTER_COMMITS,
    beforeWorktreeDirty: FINAL_BEFORE_DIRTY,
    afterWorktreeDirty: FINAL_AFTER_DIRTY,
    afterRuntimeDirty: FINAL_AFTER_RUNTIME_DIRTY,
    afterCodeDirty: FINAL_AFTER_CODE_DIRTY,
    afterImplDirty: FINAL_AFTER_IMPL_DIRTY,
    afterDocDirty: FINAL_AFTER_DOC_DIRTY,
    beforeKernelSha,
    afterKernelSha,
    beforeKernelVersion,
    afterKernelVersion,
    dshVersion,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
  }

  /* If only After was captured in this process, the Before side is loaded from
   * the saved before-verify.json (same baseline 76860770, same script/seed) so
   * the compare checks still run and land in both files. */
  let beforeLoaded = null
  if (!capturedSides.includes('before') && capturedSides.includes('after')) {
    const saved = readJson(path.join(DIR, 'before-verify.json'), null)
    if (saved !== null && typeof saved === 'object' && saved.side === 'before' && saved.results !== null && typeof saved.results === 'object'
      && saved.beforeRevision === BEFORE_REV_RESOLVED && saved.beforeKernelSha === beforeKernelSha) {
      beforeLoaded = saved
      results.before = saved.results
      metaCtx.beforeRevision = saved.beforeRevision
      metaCtx.beforeWorktreeDirty = Array.isArray(saved.beforeWorktreeDirty) ? saved.beforeWorktreeDirty : []
    } else {
      console.log('WARN: no saved before-verify.json matching baseline/kernel — compare checks skipped')
    }
  }
  for (const side of capturedSides) runSideChecks(side, results[side])
  if (capturedSides.includes('before') && capturedSides.includes('after')) {
    runCompareChecks(results.before, results.after, metaCtx)
  } else if (beforeLoaded !== null) {
    runCompareChecks(results.before, results.after, metaCtx)
  }

  /* --------------------------------------------------------- verify JSONs */
  const sideOf = (label) => label.split('-')[0]
  const allChecks = Object.fromEntries([...checks.keys()].map((label) => [label, checks.get(label).ok === true]))
  const payloadFor = (side) => {
    const sideResults = Object.fromEntries(Object.entries(results[side] || {}))
    return {
      ...meta,
      side,
      revision: side === 'before' ? BEFORE_REV_RESOLVED : AFTER_REV_RESOLVED,
      kernel: side === 'before' ? BEFORE_KERNEL : AFTER_KERNEL,
      kernelVersion: side === 'before' ? beforeKernelVersion : afterKernelVersion,
      results: sideResults,
      checks: Object.fromEntries(Object.entries(allChecks).filter(([label]) => sideOf(label) === side || label.startsWith('compare'))),
      failures: failures.filter((item) => item.startsWith(side + '-') || item.startsWith('compare-')),
    }
  }
  const compareChecks = Object.fromEntries(Object.entries(allChecks).filter(([label]) => label.startsWith('compare-')))
  const compareFailures = failures.filter((item) => item.startsWith('compare-'))
  for (const side of capturedSides) {
    const payload = payloadFor(side)
    if (beforeLoaded !== null) {
      payload.harnessMode = 'after-run + compare-against-saved-before'
      payload.beforeCapturedAt = beforeLoaded.capturedAt
      payload.compareComputedAt = new Date().toISOString()
    }
    fs.writeFileSync(path.join(DIR, `${side}-verify.json`), JSON.stringify(payload, null, 2) + '\n', 'utf8')
  }
  if (beforeLoaded !== null) {
    const baseBeforeChecks = Object.fromEntries(Object.entries(beforeLoaded.checks || {}).filter(([label]) => !label.startsWith('compare-')))
    const baseBeforeFailures = (Array.isArray(beforeLoaded.failures) ? beforeLoaded.failures : []).filter((item) => !String(item).startsWith('compare-'))
    const merged = Object.assign({}, beforeLoaded, {
      checks: Object.assign({}, baseBeforeChecks, compareChecks),
      failures: [...baseBeforeFailures, ...compareFailures],
      harnessMode: 'before-run + compare-against-after-run',
      afterRevision: AFTER_REV_RESOLVED,
      afterCommits: AFTER_COMMITS,
      afterCapturedAt: meta.capturedAt,
      afterImplDirty: FINAL_AFTER_IMPL_DIRTY,
      afterDocDirty: FINAL_AFTER_DOC_DIRTY,
      compareComputedAt: new Date().toISOString(),
    })
    fs.writeFileSync(path.join(DIR, 'before-verify.json'), JSON.stringify(merged, null, 2) + '\n', 'utf8')
  }

  /* ------------------------------------------------------------- printing */
  for (const [label, entry] of checks) {
    const failed = entry.ok !== true
    console.log(`${failed ? '✗' : '✓'} ${label}${failed ? ' :: ' + entry.fails.map((item) => JSON.stringify(item)).join('; ') : ''}`)
  }
  console.log(`\nBefore revision: ${BEFORE_REV_RESOLVED}  (worktree ${BEFORE_WT}; kernel ${BEFORE_KERNEL} ${beforeKernelVersion} sha ${beforeKernelSha.slice(0, 12)})`)
  console.log(`After  revision: ${AFTER_REV_RESOLVED}  (worktree ${REPO}; kernel ${AFTER_KERNEL} ${afterKernelVersion} sha ${afterKernelSha.slice(0, 12)})`)
  if (AFTER_COMMITS.length > 0) console.log(`After commits since baseline: ${AFTER_COMMITS.join(' | ')}`)
  if (FINAL_BEFORE_DIRTY.length > 0) console.log(`Before worktree dirty (${FINAL_BEFORE_DIRTY.length}): ${FINAL_BEFORE_DIRTY.join(', ')}`)
  if (FINAL_AFTER_DIRTY.length > 0) console.log(`After worktree dirty (${FINAL_AFTER_DIRTY.length}): ${FINAL_AFTER_DIRTY.join(', ')}`)
  if (FINAL_AFTER_RUNTIME_DIRTY.length > 0) console.log(`After runtime dirty (${FINAL_AFTER_RUNTIME_DIRTY.length}): ${FINAL_AFTER_RUNTIME_DIRTY.join(', ')}`)
  console.log(`${failures.length === 0 ? 'ALL CHECKS PASSED' : failures.length + ' CHECK(S) FAILED'}`)
  for (const side of capturedSides) {
    for (const [key, r] of Object.entries(results[side] || {})) {
      if (r && typeof r.error === 'string') {
        console.log(`- ${side}-${key}: ERROR ${r.error.split('\n')[0]}`)
        continue
      }
      const last = lastTurnOf(r)
      console.log(`- ${side}-${key}: card=${last && last.lastFence ? last.lastFence.kind + ':' + last.lastFence.stage : '(none)'} · fast=${r.fastEventsAll.map((e) => e.rule).join(',') || '-'} · mock=${JSON.stringify(r.mockCounts)} · state(stage=${r.finalState.proof_body_len}, future=${r.finalState.proof_future ? r.finalState.proof_future.stage : '-'}, status=${r.finalState.proof_last_reject ? 'reject' : 'ok'})`)
    }
  }
  if (failures.length > 0) process.exitCode = 1
} finally {
  try { if (ws !== null) ws.close() } catch { /* gone */ }
  try { if (currentInfo !== null) await stopScenario(currentInfo) } catch { /* best effort */ }
  try { browser.kill('SIGKILL') } catch { /* gone */ }
  await sleep(700)
  /* make sure our headless Chrome (CDP port) and any leftover dsh web on our
   * ports are gone — only processes bound to this run's ports. */
  try { execFileSync('pkill', ['-f', `remote-debugging-port=${CDP_PORT}`], { stdio: 'ignore' }) } catch { /* none */ }
}
