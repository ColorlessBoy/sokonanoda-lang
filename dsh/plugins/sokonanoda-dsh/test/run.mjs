/**
 * Run both guards of `sokonanoda-dsh` and exit non-zero when either fails.
 *
 *   node test/run.mjs
 */
import { spawnSync } from 'node:child_process'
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
  ['answer-qid', join(TEST_DIR, 'answer-qid.test.mjs')],
  ['preflight', join(TEST_DIR, 'preflight.test.mjs')],
]

let failed = false
for (const [label, file] of entries) {
  console.log('== ' + label + ' (' + file + ')')
  const run = spawnSync(process.execPath, [file], { stdio: 'inherit' })
  if (run.status !== 0) {
    failed = true
    console.error('-- ' + label + ' exited with ' + (run.status === null ? 'signal ' + run.signal : 'code ' + run.status))
  }
}
if (failed) process.exitCode = 1
