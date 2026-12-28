/**
 * Run both guards of `sokonanoda-dsh` and exit non-zero when either fails.
 *
 *   node test/run.mjs
 *
 * 套件之间彼此隔离（各自 mkdtemp 的 SOKO_DSH_DATA / 临时目录，端口一律 listen(0)），
 * 所以默认 **2 路并行**：真实内核（尤其 CI 的 debug 构建）下顺序跑 10 个文件约 10 分钟，
 * 会把 `gates-fast` 的 DSH step（`timeout-minutes: 10`）顶到超时（#364，run 52232928255：
 * 全部 `# fail 0`、preflight 4/4 跑完才被杀）；2 路并行后 CI 墙钟约 5–6 分钟。
 * 每个文件仍各自是独立进程（`node <file>`），输出按完成顺序整块打印（块首 `== label (file)`）。
 * `SOKO_TEST_JOBS=1` 可退回顺序执行（仍按完成顺序打印；调试单文件时直接 `node <file>` 更直接）。
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const TEST_DIR = dirname(fileURLToPath(import.meta.url))
const entries = [
  ['host', join(TEST_DIR, 'host.test.mjs')],
  ['client smoke', join(TEST_DIR, 'client.smoke.cjs')],
  ['proof', join(TEST_DIR, 'proof.test.mjs')],
  ['proof-state', join(TEST_DIR, 'proof-state.test.mjs')],
  ['proof-card-state', join(TEST_DIR, 'proof-card-state.test.mjs')],
  ['proof-next', join(TEST_DIR, 'proof-next.test.mjs')],
  ['proof-intent', join(TEST_DIR, 'proof-intent.test.mjs')],
  ['proof-smart', join(TEST_DIR, 'proof-smart.test.mjs')],
  ['proof-multi-tactic', join(TEST_DIR, 'proof-multi-tactic.test.mjs')],
  ['answer-qid', join(TEST_DIR, 'answer-qid.test.mjs')],
  ['preflight', join(TEST_DIR, 'preflight.test.mjs')],
]

const requested = Number.parseInt(process.env.SOKO_TEST_JOBS ?? '2', 10)
const jobs = Number.isFinite(requested) ? Math.min(Math.max(1, requested), entries.length) : 2

function runOne([label, file]) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (err) => {
      resolve({ label, file, code: 1, signal: null, stdout, stderr: stderr + String(err && err.stack || err) + '\n' })
    })
    child.on('close', (code, signal) => {
      resolve({ label, file, code: code ?? 1, signal, stdout, stderr })
    })
  })
}

let failed = false
let next = 0
async function worker() {
  while (next < entries.length) {
    const entry = entries[next++]
    const run = await runOne(entry)
    // Print each file's whole block once it finishes; the header keeps blocks attributable
    // even when files complete out of the listed order.
    process.stdout.write('== ' + run.label + ' (' + run.file + ')\n')
    if (run.stdout) process.stdout.write(run.stdout)
    if (run.stderr) process.stderr.write(run.stderr)
    if (run.code !== 0) {
      failed = true
      const why = run.signal ? 'signal ' + run.signal : 'code ' + run.code
      process.stderr.write('-- ' + run.label + ' exited with ' + why + '\n')
    }
  }
}

await Promise.all(Array.from({ length: jobs }, () => worker()))
if (failed) process.exitCode = 1
