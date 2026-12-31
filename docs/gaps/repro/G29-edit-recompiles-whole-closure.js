// G-29：编辑项目文件后整条 import 闭包从零重编（缓存帮不上）。
//
// 退出码：0 = 缺口仍在 · 1 = 已修 · 2 = 环境/形状异常（docs/gaps/README.md）。
//
// 判据是结构计数：改一行后的 `LSP_TRACE compile` 行里 `modules=` 必须小于冷开的
// （`edit.modules < cold.modules`）。冷开必须是真冷编译，脚本因此固定
// `SOKONANODA_NO_PROJECT_ARTIFACTS=1`；`modules=0` 视作量具不成立并报 exit 2。
// 改一行与冷开的墙钟比值只打印作报告，不参与判红（旧 0.35 门槛与实测模型不符；
// 推导见 docs/gaps/ledger.jsonl 的 G-29 与 docs/design/declaration-incremental.md）。
const { spawn } = require('node:child_process')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const ROOT = path.join(__dirname, '..', '..', '..')
const SOKO = path.join(ROOT, 'scripts', 'soko')
const ENTRY = path.join(ROOT, 'courses/set-theory/units/I.3/unit08-images-preimages.sokonanoda')

function startLsp(env) {
  const child = spawn(process.execPath, [SOKO, 'lsp'], { stdio: ['pipe', 'pipe', 'pipe'], env })
  let buf = Buffer.alloc(0)
  let err = ''
  const queue = []
  child.stderr.on('data', (chunk) => {
    err += chunk.toString()
  })
  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    for (;;) {
      const sep = buf.indexOf('\r\n\r\n')
      if (sep < 0) return
      const m = /Content-Length: (\d+)/i.exec(buf.slice(0, sep).toString())
      if (!m) return
      const len = Number(m[1])
      if (buf.length < sep + 4 + len) return
      queue.push(JSON.parse(buf.slice(sep + 4, sep + 4 + len).toString()))
      buf = buf.slice(sep + 4 + len)
    }
  })
  const send = (msg) =>
    child.stdin.write(`Content-Length: ${Buffer.byteLength(JSON.stringify(msg))}\r\n\r\n${JSON.stringify(msg)}`)
  const wait = (pred) =>
    new Promise((resolve) => {
      const tick = () => {
        const i = queue.findIndex(pred)
        if (i >= 0) return resolve(queue.splice(i, 1)[0])
        setTimeout(tick, 1)
      }
      tick()
    })
  return { child, send, wait, stderr: () => err }
}

;(async () => {
  if (!fs.existsSync(ENTRY)) {
    console.error(`   → 找不到 ${ENTRY}`)
    process.exit(2)
  }
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g29-'))
  const env = {
    ...process.env,
    SOKONANODA_CACHE_DIR: cacheDir,
    SOKO_LSP_TRACE: '1',
    // **判据的分母必须是真冷编译**（见文件头 2026-10-07 那条）：与 gap.py 的中性环境一致。
    SOKONANODA_NO_PROJECT_ARTIFACTS: '1',
  }
  delete env.SOKONANODA_BIN
  delete env.SOKONANODA_LSP_BIN

  const lsp = startLsp(env)
  // trace 行写 stderr、诊断写 stdout，两条管道无顺序保证；按版本号有界等待完整行
  // 到齐后再结束子进程（同 G25 探针 2026-10-15 的修法）。
  const parse = (line) => {
    if (!line) return undefined
    const m = / v(\d+) (\d+)ms publish=(\d+) modules=(\d+) by=(\d+) infer=(\d+)\/(\d+) prefix=(\d+)/.exec(line)
    return m
      ? { version: Number(m[1]), ms: Number(m[2]), publish: Number(m[3]), modules: Number(m[4]), by: Number(m[5]), inferMiss: Number(m[6]), inferCalls: Number(m[7]), prefixRuns: Number(m[8]) }
      : undefined
  }
  const traceOf = (version) =>
    parse(
      lsp
        .stderr()
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.startsWith('LSP_TRACE compile') && new RegExp(` v${version} \\d+ms `).test(l)),
    )
  const waitForTrace = async (version, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const row = traceOf(version)
      if (row) return row
      if (Date.now() >= deadline) return undefined
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  let text = fs.readFileSync(ENTRY, 'utf8')
  const needle = 'demo_mem_image'
  if (!text.includes(needle)) {
    console.error(`   → 夹具前提不成立：unit08 里没有 ${needle}`)
    process.exit(2)
  }

  lsp.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { processId: null, rootUri: 'file://' + ROOT, capabilities: {} } })
  await lsp.wait((m) => m.id === 1)
  lsp.send({ jsonrpc: '2.0', method: 'initialized', params: {} })

  const t0 = Date.now()
  lsp.send({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: 'file://' + ENTRY, languageId: 'sokonanoda', version: 1, text } } })
  await lsp.wait((m) => m.method === 'textDocument/publishDiagnostics' && m.params.version === 1)
  const cold = Date.now() - t0
  const coldRow = await waitForTrace(1)

  // 第二次打开（同缓存）应当是毫秒级——缓存对**打开**是有效的。
  lsp.send({ jsonrpc: '2.0', method: 'textDocument/didClose', params: { textDocument: { uri: 'file://' + ENTRY } } })
  const t1 = Date.now()
  lsp.send({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: 'file://' + ENTRY, languageId: 'sokonanoda', version: 2, text } } })
  await lsp.wait((m) => m.method === 'textDocument/publishDiagnostics' && m.params.version === 2)
  const warmOpen = Date.now() - t1

  // **改一行**（真存在的标识符）。
  const edited = text.replace(needle, needle + '_x')
  const t2 = Date.now()
  lsp.send({ jsonrpc: '2.0', method: 'textDocument/didChange', params: { textDocument: { uri: 'file://' + ENTRY, version: 3 }, contentChanges: [{ text: edited }] } })
  await lsp.wait((m) => m.method === 'textDocument/publishDiagnostics' && m.params.version === 3)
  const edit = Date.now() - t2
  const editRow = await waitForTrace(3)
  lsp.child.kill()

  const warmRow = traceOf(2)

  console.log('== unit08（4 个 import）：打开 / 热开 / **改一行** ==')
  console.log(`   冷开 = ${cold}ms${coldRow ? `（modules=${coldRow.modules} by=${coldRow.by} prefix=${coldRow.prefixRuns}）` : ''}`)
  console.log(`   热开（缓存命中）= ${warmOpen}ms${warmRow ? `（modules=${warmRow.modules}）` : ''}`)
  console.log(`   改一行 = **${edit}ms**${editRow ? `（modules=${editRow.modules} by=${editRow.by} prefix=${editRow.prefixRuns}）` : ''}`)

  // 结构计数是硬判据：`edit.modules < cold.modules` 即已修。比值只打印作报告。
  // trace 行缺失或冷开 `modules=0` 一律报量具不成立（exit 2），不静默降级。
  if (!coldRow || !editRow) {
    console.error(
      `   → 量具不成立：读不到 \`LSP_TRACE compile\` 的结构计数（冷开 ${coldRow ? 'ok' : '缺失'} / ` +
        `改一行 ${editRow ? 'ok' : '缺失'}，已按版本号等待 5s）⇒ 结构计数这一臂是空的 ✗。` +
        '检查 `SOKO_LSP_TRACE=1` 与 trace 行格式（crates/lsp 的 LSP_TRACE compile）。',
    )
    process.exit(2)
  }
  if (coldRow.modules === 0) {
    console.error(
      `   → 量具不成立：冷开 \`modules=0\`（${cold}ms）⇒ 分母不是冷编译（项目产物缓存命中？）` +
        '⇒ 结构臂的分母不是闭包（缺口修好也读成"仍在"✗）。本脚本已设 ' +
        '`SOKONANODA_NO_PROJECT_ARTIFACTS=1`；若仍命中，先查产物目录与夹具前提。',
    )
    process.exit(2)
  }
  // **结构臂（硬判据）**：`edit.modules < cold.modules` —— 「改一行仍重编**整条**
  // 闭包」就是 `edit.modules == cold.modules` ✓（计数，机器无关）。
  const structureOk = editRow.modules < coldRow.modules
  // **比值（报告数字，不判红）**：仍然打印 —— 它是"改一行比冷开便宜多少"的读数。
  const ratio = edit / cold
  const oldBudget = 0.35 * cold
  console.log(
    `   比值（**报告数字**，不判红）= 改一行/冷开 = ${ratio.toFixed(2)}` +
      `（旧门槛 0.35 ⇒ 预算 ${oldBudget.toFixed(0)}ms；模型地板 ≈ 入口/(库层+入口)，见脚本注释）`,
  )
  if (structureOk) {
    console.log(
      `结论：G-29 已修——编辑不再重编整条闭包（模块编译 ${editRow.modules} < 冷开 ${coldRow.modules}；` +
        `改一行 ${edit}ms · 比值 ${ratio.toFixed(2)} 只作报告）。`,
    )
    process.exit(1)
  }
  console.error(
    '结论：G-29 仍在——**编辑**项目文件会从零重编整条 import 闭包（依赖一个字节没变也照编），' +
      `缓存只对"打开"有效（冷开 ${cold}ms · modules=${coldRow.modules} / 热开 ${warmOpen}ms / ` +
      `改一行 ${edit}ms · modules=${editRow.modules}）。` +
      `结构臂 edit.modules < cold.modules（${editRow.modules} vs ${coldRow.modules}）⇒ 不过 ✗；` +
      `比值（报告）= ${ratio.toFixed(2)}。`,
  )
  process.exit(0)
})().catch((error) => {
  console.error(`   → 探针异常：${error && error.stack ? error.stack : error}`)
  process.exit(2)
})
