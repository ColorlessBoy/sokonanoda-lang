/**
 * Client-half smoke test for `sokonanoda-dsh`.
 *
 * It pins the user-visible rendering contract:
 *   - module id/package manifest match the profile loader;
 *   - question options send `> <qid>\n<letter>` as a normal composer message on
 *     click (#359; a card without a question id falls back to the bare letter);
 *     the question id is a tag button that inserts (never sends) `> <id>` (#297);
 *     knowledge / lesson / progress cards stay display-only;
 *   - exactly three Markdown fence layers (`learn-card`, `lean`, `sokonanoda`)
 *     are registered, and no tool view / no tool is registered (cards are
 *     display-only; the chat character stream stays the source of truth);
 *   - a settled `learn-card` fence renders the same real card as before
 *     (question with 4 options, knowledge with highlighted definition, lesson);
 *   - proof cards (`proof` / `goal`) render the kernel goal state and expose only
 *     explicit controls: the in-card step input + 提交 / 提示 / 换题 / 反馈
 *     (no undo/rewind buttons, #318); chat free text never becomes a proof step (#299);
 *   - #364: every proof-card action tag carries `@s=<stage>#<hash>` (FNV-1a over
 *     `(proofId, stage, tactics)`); feedback includes stage + token and a 200-char
 *     最近输入 snippet; old/future cards show `旧卡 · 第 S 步（当前第 C 步）` from
 *     `/sokonanoda-proof-current` (real browser only; cached/timed poller);
 *     `payload.future` renders 【恢复第 n 步】; `payload.stateNotice` renders as a
 *     separate muted line;
 *   - #366: goal cards can carry `pendingPlan` (cross-goal pending plan): a
 *     `.dslc-pending-plan` block (waiting/ready status, instruction, target goal)
 *     plus 【执行计划】/【取消计划】 buttons sending `> <anchor> · 执行计划|取消计划
 *     @token` (no body); feedback summary appends `目标：1/N`, `partial=1`,
 *     `计划：目标 k/N 待执行` (+`（已就绪）` when ready) after `diag：N`;
 *   - streaming / malformed fences fail open to the raw code block;
 *   - `lean` fences highlight keywords/tactics/comments without changing text;
 *   - the card surface, Lean block and token CSS rules exist.
 *
 *   node test/client.smoke.cjs      # 0 = all PASS, 1 = a FAIL
 */
const fs = require('node:fs')
const path = require('node:path')

const CLIENT = path.join(__dirname, '..', 'client.js')
const source = fs.readFileSync(CLIENT, 'utf8')

let passes = 0
const failures = []
function expect(condition, message) {
  if (!condition) throw new Error(message)
}
function test(name, body) {
  try {
    body()
    passes += 1
    console.log('PASS  ' + name)
  } catch (error) {
    failures.push(name)
    console.error('FAIL  ' + name)
    console.error('      ' + (error instanceof Error ? error.message : String(error)))
  }
}
/* Async tests (the #364 poller needs to await a mocked fetch); run after the sync ones. */
const asyncTests = []
function testAsync(name, body) { asyncTests.push({ name, body }) }

/* ------------------------------------------------------- module execution */

let loaded = null
const injectedStyles = []
const localStorageStore = new Map()
globalThis.window = {
  __ModuleLoader__: { load: (mod) => { loaded = mod; } },
  addEventListener: () => {},
  removeEventListener: () => {},
  localStorage: {
    getItem: (key) => (localStorageStore.has(key) ? localStorageStore.get(key) : null),
    setItem: (key, value) => { localStorageStore.set(key, String(value)) },
  },
}
globalThis.fetch = undefined

/** Real `<style>` element shape: `setAttribute` works, `dataset` is getter-only.
 *  A plain `{ dataset: {} }` stub accepts `tag.dataset = ...` and hides the
 *  strict-mode TypeError that kept CARD_CSS out of real DSH pages (#315). */
function makeStyleTag() {
  const attrs = Object.create(null)
  const tag = {
    textContent: '',
    setAttribute(name, value) { attrs[name] = String(value) },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null },
  }
  Object.defineProperty(tag, 'dataset', { get() { return {} }, enumerable: true })
  return tag
}

globalThis.document = {
  querySelector: () => null,
  createElement: () => makeStyleTag(),
  head: { appendChild: (tag) => { injectedStyles.push(tag); } },
  addEventListener: () => {},
  removeEventListener: () => {},
}

/** Minimal hook runtime: one synchronous render pass, enough for a stateless view. */
const hookRuntime = {
  hooks: [],
  cursor: 0,
  useRef(value) {
    const index = this.cursor++
    if (!(index in this.hooks)) this.hooks[index] = { current: value }
    return this.hooks[index]
  },
  useState(initial) {
    const index = this.cursor++
    if (!(index in this.hooks)) this.hooks[index] = typeof initial === 'function' ? initial() : initial
    return [this.hooks[index], () => {}]
  },
  useMemo(factory) { return factory() },
  useEffect(fn) { if (typeof fn === 'function') fn() },
  useLayoutEffect() {},
}

const React = {
  Fragment: Symbol('Fragment'),
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useRef: (value) => hookRuntime.useRef(value),
  useState: (initial) => hookRuntime.useState(initial),
  useMemo: (factory) => hookRuntime.useMemo(factory),
  useEffect: (fn) => { if (typeof fn === 'function') fn() },
  useLayoutEffect: (fn) => hookRuntime.useLayoutEffect(fn),
}
const requireStub = (name) => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
}

eval(source) // eslint-disable-line no-eval
const plugin = loaded.factory(requireStub)

/** Evaluate every function component so tests see what a browser would render. */
function render(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(render)
  if (typeof node.type === 'function') {
    hookRuntime.hooks = []
    hookRuntime.cursor = 0
    return render(node.type(node.props || {}))
  }
  const copy = Object.assign({}, node)
  if (copy.children !== undefined) copy.children = render(copy.children)
  return copy
}

/** Flatten one rendered tree into host nodes (arrays included). */
function flatten(node, out) {
  const nodes = out === undefined ? [] : out
  if (node === null || node === undefined) return nodes
  if (Array.isArray(node)) {
    for (const child of node) flatten(child, nodes)
    return nodes
  }
  if (typeof node !== 'object') return nodes
  if (typeof node.type === 'function') {
    flatten(render(node), nodes)
    return nodes
  }
  nodes.push(node)
  if (node.children !== undefined) flatten(node.children, nodes)
  return nodes
}

/** Plain text of a rendered tree, in document order. */
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object') return ''
  return textOf(node.children)
}

function nodesOf(rendered) { return flatten(rendered) }
function byClass(rendered, className) {
  return nodesOf(rendered).filter((node) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes(className))
}
function oneByClass(rendered, className) {
  const found = byClass(rendered, className)
  expect(found.length === 1, 'expected exactly one .' + className + ', got ' + found.length)
  return found[0]
}

/** Direct element children of one rendered node (flattens the array passed to h()). */
function directChildren(node) {
  const out = []
  const collect = (value) => {
    if (value === null || value === undefined || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(collect); return }
    out.push(value)
  }
  collect(node.children)
  return out
}

/** Extract one flat CSS rule block from the client stylesheet. */
function cssRule(selector) {
  const start = cardCss.indexOf(selector + '{')
  if (start < 0) throw new Error('missing CSS rule ' + selector)
  const end = cardCss.indexOf('}', start)
  if (end < 0) throw new Error('unterminated CSS rule ' + selector)
  return cardCss.slice(start + selector.length + 1, end)
}

/* --------------------------------------------------------- slot mounting */

const registrations = []
const tabRegistrations = []
const injectedSlotNames = []
const dictionaries = {}
const openedTabs = []
const openedResources = []
const panelTabDefinitions = []
const sidebarRightStub = {
  mounted: { getSnapshot: () => 'session-panel-test' },
  openTab(kind, options) { openedTabs.push({ kind, options }) },
  openResource(address, options) { openedResources.push({ address, options }) },
}
const sidebarRightTabsStub = {
  register(definition) {
    tabRegistrations.push(definition)
    panelTabDefinitions.push(definition)
    return () => {}
  },
}
const pluginApplyCtx = {
  effect(callback) {
    const cleanup = callback()
    return typeof cleanup === 'function' ? cleanup : () => {}
  },
  get(name) {
    return name === 'sidebarRightTabs' ? sidebarRightTabsStub : undefined
  },
  sidebarRight: sidebarRightStub,
  sidebarRightTabs: sidebarRightTabsStub,
  locale: {
    register(namespace, value) {
      dictionaries[namespace] = value
      return () => {}
    },
  },
  slots: {
    inject(name, callback) {
      injectedSlotNames.push(name)
      return callback()
    },
    register(definition, component) {
      registrations.push({ definition, component })
      return () => {}
    },
  },
}
expect(typeof plugin.apply === 'function', 'client module must export apply()')
expect(Array.isArray(plugin.inject), 'client module must export inject[]')
plugin.apply(pluginApplyCtx)

const ClassNotesPanel = plugin.__test.ClassNotesPanel
const ClassNotesPanelTitle = plugin.__test.ClassNotesPanelTitle
const LearnCardFence = plugin.__test.LearnCardFence
const LeanFence = plugin.__test.LeanFence
const highlightLean = plugin.__test.highlightLean
const h = React.createElement
const zh = plugin.__test.zh
const en = plugin.__test.en
const cardCss = plugin.__test.cardCss

function translator(dict) {
  return (key, vars) => {
    const value = typeof dict[key] === 'string' ? dict[key] : key
    if (vars === undefined) return value
    return value.replace(/\{(\w+)\}/g, (whole, name) => vars[name] === undefined ? whole : String(vars[name]))
  }
}

/** Props shaped like the real keyed toolview owner (phase + settled result node). */
function resultProps(kind, payload, extra) {
  const args = extra !== undefined && extra.args !== undefined ? extra.args : { kind, payload }
  return {
    phase: 'result',
    callId: 'call_learn_card_1',
    toolName: 'learn_card',
    useDisclosure: () => ({ expanded: true, setExpanded: () => {}, toggle: () => {} }),
    call: { name: 'learn_card', argsRaw: JSON.stringify(args) },
    block: {
      kind: 'tool-result',
      callId: 'call_learn_card_1',
      name: 'learn_card',
      call: { name: 'learn_card', argsRaw: JSON.stringify(args) },
      args: {},
      content: [{ type: 'text', text: 'Card shown in the chat.' }],
      isError: false,
      subCalls: [],
    },
    t: translator(zh),
  }
}

const QUESTION = {
  code: 'I.9.family-3',
  chapter: '集合论',
  unit: '映射与函数',
  unitNo: 4,
  unitTotal: 15,
  questionNo: 13,
  questionTotal: 29,
  stem: '设 `f : A → B` 是单射，下列哪个命题一定成立？',
  plain: '单射就是「不同的输入不会撞到同一个输出」。',
  options: [
    { key: 'A', text: 'A 中的每个元素都有像' },
    { key: 'B', text: 'B 中的每个元素都有原像' },
    { key: 'C', text: '`f` 一定也是满射' },
    { key: 'D', text: 'A 一定比 B 大' },
  ],
}

const KNOWLEDGE = {
  id: 'injective',
  chapter: '集合论',
  unit: '映射与函数',
  title: '单射（injective）',
  summary: '不同的输入一定给出不同的输出。',
  definition: 'Injective f := ∀ a₁ a₂, f a₁ = f a₂ → a₁ = a₂',
  points: ['反例：常数函数不是单射。', '单射不要求满射。', '这条第三点也必须显示，不再截断。'],
  source: { label: '课程 · 单元 4', url: 'https://example.com/set-theory/injective' },
}

const LESSON = {
  chapter: '集合论',
  unit: '映射与函数',
  title: '先分清「单射」和「满射」',
  goal: '能用自己的话区分单射、满射与双射。',
  points: ['单射：不同输入 → 不同输出。', '满射：每个输出都有原像。', '双射 = 单射 + 满射。'],
  intuition: '把函数想成两支队伍的配对：单射是「不抢人」，满射是「没人落单」。',
}


const PROGRESS = {
  summary: {
    asked: 49, correct: 44, accuracy: 0.898, streak: 27, coverage: 0.453,
    tagsTouched: 43, tagsTotal: 95, chaptersStarted: 3, currentUnit: '⑦ 函数',
    unitDone: 0, unitTotal: 15, served: 184, dueCount: 0,
    kpsTotal: 195, kpsWithQuestions: 96, solvedKps: 13, probingKps: 37, todoKps: 45, weakKps: 1,
    codeSolved: 2, codeSkipped: 0, codeTotal: 916,
  },
  chapters: [{ id: 'I.1', title: '集合与隶属', completion: 0.861, asked: 40, touched: 31, total: 36, solved: 8, probing: 8, todo: 0, weak: 1, codeSolved: 1, codeTotal: 115 }],
  heatRows: [{
    chapter: 'I.2', title: '关系',
    units: [
      { unit: '⑥ 关系', touched: 5, total: 24, mastery: 0.52, level: 1 },
      { unit: '⑦ 函数', touched: 6, total: 20, mastery: 0.567, level: 2 },
    ],
  }],
  hotspots: [{ kind: 'unit', label: '⑥ 关系', reason: '刚起步', mastery: 0.52 }],
  recent: [
    { qid: 'I.1.empty-1', correct: true, at: '2026-11-23T08:35:51Z' },
    { qid: 'I.1.mem-2', correct: false, at: '2026-11-22T13:00:00Z' },
  ],
  path: {
    mode: 'path', chapter: 'I.2', unit: '⑦ 函数', unitIndex: 8, unitTotal: 264,
    level: 2, levelTotal: 2, levelDone: 3, levelNeed: 4, levelAsked: 4, levelSize: 5,
    levelPassed: false, questionIndex: 7, questionTotal: 12, introPending: false, pathDone: false,
  },
}

const CODE = {
  id: 'set-theory/I.1/unit01-sets-membership/mem_of_subset',
  course: 'set-theory',
  chapter: 'I.1',
  unit: '① 集合与隶属',
  title: '元素落在子集里。',
  prompt: '练习 1（T 类）：元素落在子集里。',
  kind: 'theorem',
  hints: [
    { label: '思路', body: '手里 h 是 A ⊆ B，把 h 当函数用。' },
    { label: '关键件', body: '先 intro 掉 a ∈ A。' },
  ],
  template: 'theorem mem_of_subset (α : Type) (A B : Set α) (h : A ⊆ B) (a : α) :\n    a ∈ A → a ∈ B := by\n  sorry',
  submitHint: '把完整声明贴回来（从 theorem/def 那行到证明结束），我用真内核判卷；想放弃回「跳过这道代码题」。',
  source: 'courses/set-theory/units/I.1/unit01-sets-membership.sokonanoda:44',
}

/* -------------------------------------------------------------- the tests */

test('module id + package manifest match what the profile loader expects', () => {
  expect(loaded.id === 'sokonanoda-dsh', 'ModuleLoader id must equal the package name, got ' + loaded.id)
  expect(JSON.stringify(plugin.inject) === JSON.stringify(['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']),
    'client plugin must inject slots + locale + the sidebar services, got ' + JSON.stringify(plugin.inject))
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'))
  expect(pkg.name === loaded.id, 'package.json name must match the ModuleLoader id')
  expect(pkg.dsh.bundle.patch === './cordis.patch.yml', 'dsh.bundle.patch must point at cordis.patch.yml')
  expect(pkg.dsh.client.platform === 'web', 'dsh.client.platform must be web')
  expect(JSON.stringify(pkg.exports['./client']) === JSON.stringify('./client.js'),
    'exports["./client"] must point at client.js (the loader reads it)')
  expect(pkg.files.includes('client.js') && pkg.files.includes('index.js') && pkg.files.includes('lib/quiz-proxy.mjs'),
    'both halves and the in-process quiz core must be published')
  expect(pkg.files.includes('lib/exercise-panel.mjs'), 'the panel Host bridge must be published')
  const patch = fs.readFileSync(path.join(__dirname, '..', 'cordis.patch.yml'), 'utf8')
  expect(patch.includes('name: sokonanoda-dsh'), 'cordis.patch.yml must insert sokonanoda-dsh')
})

test('path panel: the sidebar tab is gone and no other tab is added (#268)', () => {
  expect(plugin.__test.PathPanel === undefined, 'the path panel body must be removed')
  expect(plugin.__test.PathPanelTitle === undefined, 'the path panel chip must be removed')
  expect(plugin.__test.PATH_KIND === undefined, 'the path tab kind must be removed')
  expect(plugin.__test.PATH_TYPE_ID === undefined, 'the path tab type id must be removed')
  expect(tabRegistrations.some((entry) => entry !== null && entry.kind === 'sokonanoda-path') === false,
    'no sokonanoda-path page type may be registered')
  expect(tabRegistrations.some((entry) => entry !== null && entry.kind === plugin.__test.NOTES_KIND) === false,
    'the old class-notes tab must still not be registered by default')
})

test('class-notes main panel + left-sidebar entry register through main / sidebar.panellist (#160 P1)', () => {
  const mainReg = registrations.find((entry) => entry.definition.name === 'main')
  expect(mainReg !== undefined, 'a main-slot occupant must be registered')
  expect(mainReg.definition.key === plugin.__test.NOTES_PANEL_ID, 'main key must equal the notes panel id')
  expect(mainReg.component === plugin.__test.ClassNotesMainPanel, 'main occupant must be the notes full page')
  const sideReg = registrations.find((entry) => entry.definition.name === 'sidebar.panellist')
  expect(sideReg !== undefined, 'a sidebar.panellist entry must be registered')
  expect(sideReg.definition.id === plugin.__test.NOTES_PANEL_ID,
    'sidebar entry id must equal the main key (the sidebar selectPanel wiring)')
  expect(sideReg.definition.order === 20, 'sidebar order pinned')
  expect(sideReg.component === plugin.__test.ClassNotesPanelIcon, 'sidebar glyph component must be the icon')
  expect(typeof sideReg.definition.label === 'function' && sideReg.definition.label() === '课堂笔记',
    'sidebar label must read 课堂笔记')
  expect(injectedSlotNames.includes('main') && injectedSlotNames.includes('sidebar.panellist'),
    'both the main and sidebar.panellist slots must be injected')
})

test('class-notes full page frames the Host route with ?layout=full in the main panel (#160 P1)', () => {
  const panel = render(h(plugin.__test.ClassNotesMainPanel, {}))
  const frame = oneByClass(panel, 'dslc-notes-full-frame')
  expect(frame.props.src === '/sokonanoda-notes-view?layout=full',
    'main iframe must request the full layout, got ' + frame.props.src)
  expect(frame.props.title === '课堂笔记', 'iframe title must be 课堂笔记')
  const icon = render(h(plugin.__test.ClassNotesPanelIcon, { size: 18 }))
  expect(icon.props.width === 18 && icon.props.height === 18, 'icon glyph uses the sidebar size')
})

test('class-notes main registration degrades when the host has no main slot or slots service (#160 P1)', () => {
  let threw = false
  let injected = []
  const ctx = {
    effect(callback) { const cleanup = callback(); return typeof cleanup === 'function' ? cleanup : () => {} },
    locale: { register() { return () => {} } },
    slots: {
      inject(name, callback) {
        injected.push(name)
        if (name === 'main') throw new Error('no main slot')
        return callback()
      },
      register() { return () => {} },
    },
  }
  try { plugin.__test.registerClassNotesMain(ctx) } catch (error) { threw = true }
  expect(!threw, 'a host without the main slot must not break the client')
  expect(injected.includes('sidebar.panellist'), 'the sidebar entry is still attempted when main is absent')
  let threwNoSlots = false
  try { plugin.__test.registerClassNotesMain({ effect() { return () => {} } }) } catch (error) { threwNoSlots = true }
  expect(!threwNoSlots, 'a missing slots service must degrade quietly')
})

test('a late document-preview service still receives the sokonanoda body', () => {
  const previews = []
  const slots = []
  const late = {
    effect(callback) {
      const cleanup = callback()
      return typeof cleanup === 'function' ? cleanup : () => {}
    },
    locale: { register() { return () => {} } },
    slots: {
      inject(name, callback) { return callback() },
      register(definition, component) { slots.push({ definition, component }); return () => {} },
    },
    get(name) { return name === 'sidebarRight' ? { openResource() {} } : undefined },
    inject(deps, callback) {
      expect(deps.includes('documentPreviews'), 'the client must wait for documentPreviews')
      callback({
        documentPreviews: {
          register(definition) { previews.push(definition); return () => {} },
        },
      })
    },
  }
  plugin.apply(late)
  const preview = previews.find((definition) => definition.id === 'sokonanoda-dsh/source')
  expect(preview !== undefined, 'late documentPreviews must still register the source preview')
  expect(preview.extensions.includes('sokonanoda'), 'preview must claim the sokonanoda suffix')
  expect(preview.loading === 'text-pages' && preview.sourceLines === true, 'preview must use paged text with line anchors')
  const body = slots.find((entry) => entry.definition.name === 'sidebar.right.tab.document')
  expect(body !== undefined, 'the source body must register on the document slot')
  expect(body.definition.locale === plugin.__test.NS, 'the body must receive the card locale namespace')
})

test('a late sidebar-right service opens a card source at its line', () => {
  const opened = []
  let sidebarReady = null
  const late = {
    effect(callback) {
      const cleanup = callback()
      return typeof cleanup === 'function' ? cleanup : () => {}
    },
    locale: { register() { return () => {} } },
    slots: {
      inject(name, callback) { return callback() },
      register() { return () => {} },
    },
    get() { return undefined },
    inject(deps, callback) {
      if (deps.includes('sidebarRight')) {
        sidebarReady = callback
        return
      }
      if (deps.includes('documentPreviews')) {
        callback({ documentPreviews: { register() { return () => {} } } })
      }
    },
  }
  plugin.__test.resetSidebarRight()
  plugin.apply(late)
  expect(typeof sidebarReady === 'function', 'the client must wait for documentPreviews and sidebarRight')
  sidebarReady({
    sidebarRight: {
      mounted: { getSnapshot: () => 'session-1' },
      openResource(address, options) { opened.push({ address, options }) },
    },
  })
  const payload = {
    title: '量词换序',
    source: 'units/I.2/unit07-functions.sokonanoda:194',
    sourceLink: {
      path: '/tmp/soko/units/I.2/unit07-functions.sokonanoda',
      relativePath: 'courses/set-theory/units/I.2/unit07-functions.sokonanoda',
      line: 194,
    },
  }
  const view = render(LearnCardFence(fenceProps('knowledge', payload)))
  oneByClass(view, 'dslc-link').props.onClick({ preventDefault() {} })
  expect(opened.length === 1, 'the source link must reach the late sidebar service')
  expect(opened[0].address.startsWith('dsh-resource://file/session/session-1/'),
    'a mounted session must produce a session-scoped file address, got ' + opened[0].address)
  expect(opened[0].address.includes('unit07-functions.sokonanoda'), 'address lost the source file')
  expect(opened[0].options.kind === 'sokonanoda-dsh/source', 'the plugin preview must be requested')
  expect(opened[0].options.params.line === 194, 'the real line must travel as params.line')
})


test('client registers exactly three fence layers, no tool view', () => {
  const fences = registrations.filter((item) => item.definition.name === 'conversation.chat.markdown.fence')
  expect(fences.length === 3, 'expected 3 fence registrations, got ' + fences.length)
  const keys = fences.map((item) => item.definition.key).sort()
  expect(JSON.stringify(keys) === JSON.stringify(['lean', 'learn-card', 'sokonanoda']),
    'fence keys must be lean / learn-card / sokonanoda, got ' + JSON.stringify(keys))
  for (const item of fences) {
    expect(typeof item.definition.id === 'string' && item.definition.id !== '', 'hoc layer needs an id')
    expect(typeof item.component === 'function', 'fence layer must be a component')
  }
  const cardFence = fences.find((item) => item.definition.key === 'learn-card')
  expect(cardFence.definition.locale === plugin.__test.NS, 'the card fence needs the card locale')
  expect(injectedSlotNames.includes('conversation.chat.markdown.fence'), 'must inject the fence slot')
  expect(!registrations.some((item) => item.definition.name === 'tool.call.toolview'),
    'cards are display-only: no tool view may be registered')
})

test('exercise panel registers a sidebar page type + body and chip seats', () => {
  const panelDefinitions = panelTabDefinitions.filter((entry) => entry !== null && entry.kind === plugin.__test.PANEL_KIND)
  expect(panelDefinitions.length === 1, 'expected one exercise-panel tab definition, got ' + panelDefinitions.length)
  const definition = panelDefinitions[0]
  expect(definition.kind === plugin.__test.PANEL_KIND, 'panel kind mismatch: ' + definition.kind)
  expect(definition.id === plugin.__test.PANEL_TYPE_ID, 'panel type id mismatch: ' + definition.id)
  expect(definition.keepMounted === true, 'the editor body should survive tab hiding')
  expect(typeof definition.title === 'function' && definition.title('') !== '', 'panel type needs a chip title')
  const body = registrations.find((item) => item.definition.name === 'sidebar.right.pane.tab')
  expect(body !== undefined, 'panel body must register into sidebar.right.pane.tab')
  expect(body.definition.key === plugin.__test.PANEL_TYPE_ID, 'panel body key must be the tab type id')
  expect(typeof body.component === 'function', 'panel body must be a component')
  const title = registrations.find((item) => item.definition.name === 'sidebar.right.pane.tab.title')
  expect(title !== undefined, 'panel chip title seat must be registered')
  expect(title.definition.key === plugin.__test.PANEL_TYPE_ID, 'chip title key must be the tab type id')
  expect(injectedSlotNames.includes('sidebar.right.pane.tab'), 'must inject the panel body slot')
  expect(injectedSlotNames.includes('sidebar.right.pane.tab.title'), 'must inject the panel title slot')
})

test('locale dictionaries cover the same chrome keys in zh and en', () => {
  const zhKeys = Object.keys(zh).sort()
  const enKeys = Object.keys(en).sort()
  expect(JSON.stringify(zhKeys) === JSON.stringify(enKeys), 'zh/en key sets differ')
  for (const key of ['pointsLabel', 'knowledgePointsLabel', 'goalLabel', 'intuitionLabel',
    'sourceLabel', 'cardUnavailable', 'cardPreparing', 'unsupportedKind']) {
    expect(typeof zh[key] === 'string' && zh[key] !== '', 'zh missing ' + key)
    expect(typeof en[key] === 'string' && en[key] !== '', 'en missing ' + key)
  }
})

test('the card content stays chrome-free; the fence layer owns the surface', () => {
  expect(injectedStyles.length === 1, 'expected one injected <style>, got ' + injectedStyles.length)
  const rule = cssRule('.dslc-card')
  for (const needle of ['border:0', 'padding:0', 'background:transparent', 'border-radius:0']) {
    expect(rule.includes(needle), '.dslc-card must not paint its own chrome (missing ' + needle + ')')
  }
  const fence = cssRule('.dslc-fence')
  for (const needle of ['border:1px solid', 'border-radius:14px', 'padding:14px 16px', 'background:']) {
    expect(fence.includes(needle), '.dslc-fence surface missing ' + needle)
  }
})

test('#315: CARD_CSS really injects on a real-DOM-style <style> (getter-only dataset)', () => {
  /* 旧注入块 `tag.dataset = tag.dataset || {}` 在 strict 模式下对真 DOM 的只读
   * dataset getter 抛 TypeError（被 catch 吞掉）⇒ 整个 CARD_CSS 从未加载、hover /
   * focus-visible 全死。stub 的 dataset 是 getter-only，重现真 DOM 语义。 */
  expect(injectedStyles.length === 1, 'a style element must be appended, got ' + injectedStyles.length)
  const tag = injectedStyles[0]
  expect(tag.getAttribute('data-plugin') === '@local/dsh-learn-card', 'style tag must carry data-plugin')
  expect(tag.getAttribute('data-plugin-css') === '@local/dsh-learn-card/card.css',
    'style tag must carry data-plugin-css, got ' + String(tag.getAttribute('data-plugin-css')))
  expect(tag.textContent === cardCss, 'injected style text must be the full CARD_CSS')
  for (const rule of ['.dslc-question-header{', '.dslc-code-tag:hover{', '.dslc-to-proof:hover{',
    '.dslc-code-tag:focus-visible{', '.dslc-to-proof:focus-visible{', '.dslc-question-actions{']) {
    expect(tag.textContent.includes(rule), 'injected stylesheet missing ' + rule)
  }
  expect(!source.includes('tag.dataset ='), 'injection must not assign to the getter-only dataset property')
})

test('mobile-first layout: full width, wrapping, grid option rows, explicit fonts', () => {
  const card = cssRule('.dslc-card')
  for (const needle of ['width:100%', 'max-width:100%', 'box-sizing:border-box', 'overflow-wrap:anywhere']) {
    expect(card.includes(needle), 'card rule missing ' + needle)
  }
  const row = cssRule('.dslc-opt')
  for (const needle of ['display:grid', 'grid-template-columns:26px minmax(0,1fr)', 'min-height:48px', 'border-radius:10px']) {
    expect(row.includes(needle), 'option row missing ' + needle)
  }
})

function fenceProps(kind, payload, extra) {
  return Object.assign({
    lang: 'learn-card',
    code: JSON.stringify({ kind, payload }),
    streaming: false,
    t: translator(zh),
    children: h('pre', { className: 'raw-fence' }, 'RAW CODE'),
  }, extra)
}

test('question fence: option rows render, and a click sends `> <qid>\\n<letter>` through the composer', () => {
  const calls = []
  const inputActions = {
    setDraft: (value) => calls.push(['setDraft', value]),
    submit: () => calls.push(['submit']),
  }
  const view = render(LearnCardFence(fenceProps('question', QUESTION, {
    inputActions,
    useInput: () => ({ phase: 'plain', draft: '' }),
  })))
  oneByClass(view, 'dslc-fence')
  oneByClass(view, 'dslc-card')
  const options = byClass(view, 'dslc-opt')
  expect(options.length === 4, 'question fence must render the 4 choice rows only (hint moved to the header)')
  expect(textOf(view).includes('单射'), 'question fence lost the stem')
  expect(!textOf(view).includes('RAW CODE'), 'settled fence must replace the raw code block')
  expect(!textOf(view).includes('```'), 'the fence JSON must not leak into the rendered card')
  const optionsList = oneByClass(view, 'dslc-options')
  const listItems = directChildren(optionsList).filter((node) => node.type === 'li')
  expect(listItems.length === 4, 'A–D must share one ul.dslc-options (4 li), got ' + listItems.length)
  expect(byClass(view, 'dslc-skip-options').length === 0, 'the old separate skip list must be gone')
  expect(byClass(view, 'dslc-opt-skip').length === 0, 'the dashed hint row under the options is gone')
  const hints = actionNodes(view, 'hint')
  expect(hints.length === 1, 'exactly one header 给点提示 action, got ' + hints.length)
  const hint = hints[0]
  expect(textOf(hint).includes('给点提示'), 'hint button must say 给点提示, got ' + JSON.stringify(textOf(hint)))
  expect(!textOf(hint).includes('我不知道'), 'hint button must not say the old 我不知道')
  expect(!textOf(view).includes('我不知道'), 'the question card must not contain the old 我不知道 wording')
  expect(hint.props['aria-label'] === '给点提示，显示知识卡',
    'hint aria-label must name the knowledge card, got ' + String(hint.props['aria-label']))
  expect(hint.props.className === 'dslc-to-proof', 'hint button shares the 转证明 pill class, got ' + hint.props.className)
  expect(typeof hint.props.title === 'string' && hint.props.title.includes('知识卡'),
    'hint title must explain that it shows the knowledge card')
  expect(typeof hint.props.onClick === 'function', 'hint button must be clickable when inputActions exist')
  hint.props.onClick()
  expect(JSON.stringify(calls) === JSON.stringify([['setDraft', '给点提示'], ['submit']]),
    'the hint button must send 给点提示 (not a letter), got ' + JSON.stringify(calls))
  expect(cardCss.includes('.dslc-question-actions{'), 'action group CSS rule missing')
  expect(!cardCss.includes('.dslc-opt-skip{') && !cardCss.includes('.dslc-opt-skip .dslc-letter{'),
    'legacy hint-row CSS rules must be removed')

  const letterCalls = []
  const letterView = render(LearnCardFence(fenceProps('question', QUESTION, {
    inputActions: {
      setDraft: (value) => letterCalls.push(['setDraft', value]),
      submit: () => letterCalls.push(['submit']),
    },
    useInput: () => ({ phase: 'plain', draft: '' }),
  })))
  const letterOptions = byClass(letterView, 'dslc-opt')
  expect(letterOptions.length === 4, 'question fence must render 4 choices')
  expect(typeof letterOptions[0].props.onClick === 'function', 'options must be clickable when inputActions exist')
  expect(letterOptions[0].props['data-pickable'] === '1', 'clickable option must advertise it')
  letterOptions[0].props.onClick()
  expect(JSON.stringify(letterCalls) === JSON.stringify([['setDraft', '> I.9.family-3\nA'], ['submit']]),
    'a click must send the question-tagged answer as a normal composer message, got ' + JSON.stringify(letterCalls))
})

test('question card: #359 option click carries the question id; no code falls back to the bare letter; picked state stays', () => {
  /* 旧卡 / 手工卡没有题号（code 为空或缺字段）⇒ 回退裸字母（旧行为兼容）。 */
  const noCodePayloads = [
    Object.assign({}, QUESTION, { code: '' }),
    (() => { const copy = Object.assign({}, QUESTION); delete copy.code; return copy })(),
  ]
  for (const payload of noCodePayloads) {
    const calls = []
    const view = render(LearnCardFence(fenceProps('question', payload, {
      inputActions: {
        setDraft: (value) => calls.push(['setDraft', value]),
        submit: () => calls.push(['submit']),
      },
      useInput: () => ({ phase: 'plain', draft: '' }),
    })))
    const options = byClass(view, 'dslc-opt')
    expect(options.length === 4, 'question card without a code must still render 4 options')
    expect(typeof options[1].props.onClick === 'function', 'options must stay clickable without a code')
    options[1].props.onClick()
    expect(JSON.stringify(calls) === JSON.stringify([['setDraft', 'B'], ['submit']]),
      'without a payload.code the click must fall back to the bare letter, got ' + JSON.stringify(calls))
  }

  /* picked 状态不变：setPicked(key) 先于发送；选中后选项不再可点、保留 data-picked。
   * smoke 的 useState setter 是 no-op，这里临时替换 React.useState 驱动一次（finally 还原）。 */
  const originalUseState = React.useState
  try {
    const events = []
    React.useState = (initial) => [initial, (next) => events.push(['setPicked', next])]
    const clickView = render(LearnCardFence(fenceProps('question', Object.assign({}, QUESTION, { code: 'I.11.symdiff-2' }), {
      inputActions: {
        setDraft: (value) => events.push(['setDraft', value]),
        submit: () => events.push(['submit']),
      },
      useInput: () => ({ phase: 'plain', draft: '' }),
    })))
    expect(typeof byClass(clickView, 'dslc-opt')[0].props.onClick === 'function',
      'the card must stay clickable before a pick')
    byClass(clickView, 'dslc-opt')[0].props.onClick()
    expect(JSON.stringify(events) === JSON.stringify([
      ['setPicked', 'A'], ['setDraft', '> I.11.symdiff-2\nA'], ['submit'],
    ]), 'setPicked(key) must run first, then the tagged draft is sent, got ' + JSON.stringify(events))

    React.useState = () => ['A', () => {}]
    const pickedView = render(LearnCardFence(fenceProps('question', Object.assign({}, QUESTION, { code: 'I.11.symdiff-2' }), {
      inputActions: {
        setDraft: () => { throw new Error('must not send again after a pick') },
        submit: () => { throw new Error('must not submit again after a pick') },
      },
      useInput: () => ({ phase: 'plain', draft: '' }),
    })))
    const pickedOptions = byClass(pickedView, 'dslc-opt')
    expect(pickedOptions.length === 4, 'picked card must still render 4 options')
    expect(pickedOptions[0].props['data-picked'] === '1', 'the picked option keeps its picked marker')
    expect(pickedOptions[0].props['aria-label'] === undefined, 'the picked option is no longer an active button')
    for (const option of pickedOptions) {
      expect(option.props.onClick === undefined, 'no option may stay clickable after a pick')
      expect(option.props['data-pickable'] === undefined, 'no option may advertise pickable after a pick')
    }
    expect(byClass(pickedView, 'dslc-opt')[0].props.style.borderColor !== undefined,
      'the picked option keeps its picked style')
  } finally {
    React.useState = originalUseState
  }
})

test('question card: 点左上角编号往输入框插题目 tag（只插入，不发送）', () => {
  const inserted = []
  const calls = []
  const view = render(LearnCardFence(fenceProps('question', Object.assign({}, QUESTION, {
    code: 'I.1.sdiff-3',
  }), {
    inputActions: {
      /* DSH 的 quote 座位负责 `> ` 前缀（formatQuoteText）；这里只该收到题号本身，
       * 否则消息会变成 `> > I.1.sdiff-3`，host 就认不出 tag 了。 */
      insertQuote: (text) => { inserted.push(text); return true },
      setDraft: (value) => calls.push(['setDraft', value]),
      submit: () => calls.push(['submit']),
    },
    useInput: () => ({ phase: 'plain', draft: '' }),
  })))
  const chip = oneByClass(view, 'dslc-code-tag')
  expect(chip.props.type === 'button', '编号必须是可点的按钮')
  expect(textOf(chip).includes('I.1.sdiff-3'), '编号文字不能丢，got ' + textOf(chip))
  expect(typeof chip.props.title === 'string' && chip.props.title.includes('不发送'),
    '按钮要有「只插入不发送」的提示，got ' + String(chip.props.title))
  chip.props.onClick()
  expect(JSON.stringify(inserted) === JSON.stringify(['I.1.sdiff-3']),
    'click must insert exactly the question id (the composer adds the quote prefix), got ' + JSON.stringify(inserted))
  expect(calls.length === 0, 'insert must not send the message, got ' + JSON.stringify(calls))
  const css = cssRule('.dslc-code-tag')
  expect(css.includes('cursor:pointer'), '.dslc-code-tag must look clickable')
  expect(css.includes('display:inline-flex'), '.dslc-code-tag must be an inline-flex chip')
  expect(css.includes('align-self:center'), '.dslc-code-tag must center on the head row')
  expect(css.includes('height:22px'), '.dslc-code-tag must be 22px high')
  expect(css.includes('box-sizing:border-box'), '.dslc-code-tag must use border-box sizing')
  expect(css.includes('padding:0 7px'), '.dslc-code-tag must carry 0 7px padding')
  expect(css.includes('margin-left:-7px'), '.dslc-code-tag must pull left by 7px to align text')
  expect(css.includes('border-radius:6px'), '.dslc-code-tag must be a 6px rounded chip')
  expect(css.includes('line-height:1'), '.dslc-code-tag must center its text')
  expect(css.includes('color:var(--dsw-alias-label-secondary,#4b5563)'),
    '.dslc-code-tag must use the secondary label color')
  expect(cardCss.includes('.dslc-code-tag:hover{'), '.dslc-code-tag hover rule missing')
  expect(cardCss.includes('.dslc-code-tag:focus-visible{'), '.dslc-code-tag focus rule missing')
  expect(cssRule('.dslc-code-tag:hover').includes('--dslc-code-tag-bg') && cssRule('.dslc-code-tag:hover').includes('--dsw-alias-interactive-bg-hover'),
    'hover must route the interactive hover token through --dslc-code-tag-bg (inline background shadowing workaround)')
  expect(String(chip.props.style.background).includes('--dslc-code-tag-bg'),
    'title chip inline background must resolve the hover variable, got ' + String(chip.props.style.background))
  for (const [key, expected] of [['display', 'inline-flex'], ['alignItems', 'center'], ['height', '22px'],
    ['boxSizing', 'border-box'], ['alignSelf', 'center'], ['padding', '0 7px'], ['marginLeft', '-7px'],
    ['borderRadius', '6px'], ['lineHeight', 1], ['color', 'var(--dsw-alias-label-secondary,#4b5563)']]) {
    expect(chip.props.style[key] === expected,
      'title chip inline style ' + key + ' must be ' + JSON.stringify(expected) + ', got ' + JSON.stringify(chip.props.style[key]))
  }

  const quiet = render(LearnCardFence(fenceProps('question', Object.assign({}, QUESTION, {
    code: 'I.1.sdiff-3',
  }))))
  const quietLine = oneByClass(quiet, 'dslc-code-line')
  expect(quietLine.props.onClick === undefined, '没有 composer 座位时编号只显示不可点')
  expect(byClass(quiet, 'dslc-code-tag').length === 0, '没有 composer 座位时不要按钮')
})

test('question card: 【转证明】 sends the action tag (not free text 证明题) only when clickable', () => {
  const calls = []
  const inputActions = {
    insertQuote: () => {},
    setDraft: (value) => calls.push(['setDraft', value]),
    submit: () => calls.push(['submit']),
  }
  const choice = Object.assign({}, QUESTION, { code: 'I.11.lattice-void-2' })
  const view = render(LearnCardFence(fenceProps('question', choice, {
    inputActions,
    useInput: () => ({ phase: 'plain', draft: '' }),
  })))
  const button = actionNodes(view, 'to-proof')
  expect(button.length === 1, 'choice card must expose one 转证明 button, got ' + button.length)
  expect(button[0].props.className === 'dslc-to-proof', 'class must be dslc-to-proof')
  expect(button[0].props.type === 'button', '转证明 must be a button')
  expect(textOf(button[0]).includes('转证明'), 'button label must say 转证明, got ' + textOf(button[0]))
  expect(typeof button[0].props.title === 'string' && button[0].props.title.includes('source 行'),
    'title must explain the source-line correspondence, got ' + String(button[0].props.title))
  expect(byClass(view, 'dslc-question-head').length === 1,
    'the id chip and 转证明 must share one .dslc-question-head row')
  button[0].props.onClick()
  expect(JSON.stringify(calls) === JSON.stringify([['setDraft', '> I.11.lattice-void-2 · 转证明题'], ['submit']]),
    'click must send the tagged action (not free text 证明题), got ' + JSON.stringify(calls))
  expect(cardCss.includes('.dslc-to-proof{'), 'to-proof CSS rule missing')
  expect(cardCss.includes('.dslc-to-proof:hover{'), 'to-proof hover CSS rule missing')
  expect(cardCss.includes('.dslc-to-proof:focus-visible{'), 'to-proof focus CSS rule missing')
  expect(cssRule('.dslc-question-head').includes('justify-content:space-between'),
    'question head must put the id and 转证明 on opposite ends')

  const quiet = render(LearnCardFence(fenceProps('question', choice)))
  expect(actionNodes(quiet, 'to-proof').length === 0, '没有 composer 座位时不要转证明按钮')
  const review = render(LearnCardFence(fenceProps('question', Object.assign({}, choice, {
    review: true, correctKey: 'B', why: 'x',
  }), { inputActions })))
  expect(actionNodes(review, 'to-proof').length === 0, 'review card must not offer 转证明')
  const noCode = render(LearnCardFence(fenceProps('question', Object.assign({}, choice, {
    code: '',
  }), { inputActions })))
  expect(actionNodes(noCode, 'to-proof').length === 0, 'a card without a question id must not offer 转证明')

  const enView = render(LearnCardFence(fenceProps('question', choice, {
    inputActions,
    t: translator(en),
    useInput: () => ({ phase: 'plain', draft: '' }),
  })))
  expect(textOf(actionNodes(enView, 'to-proof')[0]).includes('To proof'),
    'English label must say To proof')
})

test('question card: #315 头两行——题号 chip 与动作组 [给点提示][转证明] 同高 22px 两端对齐，路径行 11.5px tertiary', () => {
  const { inputActions } = composerSeat()
  inputActions.insertQuote = () => {}
  const choice = Object.assign({}, QUESTION, {
    code: 'I.11.lattice-void-2',
    path: {
      mode: 'sequential', chapter: 'I.11', unit: '格与对偶：确界的代数', unitIndex: 30, unitTotal: 275,
      level: 6, levelTotal: 8, levelDone: 5, levelSize: 8,
    },
  })
  const view = render(LearnCardFence(fenceProps('question', choice, {
    inputActions,
    useInput: () => ({ phase: 'plain', draft: '' }),
  })))
  const header = oneByClass(view, 'dslc-question-header')
  const headerChildren = directChildren(header)
  expect(headerChildren.length === 2, '.dslc-question-header must wrap head + path line, got ' + headerChildren.length)
  expect(headerChildren[0].props.className.split(' ').includes('dslc-question-head'),
    'first header child must be .dslc-question-head, got ' + headerChildren[0].props.className)
  expect(headerChildren[1].props.className.split(' ').includes('dslc-path-line'),
    'second header child must be .dslc-path-line, got ' + headerChildren[1].props.className)
  const head = headerChildren[0]
  const headChildren = directChildren(head)
  expect(headChildren.length === 2, '.dslc-question-head must hold exactly title + action group, got ' + headChildren.length)
  const chip = headChildren[0]
  const actionGroup = headChildren[1]
  expect(chip.props.className === 'dslc-code-line dslc-code-tag',
    'first head child must be the clickable title chip, got ' + chip.props.className)
  expect(actionGroup.props.className === 'dslc-question-actions',
    'second head child must be the action group, got ' + actionGroup.props.className)
  const actionKids = directChildren(actionGroup)
  const hintButton = actionNodes(view, 'hint')[0]
  const button = actionNodes(view, 'to-proof')[0]
  expect(actionKids.length === 2 && actionKids[0] === hintButton && actionKids[1] === button,
    'action group must render [给点提示][转证明] side by side')
  expect(actionGroup.props.style.display === 'inline-flex' && actionGroup.props.style.marginLeft === 'auto',
    'action group must be inline-flex and pinned right')
  for (const [label, node] of [['title chip', chip], ['给点提示', hintButton], ['转证明', button]]) {
    for (const [key, expected] of [['display', 'inline-flex'], ['alignItems', 'center'], ['height', '22px'],
      ['boxSizing', 'border-box'], ['alignSelf', 'center']]) {
      expect(node.props.style[key] === expected,
        label + ' inline style ' + key + ' must be ' + JSON.stringify(expected) + ', got ' + JSON.stringify(node.props.style[key]))
    }
  }
  expect(hintButton.props.className === 'dslc-to-proof' && button.props.className === 'dslc-to-proof',
    'both header actions must share the .dslc-to-proof pill class')
  expect(hintButton.props.style === button.props.style, '给点提示 and 转证明 must share one identical pill style')
  const headerCss = cssRule('.dslc-question-header')
  for (const needle of ['display:flex', 'flex-direction:column', 'gap:2px', 'min-width:0']) {
    expect(headerCss.includes(needle), '.dslc-question-header CSS missing ' + needle)
  }
  expect(cssRule('.dslc-question-head').includes('justify-content:space-between'),
    'question head must put the id and action group on opposite ends')
  const actionsCss = cssRule('.dslc-question-actions')
  for (const needle of ['display:inline-flex', 'align-items:center', 'justify-content:flex-end',
    'flex-wrap:wrap', 'gap:6px', 'margin-left:auto', 'min-width:0']) {
    expect(actionsCss.includes(needle), '.dslc-question-actions CSS missing ' + needle)
  }
  expect(!cardCss.includes('.dslc-opt-skip{') && !cardCss.includes('.dslc-opt-skip .dslc-letter{'),
    'legacy hint-row CSS rules must be removed')
  const toProofCss = cssRule('.dslc-to-proof')
  for (const needle of ['display:inline-flex', 'align-items:center', 'height:22px', 'box-sizing:border-box',
    'align-self:center', 'padding:0 10px', 'border:1px solid var(--dslc-to-proof-border,var(--dsw-alias-border-l2,#d5d8dd))',
    'border-radius:999px', 'background:var(--dslc-to-proof-bg,transparent)',
    'color:var(--dsw-alias-label-secondary,#4b5563)', 'font-size:11.5px', 'line-height:1',
    'letter-spacing:.02em', 'white-space:nowrap']) {
    expect(toProofCss.includes(needle), '.dslc-to-proof CSS missing ' + needle)
  }
  const toProofHover = cssRule('.dslc-to-proof:hover')
  expect(toProofHover.includes('--dslc-to-proof-bg:var(--dsw-alias-interactive-bg-hover'),
    'hover must route the interactive hover token through --dslc-to-proof-bg')
  expect(toProofHover.includes('--dslc-to-proof-border:var(--dsw-alias-border-l3'),
    'hover must brighten the border through --dslc-to-proof-border')
  expect(String(button.props.style.background).includes('--dslc-to-proof-bg'),
    'to-proof inline background must resolve the hover variable, got ' + String(button.props.style.background))
  expect(String(button.props.style.border).includes('--dslc-to-proof-border'),
    'to-proof inline border must resolve the hover variable, got ' + String(button.props.style.border))
  const pathNode = headerChildren[1]
  expect(pathNode.props.style.fontSize === '11.5px', 'path line inline font size must be 11.5px')
  expect(String(pathNode.props.style.color).includes('--dsw-alias-label-tertiary'),
    'path line inline color must be tertiary, got ' + String(pathNode.props.style.color))
  expect(pathNode.props.style.fontVariantNumeric === 'tabular-nums', 'path line must use tabular numerals')
  const pathCss = cssRule('.dslc-path-line')
  expect(pathCss.includes('font-size:11.5px'), 'path line CSS must be 11.5px')
  expect(pathCss.includes('color:var(--dsw-alias-label-tertiary'), 'path line CSS must be tertiary colon')

  /* 无 composer 座位：题号保持只读 <p>、不出现转证明，仍在同一头两行结构里。 */
  const quiet = render(LearnCardFence(fenceProps('question', choice)))
  const quietHeader = oneByClass(quiet, 'dslc-question-header')
  const quietHead = oneByClass(quiet, 'dslc-question-head')
  const quietHeadChildren = directChildren(quietHead)
  expect(quietHeadChildren.length === 1 && quietHeadChildren[0].type === 'p',
    'display-only title must stay a read-only <p class="dslc-code-line">')
  expect(quietHeadChildren[0].props.className === 'dslc-code-line',
    'display-only title class must be dslc-code-line, got ' + quietHeadChildren[0].props.className)
  expect(actionNodes(quiet, 'hint').length === 0, 'display-only card must not offer 给点提示')
  expect(actionNodes(quiet, 'to-proof').length === 0, 'display-only card must not offer 转证明')
  expect(byClass(quiet, 'dslc-question-actions').length === 0, 'display-only card must not render the action group')
  expect(byClass(quiet, 'dslc-code-tag').length === 0, 'display-only card must not render a dead title button')
  expect(directChildren(quietHeader).length === 2, 'display-only card still has the two-row header')
})

test('question card shows the unified path line (章 · 单元 · 第 x/y 题)', () => {
  const view = render(LearnCardFence(fenceProps('question', Object.assign({}, QUESTION, {
    path: {
      mode: 'sequential', chapter: 'I.1', unit: '集合与隶属', unitIndex: 3, unitTotal: 275,
      level: 2, levelTotal: 5, levelDone: 1, levelSize: 5, questionIndex: 7, questionTotal: 12,
    },
  }))))
  const line = oneByClass(view, 'dslc-path-line')
  expect(textOf(line) === 'I.1 · 集合与隶属 · 第 7/12 题',
    'the card must show the unified path line, got ' + JSON.stringify(textOf(line)))
  expect(!textOf(line).includes('关'), 'the old level wording must be gone: ' + textOf(line))
  expect(!textOf(line).includes('/275'), 'the old unit tally must be gone: ' + textOf(line))
  const css = cssRule('.dslc-path-line')
  expect(css.includes('tabular-nums'), 'path progress must use tabular numerals')
  expect(css.includes('font-size:11.5px'), 'path line must be 11.5px (#315)')
  expect(css.includes('color:var(--dsw-alias-label-tertiary'), 'path line must use tertiary label color (#315)')
})

test('question fence stays display-only without input actions', () => {
  const quiet = render(LearnCardFence(fenceProps('question', QUESTION)))
  const quietOptions = byClass(quiet, 'dslc-opt')
  expect(quietOptions.length === 4, 'display-only card has only the 4 option rows')
  expect(quietOptions[0].props.onClick === undefined, 'no inputActions => no click handler')
  expect(byClass(quiet, 'dslc-opt-skip').length === 0, 'display-only card must not render the skip row')
  expect(actionNodes(quiet, 'hint').length === 0 && actionNodes(quiet, 'to-proof').length === 0,
    'display-only card has no header actions')
})

test('question card renders its engine id as the first line (payload.code)', () => {
  const view = render(LearnCardFence(fenceProps('question', QUESTION)))
  const nodes = nodesOf(view)
  const codeIndex = nodes.findIndex((node) => node.props?.className === 'dslc-code-line')
  const stemIndex = nodes.findIndex((node) => node.props?.className === 'dslc-stem')
  expect(codeIndex >= 0, 'question card must render a .dslc-code-line')
  expect(textOf(nodes[codeIndex]) === 'I.9.family-3', 'id line must be the engine question id, got ' + JSON.stringify(textOf(nodes[codeIndex])))
  expect(codeIndex < stemIndex, 'the id line must come before the stem')
  const plain = render(LearnCardFence(fenceProps('question', Object.assign({}, QUESTION, { code: '' }))))
  expect(byClass(plain, 'dslc-code-line').length === 0, 'a card without an id must not render an empty id line')
})

test('review question card keeps the id line (复习复用的卡片同样有)', () => {
  const review = Object.assign({}, QUESTION, { review: true, correctKey: 'B', why: '自反是每个元素与自己有关系。' })
  const view = render(LearnCardFence(fenceProps('question', review)))
  expect(textOf(oneByClass(view, 'dslc-code-line')) === 'I.9.family-3', 'review card lost its question id')
})

test('review question card highlights the correct option and disables answering', () => {
  const review = Object.assign({}, QUESTION, { review: true, correctKey: 'B', why: '自反是每个元素与自己有关系。' })
  const view = render(LearnCardFence(fenceProps('question', review, {
    inputActions: { setDraft: () => {}, submit: () => {} },
    useInput: () => ({ phase: 'plain', draft: '' }),
  })))
  const options = byClass(view, 'dslc-opt')
  expect(options.length === 4, 'review card must still show its four options')
  expect(byClass(view, 'dslc-opt-correct').length === 1, 'review card must mark exactly one correct option')
  expect(textOf(view).includes('回看') && textOf(view).includes('正确答案 B'), 'review note missing')
  expect(textOf(view).includes('不计分'), 'review note must say it is not graded')
  expect(textOf(view).includes('自反是每个元素与自己有关系。'), 'review must show the why explanation')
  expect(options.every((option) => option.props.onClick === undefined), 'review options must not be clickable')
  expect(byClass(view, 'dslc-opt-skip').length === 0, 'review card must not offer 给点提示')
  expect(actionNodes(view, 'hint').length === 0, 'review card must not offer 给点提示')
  expect(actionNodes(view, 'to-proof').length === 0, 'review card must not offer 转证明')
  expect(cardCss.includes('.dslc-opt-correct{'), 'correct-option CSS rule missing')
  expect(cardCss.includes('.dslc-review{'), 'review CSS rule missing')
})

test('knowledge and progress cards stay non-interactive', () => {
  for (const [kind, payload] of [['knowledge', KNOWLEDGE], ['progress', PROGRESS]]) {
    const view = render(LearnCardFence(fenceProps(kind, payload, {
      inputActions: { setDraft: () => {}, submit: () => {} },
      useInput: () => ({ phase: 'plain', draft: '' }),
    })))
    const clickable = nodesOf(view).filter((node) => typeof node.props?.onClick === 'function')
    expect(clickable.length === 0, kind + ' card must not be clickable')
  }
})

test('knowledge fence renders title, definition tokens and source', () => {
  const view = render(LearnCardFence(fenceProps('knowledge', KNOWLEDGE)))
  oneByClass(view, 'dslc-fence')
  expect(textOf(view).includes('单射（injective）'), 'knowledge fence lost the title')
  expect(textOf(view).includes('∀'), 'highlighted definition must keep its text')
  expect(byClass(view, 'dslc-hl').length >= 1, 'definition must be highlighted')
  expect(textOf(view).includes('这条第三点也必须显示，不再截断。'), 'all legacy points must render (no slice(0, 2))')
})

test('knowledge card renders 「知识卡 <id>」 as the first line', () => {
  const view = render(LearnCardFence(fenceProps('knowledge', KNOWLEDGE)))
  const nodes = nodesOf(view)
  const codeIndex = nodes.findIndex((node) => node.props?.className === 'dslc-code-line')
  const titleIndex = nodes.findIndex((node) => node.props?.className === 'dslc-heading')
  expect(codeIndex >= 0, 'knowledge card must render a .dslc-code-line')
  expect(textOf(nodes[codeIndex]) === '知识卡 injective', 'knowledge id line must read 「知识卡 <id>」, got ' + JSON.stringify(textOf(nodes[codeIndex])))
  expect(codeIndex < titleIndex, 'the knowledge id line must come before the title')
  const noId = render(LearnCardFence(fenceProps('knowledge', Object.assign({}, KNOWLEDGE, { id: '' }))))
  expect(byClass(noId, 'dslc-code-line').length === 0, 'a card without an id must not render an empty id line')
})

test('knowledge card id line follows the locale dictionary', () => {
  const view = render(LearnCardFence(Object.assign(fenceProps('knowledge', KNOWLEDGE), { t: translator(en) })))
  expect(textOf(oneByClass(view, 'dslc-code-line')) === 'Knowledge card injective', 'English card must use the English label')
})

test('card id line CSS is mono, small, tertiary and wraps long ids', () => {
  const rule = cssRule('.dslc-code-line')
  for (const needle of ['ui-monospace', 'font-size:12px', 'var(--dsw-alias-label-tertiary', 'overflow-wrap:anywhere', 'margin:0']) {
    expect(rule.includes(needle), '.dslc-code-line missing ' + needle)
  }
  const longId = 'I.9.family-3-' + 'x'.repeat(80)
  const view = render(LearnCardFence(fenceProps('question', Object.assign({}, QUESTION, { code: longId }))))
  expect(textOf(oneByClass(view, 'dslc-code-line')) === longId, 'long ids must stay intact (CSS wraps, text is not truncated)')
})

test('knowledge card renders the optional demo figure (inline SVG, no emoji)', () => {
  const payload = Object.assign({}, KNOWLEDGE, {
    demo: {
      kind: 'sup-ladder',
      caption: '上界逐层压低：最下面的 b* 是最小上界，即上确界。',
      setLabel: 'A',
      bounds: [
        { label: 'b1', note: '上界' },
        { label: 'b2', note: '上界' },
        { label: 'b*', note: '最小上界 = 上确界', least: true },
      ],
    },
  })
  const view = render(LearnCardFence(fenceProps('knowledge', payload)))
  const figure = oneByClass(view, 'dslc-demo')
  const svgs = nodesOf(figure).filter((node) => node.type === 'svg')
  expect(svgs.length === 1, 'demo must be exactly one inline svg')
  expect(svgs[0].props.role === 'img', 'demo svg must expose role=img')
  expect(String(svgs[0].props['aria-label']).includes('上确界'), 'svg needs an aria-label with the caption')
  const caption = oneByClass(view, 'dslc-demo-caption')
  expect(textOf(caption).includes('最小上界'), 'caption must render')
  const plain = render(LearnCardFence(fenceProps('knowledge', KNOWLEDGE)))
  expect(byClass(plain, 'dslc-demo').length === 0, 'a card without demo must not render an empty figure')
})

test('knowledge card demo: order-iso-sup 图文演示序同构保上确界', () => {
  const payload = Object.assign({}, KNOWLEDGE, {
    demo: { kind: 'order-iso-sup', caption: 'b = sup A ⇒ f b = sup（像族）：单调送上界，满射把 c 拉回 a₀。' },
  })
  const view = render(LearnCardFence(fenceProps('knowledge', payload)))
  const figure = oneByClass(view, 'dslc-demo')
  const svgs = nodesOf(figure).filter((node) => node.type === 'svg')
  expect(svgs.length === 1, 'order-iso-sup demo must be exactly one inline svg')
  expect(svgs[0].props.role === 'img', 'order-iso-sup demo svg must expose role=img')
  expect(String(svgs[0].props['aria-label']).includes('f b = sup'), 'svg aria-label follows the caption')
  expect(svgs[0].props.viewBox === '0 0 620 226', 'order-iso-sup demo keeps the designed viewBox')
  const demoText = textOf(figure)
  for (const needle of ['原域 (α, r)', '像域 (β, s)', 'f a₀ = c', 'b = sup A', 'f b = sup', '像族 = {f a₁, f a₂}']) {
    expect(demoText.includes(needle), 'order-iso-sup demo svg missing label ' + needle)
  }
  expect(byClass(view, 'dslc-demo-caption').length === 1, 'order-iso-sup demo caption must render')
  const rule = cssRule('.dslc-demo')
  expect(rule !== '' && rule.includes('border-radius:10px'), 'demo figure CSS rule must exist')
  expect(cardCss.includes('.dslc-demo-svg{') && cardCss.includes('.dslc-demo-caption{'),
    'demo svg/caption CSS rules must exist')
})

test('knowledge fence renders every section in order (no truncation)', () => {
  const payload = {
    title: '选择公理',
    oneLiner: '一句话不能挤掉。',
    definition: { lang: 'lean', code: 'def Set.pi (ι α : Type) (A : ι → Set α) : Set (ι → α)' },
    sections: [
      { heading: '段一', kind: 'list', items: ['a', 'b', 'c'] },
      { heading: '段二', kind: 'paragraph', text: '这一段必须出现，而且 `choice` 走 inline code。' },
      { heading: '段三', kind: 'list', items: ['d'] },
      {
        heading: '段四',
        kind: 'table',
        columns: ['条件', '人话'],
        rows: [['非自反', '`a < a` 永远不成立'], ['传递', 'a < b、b < c ⇒ a < c']],
      },
    ],
    source: 'lib/SUnion.sokonanoda:115',
  }
  const view = render(LearnCardFence(fenceProps('knowledge', payload)))
  const text = textOf(view)
  for (const heading of ['段一', '段二', '段三', '段四']) {
    expect(text.includes(heading), 'knowledge section heading lost: ' + heading)
  }
  for (const item of ['a', 'b', 'c', 'd']) {
    expect(byClass(view, 'dslc-slist').length === 2 && text.includes(item),
      'knowledge list item lost: ' + item)
  }
  expect(text.includes('这一段必须出现'), 'paragraph section text must render, not only list sections')
  expect(text.includes('一句话不能挤掉。'), 'oneLiner must stay visible')
  expect(text.includes('Set.pi'), 'definition code must stay visible')
  expect(text.includes('lib/SUnion.sokonanoda:115'), 'source must stay visible')
  expect(byClass(view, 'dslc-sheading').length === 4, 'one section heading per section')
  expect(byClass(view, 'dslc-ptext').length === 1, 'paragraph section must render a paragraph')
  expect(byClass(view, 'dslc-code').length >= 1, 'inline code in a paragraph must go through inlineNodes')
  const lists = byClass(view, 'dslc-slist').map(textOf)
  expect(lists.length === 2 && lists[0] === 'abc' && lists[1] === 'd',
    'list sections must keep every item in order, got ' + JSON.stringify(lists))
  expect(byClass(view, 'dslc-table').length === 1, 'table section must render as a table')
  expect(byClass(view, 'dslc-table').filter((node) => node.type === 'table')[0] !== undefined,
    'table section must use a real <table>')
  expect(text.includes('非自反') && text.includes('人话') && text.includes('a < b、b < c ⇒ a < c'),
    'table header cells and body cells must render')
  expect(byClass(view, 'dslc-code').length >= 2, 'inline code inside table cells must go through inlineNodes')
  expect(text.indexOf('段一') < text.indexOf('段二') && text.indexOf('段二') < text.indexOf('段三')
    && text.indexOf('段三') < text.indexOf('段四'), 'sections must keep engine order')
  expect(cardCss.includes('.dslc-table{') && cardCss.includes('.dslc-table td{'),
    'knowledge section table CSS rules missing')
})

test('knowledge card defaults to compact: long definition and extra sections fold (#343)', () => {
  const definition = Array.from({ length: 12 }, (_, index) => 'def longLine' + index + ' (α : Type) : Prop :=').join('\n')
  const sections = ['甲', '乙', '丙', '丁'].map((label) => ({
    heading: label + '段',
    kind: 'paragraph',
    text: label + '段正文必须保留，不能被截断。',
  }))
  const payload = {
    id: 'long-card',
    title: '长卡',
    oneLiner: '默认只露出前两段。',
    definition: { lang: 'lean', code: definition },
    sections,
    source: 'lib/Order.sokonanoda:450',
  }
  const view = render(LearnCardFence(fenceProps('knowledge', payload)))

  /* 长定义（12 行 > 10）：整块折进原生 details，summary 报行数，内容仍在 DOM。 */
  const defDetails = oneByClass(view, 'dslc-def-details')
  expect(defDetails.type === 'details', 'long definition must fold into a native <details>')
  expect(defDetails.props.open === undefined, 'definition details must start closed')
  const defSummary = oneByClass(view, 'dslc-def-summary')
  expect(defSummary.type === 'summary', 'definition toggle must be a native <summary>')
  expect(textOf(defSummary) === '展开定义 / 定理（12 行）',
    'definition summary must state the line count, got ' + JSON.stringify(textOf(defSummary)))
  const defSubtree = nodesOf(defDetails)
  const foldedDef = defSubtree.filter((node) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('dslc-def'))
  expect(foldedDef.length === 1, 'the .dslc-def code block must live inside the details subtree')
  expect(textOf(view).includes('def longLine11'), 'folded definition text must stay in the DOM (not truncated)')

  /* 第 3 段起折进第二个原生 details；前 2 段留在外面，顺序不变。 */
  const moreDetails = oneByClass(view, 'dslc-more-details')
  expect(moreDetails.type === 'details', 'extra sections must fold into a native <details>')
  expect(moreDetails.props.open === undefined, 'sections details must start closed')
  const moreSummary = oneByClass(view, 'dslc-more-summary')
  expect(moreSummary.type === 'summary', 'sections toggle must be a native <summary>')
  expect(textOf(moreSummary) === '展开其余 2 段',
    'sections summary must state the folded count, got ' + JSON.stringify(textOf(moreSummary)))
  const moreSubtree = nodesOf(moreDetails)
  const foldedHeadings = moreSubtree
    .filter((node) => node.props?.className === 'dslc-sheading').map(textOf)
  expect(JSON.stringify(foldedHeadings) === JSON.stringify(['丙段', '丁段']),
    'sections 3+ must sit inside the more-details subtree in order, got ' + JSON.stringify(foldedHeadings))
  expect(foldedHeadings.every((heading) => heading !== '甲段' && heading !== '乙段'),
    'the first two sections must stay outside the more-details subtree')
  const visibleHeadings = nodesOf(view)
    .filter((node) => node.props?.className === 'dslc-sheading' && !moreSubtree.includes(node)).map(textOf)
  expect(JSON.stringify(visibleHeadings) === JSON.stringify(['甲段', '乙段']),
    'only the first two section headings may render outside details, got ' + JSON.stringify(visibleHeadings))
  expect(textOf(view).indexOf('展开其余 2 段') < textOf(view).indexOf('丙段正文必须保留'),
    'the folded-sections toggle must come before the folded body')
  expect(textOf(view).includes('丁段正文必须保留'), 'every folded section must stay readable in the DOM')

  /* 短卡不折：10 行定义（阈值 ≤10）与 2 段都直接展示；11 行起才折。 */
  const shortDef = Array.from({ length: 10 }, (_, index) => 'def shortLine' + index + ' := 0').join('\n')
  const short = render(LearnCardFence(fenceProps('knowledge', {
    id: 'short-card',
    title: '短卡',
    oneLiner: '短卡不折。',
    definition: { lang: 'lean', code: shortDef },
    sections: sections.slice(0, 2),
  })))
  expect(byClass(short, 'dslc-def-details').length === 0, 'a 10-line definition must stay inline (threshold is >10)')
  expect(byClass(short, 'dslc-more-details').length === 0, 'two sections must stay inline (threshold is >2)')
  expect(byClass(short, 'dslc-def').length === 1, 'short definition must render as a plain <pre class="dslc-def">')
  expect(byClass(short, 'dslc-sheading').length === 2, 'both short-card sections must render inline')
  const elevenDef = Array.from({ length: 11 }, (_, index) => 'def elevenLine' + index + ' := 0').join('\n')
  const eleven = render(LearnCardFence(fenceProps('knowledge', {
    id: 'eleven-card', title: '十一行', oneLiner: '十一行折。',
    definition: { lang: 'lean', code: elevenDef },
  })))
  expect(textOf(oneByClass(eleven, 'dslc-def-summary')) === '展开定义 / 定理（11 行）',
    '11 lines must fold and report 11 lines')

  /* 英文 locale 同步。 */
  const enView = render(LearnCardFence(Object.assign(fenceProps('knowledge', payload), { t: translator(en) })))
  expect(textOf(oneByClass(enView, 'dslc-def-summary')) === 'Show definition / theorem (12 lines)',
    'English definition toggle must use the English label, got ' + JSON.stringify(textOf(oneByClass(enView, 'dslc-def-summary'))))
  expect(textOf(oneByClass(enView, 'dslc-more-summary')) === 'Show 2 more sections',
    'English sections toggle must use the English label, got ' + JSON.stringify(textOf(oneByClass(enView, 'dslc-more-summary'))))

  /* 4 条 CSS 规则：两个 details 容器 + 两个 summary。 */
  for (const [selector, needles] of [
    ['.dslc-def-details', ['max-width:100%']],
    ['.dslc-def-details>summary', ['cursor:pointer', 'font-size:12px', 'margin:0 0 6px']],
    ['.dslc-more-details', ['display:flex', 'flex-direction:column', 'gap:6px']],
    ['.dslc-more-details>summary', ['cursor:pointer', 'font-size:12px']],
  ]) {
    const rule = cssRule(selector)
    for (const needle of needles) expect(rule.includes(needle), selector + ' missing ' + needle)
  }
})

test('knowledge source with sourceLink renders a right-sidebar file link', () => {
  const payload = {
    title: '量词换序',
    oneLiner: '∃∀ ⇒ ∀∃',
    source: 'units/I.2/unit07-functions.sokonanoda:194',
    sourceLink: {
      path: '/tmp/soko/units/I.2/unit07-functions.sokonanoda',
      relativePath: 'courses/set-theory/units/I.2/unit07-functions.sokonanoda',
      line: 194,
    },
  }
  const view = render(LearnCardFence(fenceProps('knowledge', payload)))
  const link = oneByClass(view, 'dslc-link')
  expect(/^dsh-resource:\/\/file\//.test(link.props.href), 'source link must use a dsh-resource address')
  expect(link.props.href.includes('unit07-functions.sokonanoda'), 'source link lost the file path')
  expect(typeof link.props.onClick === 'function', 'source link must handle click through the sidebar service')
  expect(textOf(view).includes('194'), 'source label must keep the line number')
})

test('.sokonanoda source preview renders a line-numbered Lean view', () => {
  const source = 'theorem swap_exists_forall (α β : Type) (P : α → β → Prop) :\n    ∀ (x : α), ∃ (y : β), P x y := by\n  intro x\n  sorry'
  const view = render(h(plugin.__test.SokonanodaSourceBody, {
    content: { kind: 'text', text: source, pages: [], eof: true },
    wrap: false,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { params: { line: 2 } } } }),
  }))
  const numbers = byClass(view, 'dsls-source-no')
  expect(numbers.length === 4, 'source preview must render one gutter number per line')
  expect(textOf(view).includes('swap_exists_forall'), 'source preview lost the file text')
  expect(byClass(view, 'dsls-source-line').length === 4, 'source preview must render one row per line')
  expect(byClass(view, 'dslc-hl').length >= 1, 'source preview must run the Lean highlighter')
})

test('source cursor: navigation target becomes the active row, focusable for arrows', () => {
  const source = 'theorem demo : True := by\n  trivial'
  const view = render(h(plugin.__test.SokonanodaSourceBody, {
    content: { kind: 'text', text: source, pages: [], eof: true },
    wrap: false,
    resourceAddress: 'dsh-resource://file/session/s1/demo.sokonanoda',
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { revision: 7, params: { line: 2 } } } }),
  }))
  const active = nodesOf(view).filter((node) => node.props?.['data-source-active'] === '1')
  expect(active.length === 1, 'exactly one row must be active')
  expect(active[0].props['data-source-line'] === 2, 'navigation line 2 must be the active row')
  const root = nodesOf(view).find((node) => node.props?.className === 'dsls-source')
  expect(root !== undefined && root.props['data-active-line'] === 2, 'preview root must expose the active line')
  const scroll = nodesOf(view).find((node) => node.props?.className === 'dsls-source-scroll')
  expect(scroll !== undefined && scroll.props.tabIndex === 0, 'preview must be focusable so arrows reach it')
  expect(scroll.props.role === 'region', 'preview must expose a region role')
  expect(typeof scroll.props.onKeyDown === 'function', 'preview must handle arrow keys')
  oneByClass(view, 'dsls-source-panel')
})

test('source cursor: arrow moves clamp to loaded lines without escaping the file', () => {
  const next = plugin.__test.nextActiveLine
  expect(next(0, 1, 10) === 1, 'down from no line starts at line 1')
  expect(next(0, -1, 10) === 10, 'up from no line starts at the last loaded line')
  expect(next(5, 1, 10) === 6, 'down moves one line')
  expect(next(5, -1, 10) === 4, 'up moves one line')
  expect(next(10, 1, 10) === 10, 'down clamps at the last loaded line')
  expect(next(1, -1, 10) === 1, 'up clamps at line 1')
  expect(next(0, 1, 0) === 0, 'an empty file has no active line')
})

test('source preview numbers every row from its page offset, not from 1', () => {
  const view = render(h(plugin.__test.SokonanodaSourceBody, {
    content: {
      kind: 'text',
      text: 'THIS TEXT MUST NOT BE USED',
      pages: [
        { offset: 1, text: 'theorem a : True := by\n  trivial', lines: 2 },
        { offset: 3, text: '  -- page two\n  exact True.intro', lines: 2 },
      ],
      eof: true,
    },
    wrap: false,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { revision: 1, params: {} } } }),
  }))
  const numbers = byClass(view, 'dsls-source-no').map((node) => textOf(node))
  expect(JSON.stringify(numbers) === JSON.stringify(['1', '2', '3', '4']),
    'absolute line numbers must follow page offsets, got ' + numbers.join(','))
  const rows = byClass(view, 'dsls-source-line')
  expect(rows.length === 4, 'one row per loaded source line')
  expect(rows[0].props['data-textpreview-line'] === 1 && rows[3].props['data-textpreview-line'] === 4,
    'rows must expose the native owner anchor data-textpreview-line')
  expect(!textOf(view).includes('THIS TEXT MUST NOT BE USED'),
    'loaded pages must be the source of truth, not a re-split content.text')
})

test('source preview navigation marks the absolute target row', () => {
  const view = render(h(plugin.__test.SokonanodaSourceBody, {
    content: {
      kind: 'text',
      text: '',
      pages: [
        { offset: 1, text: 'theorem a : True := by', lines: 1 },
        { offset: 41, text: '  exact True.intro\n  -- tail', lines: 2 },
      ],
      eof: true,
    },
    wrap: false,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { revision: 9, params: { line: 41 } } } }),
  }))
  const rows = byClass(view, 'dsls-source-line')
  const target = rows.find((node) => node.props['data-textpreview-target'] === 41)
  expect(target !== undefined, 'the target row needs data-textpreview-target')
  expect(target.props['data-textpreview-line'] === 41, 'the target anchor must be the absolute line')
  expect(target.props['data-source-active'] === '1', 'the cursor must sit on the navigation target')
  expect(rows.every((node) => node.props['data-textpreview-target'] === undefined || node.props['data-textpreview-line'] === 41),
    'only the target row carries the target marker')
})

test('a target in a not-yet-loaded page activates when that page arrives', () => {
  const firstOnly = render(h(plugin.__test.SokonanodaSourceBody, {
    content: { kind: 'text', text: '', pages: [{ offset: 1, text: 'theorem long : True := by', lines: 1 }], eof: false },
    wrap: true,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { revision: 2, params: { line: 41 } } } }),
  }))
  expect(byClass(firstOnly, 'dsls-source-line').length === 1, 'only the loaded page renders at first')
  expect(nodesOf(firstOnly).every((node) => node.props?.['data-textpreview-target'] === undefined),
    'a page that is not loaded yet cannot paint its target row')
  const loaded = render(h(plugin.__test.SokonanodaSourceBody, {
    content: {
      kind: 'text',
      text: '',
      pages: [
        { offset: 1, text: 'theorem long : True := by', lines: 1 },
        { offset: 41, text: '  exact True.intro', lines: 1 },
      ],
      eof: true,
    },
    wrap: true,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { revision: 2, params: { line: 41 } } } }),
  }))
  const target = byClass(loaded, 'dsls-source-line').find((node) => node.props['data-textpreview-line'] === 41)
  expect(target !== undefined && target.props['data-textpreview-target'] === 41,
    'the arrived page must reveal and mark the target line')
  expect(target.props['data-source-active'] === '1', 'the landed target becomes the active cursor line')
})

test('source preview gutter widens with the largest loaded absolute line', () => {
  const view = render(h(plugin.__test.SokonanodaSourceBody, {
    content: { kind: 'text', text: '', pages: [{ offset: 99, text: 'a\nb\nc', lines: 3 }], eof: true },
    wrap: true,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { params: {} } } }),
  }))
  const numbers = byClass(view, 'dsls-source-no')
  expect(numbers.map((node) => textOf(node)).join(',') === '99,100,101', 'loaded line numbers must stay absolute')
  expect(numbers.every((node) => node.props.style.minWidth === '3ch'), 'a three-digit line needs a three-character gutter')
})

test('an empty file renders an empty state instead of a bogus line 1', () => {
  const view = render(h(plugin.__test.SokonanodaSourceBody, {
    content: { kind: 'text', text: '', pages: [{ offset: 1, text: '', lines: 0 }], eof: true },
    wrap: true,
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { params: {} } } }),
  }))
  expect(byClass(view, 'dsls-source-line').length === 0, 'a zero-line page must not render a row')
  expect(textOf(oneByClass(view, 'dsls-source-empty')).includes('空文件'), 'the empty state must say the file is empty')
  const copy = oneByClass(view, 'dsls-source-copy')
  expect(copy.props.disabled === true, 'copy is disabled when there is nothing to copy')
})

test('copy button copies the loaded pages', () => {
  let copied = ''
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText(value) { copied = value; return Promise.resolve() } } },
  })
  try {
    const view = render(h(plugin.__test.SokonanodaSourceBody, {
      content: {
        kind: 'text',
        text: 'unused',
        pages: [{ offset: 1, text: 'theorem a : True := by\n  trivial', lines: 2 }],
        eof: true,
      },
      wrap: false,
      scrollportRef: () => {},
      useTabInfo: () => ({ tab: { navigation: { params: {} } } }),
    }))
    const copy = oneByClass(view, 'dsls-source-copy')
    expect(typeof copy.props.onClick === 'function', 'a non-empty preview must offer copy')
    copy.props.onClick()
    expect(copied === 'theorem a : True := by\n  trivial', 'copy must join exactly the loaded pages')
  } finally {
    if (previous === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previous)
  }
})

test('source preview CSS covers toolbar, copy and empty states', () => {
  for (const selector of ['.dsls-source-toolbar{', '.dsls-source-copy{', '.dsls-source-empty{',
    '.dsls-source-line[data-textpreview-target]{']) {
    expect(cardCss.includes(selector), 'stylesheet missing ' + selector)
  }
})


test('goal panel renders declaration, step, hypotheses and semantic goal runs', () => {
  const state = {
    decl: { name: 'demo_diag', kind: 'theorem', status: 'checked' },
    binders: [{ name: 'α', ty: 'Type', ty_runs: [{ text: 'Type', kind: 'sort' }] }],
    goals: [{
      goal: 'False',
      goal_runs: [{ text: 'False', kind: 'keyword' }],
      binders: [{ name: 'h', ty: '¬ True', ty_runs: [{ text: '¬', kind: 'keyword' }, { text: ' ' }, { text: 'True', kind: 'keyword' }] }],
    }],
    goal: 'False',
    step: 4,
    total: 6,
  }
  const view = render(h(plugin.__test.SourceGoalPanel, { line: 88, phase: 'ready', state, t: translator(zh) }))
  const text = textOf(view)
  for (const needle of ['第 88 行', 'demo_diag', 'theorem', '已检查', '步骤 4/6', 'h', '¬ True', '⊢', 'False']) {
    expect(text.includes(needle), 'goal panel missing ' + needle + ' in ' + text)
  }
  oneByClass(view, 'dsls-goal')
  oneByClass(view, 'dsls-hyp')
  expect(byClass(view, 'dsls-run-keyword').length >= 2, 'semantic runs must colour the goal/hypothesis')
  const chip = byClass(view, 'dsls-state-chip').find((node) => node.props['data-status'] === 'checked')
  expect(chip !== undefined, 'checked status chip missing')
})

test('goal panel distinguishes closed, outside and broken-file states', () => {
  const closed = render(h(plugin.__test.SourceGoalPanel, {
    line: 4, phase: 'ready', t: translator(zh),
    state: { decl: { name: 'done', kind: 'theorem', status: 'checked' }, goals: [], step: 2, total: 2 },
  }))
  expect(textOf(closed).includes('已无目标'), 'a closed proof must say so')
  const outside = render(h(plugin.__test.SourceGoalPanel, {
    line: 1, phase: 'outside', t: translator(zh),
    error: { code: 'outside-declarations', message: 'x' },
  }))
  expect(textOf(outside).includes('光标不在任何声明内'), 'outside state must be explicit')
  const broken = render(h(plugin.__test.SourceGoalPanel, {
    line: 3, phase: 'file-errors', t: translator(zh),
    error: { code: 'file-errors', message: '源码有 1 处错误' },
    diagnostics: [{ line: 3, message: 'unexpected token' }],
  }))
  expect(textOf(broken).includes('第 3 行'), 'diagnostic line must be visible')
  expect(textOf(broken).includes('unexpected token'), 'diagnostic message must be visible')
})

test('semantic runs never re-tokenize: mismatched runs fall back to the field text', () => {
  const exact = plugin.__test.semanticRuns(
    [{ text: 'α', kind: 'binder' }, { text: ' → ' }, { text: 'β', kind: 'binder' }],
    'α → β',
  )
  expect(textOf(render(h('div', {}, exact))) === 'α → β', 'run rendering must preserve the exact text')
  expect(plugin.__test.semanticRuns([{ text: 'wrong' }], 'α → β') === 'α → β',
    'mismatched runs must fall back to plain text')
})

test('lesson fence renders goal, points and intuition', () => {
  const view = render(LearnCardFence(fenceProps('lesson', LESSON)))
  oneByClass(view, 'dslc-fence')
  const content = textOf(view)
  for (const needle of ['目标', '知识点', '直觉']) {
    expect(content.includes(needle), 'lesson fence missing ' + needle)
  }
})

test('streaming fences render progressive cards/skeleton (not raw code); malformed settled fences fail open', () => {
  /* 用户 2026-12-17：「针对大模型的流式输出，设计流式渲染卡片的 UI；现在要整个输入完才有卡片」 */
  const partial = render(LearnCardFence(fenceProps('question', QUESTION, {
    code: '{"kind":"question","payload":{"stem":"为什么空集的上确界只剩比每个点都小',
    streaming: true,
  })))
  expect(!textOf(partial).includes('RAW CODE'), 'streaming fence must not flash the raw JSON block')
  expect(textOf(partial).includes('为什么空集的上确界只剩比每个点都小'),
    'the partial stem must already stream into the preview card, got ' + textOf(partial).slice(0, 120))
  expect(byClass(partial, 'dslc-stream-bar').length === 1, 'partial preview must carry the streaming progress bar')
  expect(oneByClass(partial, 'dslc-fence').props['data-streaming'] === '1', 'preview fence must mark data-streaming')
  expect(oneByClass(partial, 'dslc-fence').props['aria-busy'] === 'true', 'preview fence must be aria-busy')
  expect(byClass(partial, 'dslc-opt').length === 0, 'partial question without options shows no option rows yet')
  expect(byClass(partial, 'dslc-to-proof').length === 0, 'preview must not expose 给点提示 / 转证明 before the payload is complete')

  /* 半截 kind / 空 payload ⇒ 骨架卡（仍不闪源码块） */
  const skeleton = render(LearnCardFence(fenceProps('question', QUESTION, { code: '{"kind":"quest', streaming: true })))
  expect(byClass(skeleton, 'dslc-stream-skeleton').length === 1, 'early partial must show the skeleton card')
  expect(textOf(skeleton).includes('正在生成卡片'), 'skeleton must say 正在生成卡片')
  expect(!textOf(skeleton).includes('RAW CODE'), 'skeleton must not fall back to raw code')
  const emptyPayload = render(LearnCardFence(fenceProps('question', QUESTION, {
    code: '{"kind":"question","payload":{"stem":"', streaming: true,
  })))
  expect(byClass(emptyPayload, 'dslc-stream-skeleton').length === 1,
    'a card shell with no visible fields yet stays a skeleton, not an empty card')

  /* 流式中 JSON 已完整（fence 闭合）⇒ 立刻渲染真卡并可交互，不等整条消息结束 */
  const full = render(LearnCardFence(fenceProps('question', QUESTION, {
    code: JSON.stringify({ kind: 'question', payload: QUESTION }),
    streaming: true,
    inputActions: composerSeat().inputActions,
  })))
  expect(byClass(full, 'dslc-opt').length === 4, 'complete streaming question renders 4 options + header actions')
  expect(actionNodes(full, 'hint').length === 1 && actionNodes(full, 'to-proof').length === 1,
    'complete streaming question renders the header [给点提示][转证明] actions')
  expect(byClass(full, 'dslc-stream-bar').length === 0, 'complete card carries no progress bar')
  expect(byClass(full, 'dslc-opt')[0].props['data-pickable'] === '1',
    'complete streaming card must be interactive right away')
  expect(oneByClass(full, 'dslc-fence').props['data-streaming'] === undefined,
    'complete streaming card must not be marked streaming')

  /* 流式 proof 卡：题面/标题逐字出现；半截 payload 不给证明按钮（不能点半截证明） */
  const partialProof = render(LearnCardFence(fenceProps('proof', {}, {
    code: '{"kind":"proof","payload":{"id":"set-theory/I.2/unit07-functions/surjective_of_rightInverse","source":"courses/set-theory/units/I.2/unit07-functions.sokonanoda:145","title":"右逆 ⇒ 满射","statement":"theorem surjective_of_rightInverse (α β : Type) (f : α → β)',
    streaming: true,
  })))
  const proofText = textOf(partialProof)
  expect(proofText.includes('右逆 ⇒ 满射'), 'partial proof title must stream in')
  expect(proofText.includes('theorem surjective_of_rightInverse'), 'partial theorem statement must stream in')
  expect(byClass(partialProof, 'dslc-statement').length === 1, 'partial proof preview shows the statement block')
  expect(byClass(partialProof, 'proof-submit').length === 0,
    'partial proof preview must not expose 提交 before the payload is complete')
  expect(byClass(partialProof, 'dslc-stream-bar').length === 1, 'partial proof preview has the progress bar')

  /* settled 坏 JSON / 未知卡种照旧：fail open 到 raw code / 占位卡 */
  const broken = render(LearnCardFence(fenceProps('question', QUESTION, { code: 'not json' })))
  expect(textOf(broken).includes('RAW CODE'), 'unparsable settled fence must fail open to the raw code')
  const unknown = render(LearnCardFence(fenceProps('weird', { title: 'x' })))
  expect(textOf(unknown).includes('未知卡片类型'), 'unknown kind must stay a visible placeholder card')
})

test('lean fence highlights code without changing the exact source', () => {
  const source = '-- 注释\ntheorem foo : ∀ n : Nat, n = n := by\n  rfl'
  const view = render(LeanFence({ lang: 'lean', code: source, streaming: false }))
  oneByClass(view, 'dslc-lean-wrap')
  oneByClass(view, 'dslc-lean')
  expect(textOf(view) === source, 'highlight must not change the code text')
  expect(byClass(view, 'dslc-hl-com').length >= 1, 'comment token missing')
  expect(byClass(view, 'dslc-hl-kw').length >= 1, 'keyword token missing')
  expect(byClass(view, 'dslc-hl-tactic').length >= 1, 'tactic token missing')
})

test('highlight CSS rules exist', () => {
  for (const selector of ['.dslc-lean-wrap{', '.dslc-lean{', '.dslc-hl-kw{', '.dslc-hl-tactic{',
    '.dslc-hl-type{', '.dslc-hl-str{', '.dslc-hl-com{']) {
    expect(cardCss.includes(selector), 'stylesheet missing ' + selector)
  }
})

test('inline markdown bold becomes <strong> in question cards', () => {
  const code = JSON.stringify({ kind: 'question', payload: {
    stem: '两个**不同**的集合能互相包含吗？',
    options: [
      { key: 'A', text: '**不能**，外延性要求元素完全相同' },
      { key: 'B', text: '能，包含是单向的' },
    ],
  } })
  const view = render(LearnCardFence({ lang: 'learn-card', code: code, streaming: false, t: translator(zh) }))
  const strongs = nodesOf(view).filter((node) => node.type === 'strong')
  expect(strongs.length === 2, 'both stem and option bold runs should render as <strong>')
  expect(strongs.some((node) => textOf(node).includes('不同')), 'stem bold text missing')
  expect(!textOf(view).includes('**'), 'literal asterisks leaked into the card')
})

test('open question fence renders the typing hint instead of option rows', () => {
  const code = JSON.stringify({ kind: 'question', payload: {
    questionKind: 'short',
    stem: '用一句话解释：为什么证 `A ⊆ B` 只需要一个方向？',
  } })
  const view = render(LearnCardFence({ lang: 'learn-card', code: code, streaming: false, t: translator(zh) }))
  oneByClass(view, 'dslc-fence')
  expect(byClass(view, 'dslc-opt').length === 0, 'an open question has no option rows')
  const hint = oneByClass(view, 'dslc-open-hint')
  expect(textOf(hint).includes('输入框'), 'open card must tell the learner to type the answer')
  expect(textOf(view).includes('只需要一个方向'), 'open card lost the stem')
  expect(nodesOf(view).every((node) => node.type !== 'button'), 'open card stays non-interactive')
})

/** Rebind the module-level sidebar service after the late-service test resets it. */
function restoreSidebar() {
  plugin.apply({
    effect(callback) { const cleanup = callback(); return typeof cleanup === 'function' ? cleanup : () => {} },
    get(name) { return name === 'sidebarRightTabs' ? sidebarRightTabsStub : undefined },
    sidebarRight: sidebarRightStub,
    sidebarRightTabs: sidebarRightTabsStub,
    locale: { register() { return () => {} } },
    slots: {
      inject(name, callback) { return callback() },
      register() { return () => {} },
    },
  })
}

test('code fence renders prompt, hints, template and the panel deep link', () => {
  restoreSidebar()
  const view = render(LearnCardFence(fenceProps('code', CODE)))
  oneByClass(view, 'dslc-fence')
  const text = textOf(view)
  for (const needle of ['代码练习', 'I.1', '元素落在子集里。', '思路', '关键件', 'mem_of_subset', 'sorry', '真内核', '在侧栏面板中打开']) {
    expect(text.includes(needle), 'code card missing ' + needle)
  }
  const template = oneByClass(view, 'dslc-def')
  expect(textOf(template).includes('theorem mem_of_subset'), 'template must keep the declaration')
  const openers = nodesOf(view).filter((node) => node.props?.['data-action'] === 'open-exercise-panel')
  expect(openers.length === 1, 'code card must carry exactly one panel deep-link button, got ' + openers.length)
  expect(openers[0].props['data-exercise-id'] === CODE.id, 'deep link must name the exercise id')
  const before = openedTabs.length
  expect(typeof openers[0].props.onClick === 'function', 'deep link must be clickable')
  openers[0].props.onClick()
  expect(openedTabs.length === before + 1, 'clicking the deep link must open one sidebar tab')
  const opened = openedTabs[openedTabs.length - 1]
  expect(opened.kind === plugin.__test.PANEL_KIND, 'deep link must open the exercise panel kind, got ' + opened.kind)
  expect(opened.options.params.exerciseId === CODE.id, 'deep link params lost the exercise id')
  expect(opened.options.params.title === CODE.title, 'deep link params lost the exercise title')
  expect(nodesOf(view).every((node) => node.props?.onClick === undefined
    || node.props?.['data-action'] === 'open-exercise-panel'), 'only the panel deep link may be clickable')
  expect(!text.includes('```'), 'the fence JSON must not leak into the code card')
  expect(!text.includes('RAW CODE'), 'settled code fence must replace the raw block')
  expect(byClass(view, 'dslc-fast-badge').length === 0, 'code card must not carry a fast-path badge (#315)')
  expect(!text.includes('快思考'), 'code card must not show the old fast-path badge text (#315)')
  expect(cardCss.includes('.dslc-code-hint{'), 'code submit-hint CSS rule missing')
  expect(cardCss.includes('.dslc-code-meta{'), 'code meta CSS rule missing')
  for (const dict of [zh, en]) {
    for (const key of ['codeLabel', 'codeTemplateLabel', 'codeSubmitHint', 'codeOpenPanel',
      'progressMapTitle', 'progressMapSolved', 'progressMapProbing', 'progressMapTodo', 'progressMapWeak', 'progressMapCode']) {
      expect(typeof dict[key] === 'string' && dict[key] !== '', 'locale missing ' + key)
    }
  }
})

test('code card without a sidebar service or exercise id keeps the chat-only path', () => {
  const noId = render(LearnCardFence(fenceProps('code', Object.assign({}, CODE, { id: '' }))))
  expect(nodesOf(noId).every((node) => node.props?.['data-action'] !== 'open-exercise-panel'),
    'a card without an exercise id must not offer the panel')
})

const PROOF_CARD = {
  coach: true,
  id: 'set-theory/I.1/unit01-sets-membership/mem_of_subset',
  source: '卷 I · 单元① 集合与隶属',
  title: '元素落在子集里。',
  gloss: '把 h : A ⊆ B 当函数用。',
  statement: 'theorem mem_of_subset (α : Type) (A B : Set α) (h : A ⊆ B) (a : α) :\n    a ∈ A → a ∈ B',
  stage: 0,
  tactics: [],
  goals: [{
    goal: 'a ∈ A → a ∈ B',
    goal_runs: [{ text: 'a ∈ A' }, { text: ' → ' }, { text: 'a ∈ B' }],
    binders: [{ name: 'α', ty: 'Type' }, { name: 'A', ty: 'Set α' }],
  }],
  available: ['intro / exact / apply / constructor', 'lib.Set'],
  ask: '在下面写下这一步想做什么（中文或一条 tactic 都行），点【提交】。',
}

const PROOF_GOAL = {
  coach: true,
  problem: 'set-theory/I.1/unit01-sets-membership/mem_of_subset',
  stage: 2,
  status: 'open',
  tactics: ['apply Set.ext', 'intro x'],
  goals: [
    {
      goal: 'x ∈ (A ∪ B)ᶜ → x ∈ Aᶜ ∩ Bᶜ',
      goal_runs: [{ text: 'x ∈ (A ∪ B)ᶜ' }, { text: ' → ' }, { text: 'x ∈ Aᶜ ∩ Bᶜ' }],
      binders: [{ name: 'x', ty: 'α' }],
    },
    {
      goal: 'x ∈ Aᶜ ∩ Bᶜ → x ∈ (A ∪ B)ᶜ',
      goal_runs: [{ text: 'x ∈ Aᶜ ∩ Bᶜ' }, { text: ' → ' }, { text: 'x ∈ (A ∪ B)ᶜ' }],
      binders: [{ name: 'x', ty: 'α' }],
    },
  ],
  hints: [{ label: '思路', body: '先把目标展开成逐点命题。' }],
  diagnostics: [],
  note: '第一步落下，目标从等式变成逐点 ↔。',
}

/** #324：带题面三件套的过程卡（出处 / 干净标题 / 定理声明）。 */
const GOAL_WITH_PROBLEM = Object.assign({}, PROOF_GOAL, {
  problem: 'set-theory/I.2/unit07-functions/surjective_of_rightInverse',
  source: 'courses/set-theory/units/I.2/unit07-functions.sokonanoda:145',
  title: '右逆 ⇒ 满射（另一半同样要选择公理）',
  statement: 'theorem surjective_of_rightInverse (α β : Type) (f : α → β) (g : β → α)\n'
    + '    (h : Function.RightInverse α β g f) : Function.Surjective α β f',
})

/* ---- #364: exact state tokens for the fixtures below ----
 * s=<stage>#<FNV-1a-32(JSON.stringify([anchor, stage, tactics]))>. Pinned as
 * literals (not recomputed through the client) so a hash/format drift is caught. */
const TOKEN = {
  proofCard: 's=0#7c1a5642',          /* mem_of_subset, stage 0, [] */
  proofGoal: 's=2#220b1831',          /* mem_of_subset, stage 2, [apply Set.ext, intro x] (contract vector) */
  suggestion: 's=3#acd516ac',         /* mem_of_subset, stage 3, [apply Set.ext, intro x] */
  closed4: 's=4#c3c6020a',            /* mem_of_subset, stage 4, [apply Set.ext, intro x, exact hwc' a] */
  closed5: 's=5#bdfe2753',            /* mem_of_subset, stage 5, [rfl] */
  confirm19: 's=19#f528bfc7',         /* mem_of_subset, stage 19, [apply Set.ext, intro x] */
  rejected1: 's=1#56e8dc08',          /* mem_of_subset, stage 1, [apply Set.ext] */
  rejected19: 's=19#17768e41',        /* mem_of_subset, stage 19, [apply Set.ext] */
  feedback20: 's=20#dcdbe29d',        /* mem_of_subset, stage 20, [unfold IsSup, constructor, exact hwc' a] */
  stale19: 's=19#2063a3ea',           /* isSup_pointwise, stage 19, 3 stale tactics */
  error19: 's=19#0cd94782',           /* isSup_pointwise, stage 19, [unfold IsSup, constructor] */
  isup4: 's=4#3b438605',              /* isSup_pointwise, stage 4 (contract vector) */
  isup5: 's=5#521695b3',              /* isSup_pointwise, stage 5 = first 4 + intro a */
  isup7: 's=7#c4776f5d',              /* isSup_pointwise, stage 7 = first 5 + have hsup + apply And.left */
  isup0: 's=0#f725e73a',              /* isSup_pointwise, stage 0, [] */
}

/* #364 old/future fixtures: the isSup_pointwise branch from the contract. */
const ISUP_PROBLEM = 'set-theory/I.11/unit32-pointwise/isSup_pointwise'
const ISUP_STEPS_4 = [
  'unfold IsSup',
  'constructor',
  'unfold UpperBound',
  'intro f hf\nunfold PointwiseLe',
]
const ISUP_STEPS_5 = ISUP_STEPS_4.concat(['intro a'])
const ISUP_STEPS_7 = ISUP_STEPS_5.concat([
  'have hsup : IsSup β r (fun (y : β) => ∃ (f : α → β), F f ∧ (f a) = y) (h a) := hh a',
  'apply And.left hsup (f a)\napply Exists.intro f\napply And.intro hf\nrfl',
])

function isupPayload(stage, tactics, extra) {
  return Object.assign({
    coach: true,
    problem: ISUP_PROBLEM,
    stage: stage,
    status: 'open',
    tactics: tactics,
    goals: [],
  }, extra || {})
}

function actionNodes(view, action) {
  return nodesOf(view).filter((node) => node.props?.['data-action'] === action)
}

function composerSeat() {
  const drafted = []
  const sent = []
  const inputActions = {
    setDraft: (value) => { drafted.push(value) },
    submit: () => { sent.push(drafted[drafted.length - 1]) },
  }
  return { drafted, sent, inputActions }
}

test('proof card: statement, goal, in-card input and explicit controls', () => {
  const { drafted, sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions })))
  oneByClass(view, 'dslc-fence')
  const text = textOf(view)
  for (const needle of ['证明题', PROOF_CARD.id, '卷 I · 单元① 集合与隶属', '元素落在子集里。',
    'theorem mem_of_subset', '⊢', 'lib.Set', '提交', '提示', '换题']) {
    expect(text.includes(needle), 'proof card missing ' + needle)
  }
  /* #325: 按钮文案简化为严格「提交」，卡面不再出现旧长文案 */
  const submitButton = actionNodes(view, 'proof-submit')[0]
  expect(textOf(submitButton).trim() === '提交',
    'submit button label must be exactly 提交, got ' + JSON.stringify(textOf(submitButton).trim()))
  expect(!text.includes('提交这一步'), 'proof card must not show the old 提交这一步 label')
  expect(byClass(view, 'dslc-goal').length === 1, 'proof card must show the initial goal')
  expect(byClass(view, 'dslc-fast-badge').length === 0, 'coach cards must not carry the fast-path badge')
  const inputs = actionNodes(view, 'proof-step-input')
  expect(inputs.length === 1, 'proof card must carry exactly one in-card step input')
  expect(typeof inputs[0].props.onChange === 'function', 'the step input must be editable')
  for (const action of ['proof-submit', 'proof-hint', 'proof-swap', 'proof-feedback']) {
    expect(actionNodes(view, action).length === 1, 'proof card missing control ' + action)
  }
  expect(actionNodes(view, 'proof-skip').length === 0,
    '跳过 must be merged into 换题 (same engine semantics: mark skipped + next)')
  expect(actionNodes(view, 'proof-continue').length === 0,
    'open proof card must not offer 继续做题 (continue writing the proof or use 换题)')
  expect(actionNodes(view, 'proof-submit')[0].props.disabled === true,
    'submit must stay disabled while the step input is empty')
  /* typing then clicking submit is the ONLY way a step reaches the proof track */
  actionNodes(view, 'proof-hint')[0].props.onClick()
  expect(sent[0] === '> ' + PROOF_CARD.id + ' · 提示 @' + TOKEN.proofCard,
    'hint must send the explicit hint tag + state token, got ' + sent[0])
  /* 发送后输入框立刻清空（不再把协议原文留在输入框里闪一下/撑高） */
  expect(drafted[drafted.length - 1] === '',
    'composer draft must be cleared right after submit (no raw tag flash), got ' + JSON.stringify(drafted[drafted.length - 1]))
})

test('proof card: 按钮用内联 SVG 图标，不用 emoji', () => {
  const { inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions })))
  for (const action of ['proof-submit', 'proof-hint', 'proof-swap', 'proof-feedback']) {
    const button = actionNodes(view, action)[0]
    expect(button !== undefined, 'proof card missing control ' + action)
    const icons = nodesOf(button).filter((node) => node.type === 'svg')
    expect(icons.length === 1, action + ' must carry one inline <svg> icon, got ' + icons.length)
  }
  const text = textOf(view)
  for (const emoji of ['✅', '💡', '⏭️', '🔄', '↩️', '📐']) {
    expect(!text.includes(emoji), 'proof card must not use emoji ' + emoji)
  }
  /* 闭合卡的【继续做题】也是内联 SVG 图标（用户 2026-12-17） */
  const closed = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 5, status: 'closed', tactics: ['rfl'], goals: [],
  }, { inputActions })))
  for (const action of ['proof-continue', 'proof-swap', 'proof-feedback']) {
    const button = actionNodes(closed, action)[0]
    expect(button !== undefined, 'closed goal card missing control ' + action)
    expect(nodesOf(button).filter((node) => node.type === 'svg').length === 1,
      action + ' on closed card must carry one inline <svg> icon')
  }
})

test('proof card: a prefilled step + 提交 sends one tagged step message', () => {
  const { drafted, sent, inputActions } = composerSeat()
  const payload = Object.assign({}, PROOF_CARD, { draft: '先 intro 掉假设，再 exact h a ha' })
  const view = render(LearnCardFence(fenceProps('proof', payload, { inputActions })))
  const input = actionNodes(view, 'proof-step-input')[0]
  expect(input.props.value === '先 intro 掉假设，再 exact h a ha', 'the rejected/kept step text must be preserved')
  actionNodes(view, 'proof-submit')[0].props.onClick()
  expect(sent.length === 1, 'submit must send exactly one message')
  /* 协议 tag 不变（仍是 提交这一步），只简化按钮文案（#325） */
  expect(sent[0] === '> ' + PROOF_CARD.id + ' · 提交这一步 @' + TOKEN.proofCard + '\n先 intro 掉假设，再 exact h a ha',
    'submit must send the action tag + state token + the step text, got ' + sent[0])
  expect(drafted[drafted.length - 1] === '', 'composer cleared immediately after submit button send')
})

test('goal card: numbered tactics without undo/rewind, hints, goals and explicit controls', () => {
  const { sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions })))
  oneByClass(view, 'dslc-fence')
  const text = textOf(view)
  for (const needle of ['还差 2 个目标', 'set-theory/I.1/unit01-sets-membership/mem_of_subset · 阶段 2',
    '已落 tactic', 'apply Set.ext', 'intro x', 'x ∈ (A ∪ B)ᶜ', '第一步落下',
    '课程提示', '先把目标展开成逐点命题。']) {
    expect(text.includes(needle), 'goal card missing ' + needle)
  }
  expect(byClass(view, 'dslc-goal').length === 2, 'expected two goal blocks')
  expect(byClass(view, 'dslc-hyp').length === 2, 'expected one hypothesis per goal')
  expect(byClass(view, 'dslc-fast-badge').length === 0, 'coach cards must not carry the fast-path badge')
  expect(actionNodes(view, 'proof-rewind').length === 0, 'goal card must not render per-tactic rewind buttons')
  expect(actionNodes(view, 'proof-undo').length === 0, 'goal card must not render undo')
  for (const action of ['proof-submit', 'proof-hint', 'proof-swap', 'proof-feedback']) {
    expect(actionNodes(view, action).length === 1, 'goal card missing control ' + action)
  }
  expect(actionNodes(view, 'proof-continue').length === 0,
    'open goal card must not offer 继续做题 (the proof is still in flight)')
})

test('goal card: 过程卡保留题目（source / title / statement）；旧卡缺字段照旧渲染', () => {
  const { inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', GOAL_WITH_PROBLEM, { inputActions })))
  const text = textOf(view)
  for (const needle of ['右逆 ⇒ 满射（另一半同样要选择公理）', 'theorem surjective_of_rightInverse',
    '出处', 'courses/set-theory/units/I.2/unit07-functions.sokonanoda:145']) {
    expect(text.includes(needle), 'goal card missing problem text ' + needle)
  }
  expect(byClass(view, 'dslc-statement').length === 1, 'goal card must render one statement block')
  expect(byClass(view, 'dslc-heading').length === 1, 'goal card must render one title heading')
  expect(byClass(view, 'dslc-proof-source').length === 1, 'goal card must render one source line')
  /* 题面块在状态头之下、已落 tactic 之前（与 proof 卡同顺序） */
  const all = nodesOf(view)
  const positions = ['dslc-proof-head', 'dslc-proof-source', 'dslc-heading', 'dslc-statement', 'dslc-tactics']
    .map((name) => all.findIndex((node) => typeof node.props?.className === 'string'
      && node.props.className.split(' ').includes(name)))
  for (let index = 0; index < positions.length; index += 1) {
    expect(positions[index] >= 0, 'goal card missing block ' + index)
    if (index > 0) {
      expect(positions[index] > positions[index - 1],
        'goal card blocks out of order: ' + JSON.stringify(positions))
    }
  }
  /* 旧消息里的旧 goal 卡没有三件套 ⇒ 不渲染、不造空块 */
  const oldView = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions })))
  const oldText = textOf(oldView)
  expect(!oldText.includes('出处'), 'old goal card must not gain a source label')
  expect(byClass(oldView, 'dslc-statement').length === 0, 'old goal card must not render a statement block')
  expect(byClass(oldView, 'dslc-heading').length === 0, 'old goal card must not render an empty title block')
  expect(byClass(oldView, 'dslc-proof-source').length === 0, 'old goal card must not render an empty source line')
})

test('proof / goal card: 所有按钮点一下直接发送（反馈不再只预填），closed/skipped 仍有反馈', () => {
  const proofSeat = composerSeat()
  const proofView = render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions: proofSeat.inputActions })))
  const proofFeedback = actionNodes(proofView, 'proof-feedback')
  expect(proofFeedback.length === 1, 'proof card must offer one feedback control')
  expect(nodesOf(proofFeedback[0]).filter((node) => node.type === 'svg').length === 1,
    'feedback button must carry one inline SVG')
  expect(String(proofFeedback[0].props.title).includes('直接发送'),
    'feedback title must say it sends right away')
  expect(String(proofFeedback[0].props.title).includes('主模型'), 'feedback title must name the main model')
  /* 提示与反馈走同一条 composer 自动发送路径（setDraft + submit）；反馈不再只预填草稿 */
  actionNodes(proofView, 'proof-hint')[0].props.onClick()
  proofFeedback[0].props.onClick()
  expect(proofSeat.sent.length === 2, 'hint and feedback must each send one message, got ' + proofSeat.sent.length)
  expect(proofSeat.sent[0] === '> ' + PROOF_CARD.id + ' · 提示 @' + TOKEN.proofCard,
    'hint must send the explicit hint tag + state token, got ' + proofSeat.sent[0])
  /* #355 P2：反馈仍是一键发送，但必须带最小现场摘要（最近输入 / 最后一步 / 结果 / diag）。
   * #364：stage 0 的反馈写 `（anchor，@s=0#hash）`，不写「阶段 0」。 */
  const proofFeedbackExpected = '反馈证明卡 bug（' + PROOF_CARD.id + '，@' + TOKEN.proofCard + '）：[结果：open；diag：0]'
  expect(proofSeat.sent[1] === proofFeedbackExpected,
    'proof feedback must send the bug prefix + token + site summary without a stage, got ' + proofSeat.sent[1])
  expect(proofSeat.drafted.includes(proofFeedbackExpected),
    'feedback must go through the composer (setDraft + submit)')
  expect(proofSeat.drafted[proofSeat.drafted.length - 1] === '',
    'composer cleared immediately after feedback send')

  const goalSeat = composerSeat()
  const goalView = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: goalSeat.inputActions })))
  const goalFeedback = actionNodes(goalView, 'proof-feedback')
  expect(goalFeedback.length === 1, 'goal card must offer one feedback control')
  expect(nodesOf(goalFeedback[0]).filter((node) => node.type === 'svg').length === 1,
    'goal feedback button must carry one inline SVG')
  expect(String(goalFeedback[0].props.title).includes('直接发送'),
    'goal feedback title must say it sends right away')
  expect(String(goalFeedback[0].props.title).includes('主模型'), 'goal feedback title must name the main model')
  goalFeedback[0].props.onClick()
  expect(goalSeat.sent.length === 1 && goalSeat.sent[0]
    === '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 2，@' + TOKEN.proofGoal + '）：[最后一步：intro x；结果：open；diag：0；目标：1/2]',
  'goal feedback must send the bug prefix with the stage + token + site summary, got ' + JSON.stringify(goalSeat.sent))

  const closedSeat = composerSeat()
  const closed = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 5, status: 'closed', tactics: ['rfl'], goals: [],
  }, { inputActions: closedSeat.inputActions })))
  const closedFeedback = actionNodes(closed, 'proof-feedback')
  expect(closedFeedback.length === 1, 'closed proof must keep the feedback control')
  closedFeedback[0].props.onClick()
  expect(closedSeat.sent.length === 1 && closedSeat.sent[0]
    === '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 5，@' + TOKEN.closed5 + '）：[最后一步：rfl；结果：closed；diag：0]',
  'closed feedback must send the bug prefix with the stage + token + site summary, got ' + JSON.stringify(closedSeat.sent))

  const skippedSeat = composerSeat()
  const skipped = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 0, status: 'skipped', tactics: [], goals: [],
  }, { inputActions: skippedSeat.inputActions })))
  const skippedFeedback = actionNodes(skipped, 'proof-feedback')
  expect(skippedFeedback.length === 1, 'skipped proof must keep the feedback control')
  skippedFeedback[0].props.onClick()
  expect(skippedSeat.sent.length === 1 && skippedSeat.sent[0]
    === '反馈证明卡 bug（' + PROOF_GOAL.problem + '，@' + TOKEN.proofCard + '）：[结果：skipped；diag：0]',
  'skipped feedback (stage 0) must send the bug prefix with token but without a stage + site summary, got ' + JSON.stringify(skippedSeat.sent))
  /* skipped 卡的【继续做题】同样自动发送纯文本命令（同一条 composer 路径） */
  const skippedCont = actionNodes(skipped, 'proof-continue')
  expect(skippedCont.length === 1, 'skipped card must offer 继续做题')
  skippedCont[0].props.onClick()
  expect(skippedSeat.sent.length === 2 && skippedSeat.sent[1] === '继续做题',
    'skipped 继续做题 must send the plain quiz command, got ' + JSON.stringify(skippedSeat.sent))
})

test('goal card: 反馈摘要带最近输入/最后一步/结果/诊断计数，且不泄露题面正文（#355 P2）', () => {
  const seat = composerSeat()
  const closedPayload = {
    coach: true,
    problem: PROOF_GOAL.problem,
    title: '右逆 ⇒ 满射',
    statement: 'theorem surjective_of_rightInverse (α β : Type) : True',
    stage: 20,
    status: 'closed',
    tactics: ['unfold IsSup', 'constructor', "exact hwc' a"],
    goals: [],
    diagnostics: [],
    lastInput: '证明已经在条件里了',
  }
  const closed = render(LearnCardFence(fenceProps('goal', closedPayload, { inputActions: seat.inputActions })))
  /* 闭合卡第 20 条（新增的最后一步）高亮；其他行不高亮 */
  const rows = nodesOf(closed).filter((node) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('dslc-tactic-row'))
  expect(rows.length === 3, 'closed card must render 3 tactic rows, got ' + rows.length)
  expect(rows[2].props['data-tactic-latest'] === '1' && rows[2].props.className.includes('dslc-tactic-row-latest'),
    'closed card must highlight the newly appended last tactic')
  expect(rows[0].props['data-tactic-latest'] === undefined && rows[1].props['data-tactic-latest'] === undefined,
    'earlier tactic rows must not be marked as latest')
  actionNodes(closed, 'proof-feedback')[0].props.onClick()
  expect(seat.sent.length === 1, 'feedback sends exactly one message')
  const expected = '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 20，@' + TOKEN.feedback20 + '）：'
    + '[最近输入：证明已经在条件里了；最后一步：exact hwc\' a；结果：closed；diag：0]'
  expect(seat.sent[0] === expected, 'closed feedback summary drifted: ' + JSON.stringify(seat.sent[0]))
  expect(!seat.sent[0].includes('theorem') && !seat.sent[0].includes('右逆'),
    'feedback summary must not include the statement/title body: ' + seat.sent[0])

  /* rejected 卡：回填的输入就是最近输入，诊断计数如实带上（不发诊断正文） */
  const rejectedSeat = composerSeat()
  const rejected = render(LearnCardFence(fenceProps('goal', {
    coach: true,
    problem: PROOF_GOAL.problem,
    stage: 19,
    status: 'rejected',
    tactics: ['apply Set.ext'],
    goals: [],
    diagnostics: [{ code: 'elab-tactic-failed', line: 23, message: '内核长诊断正文' }],
    draft: "exact hwc' a",
  }, { inputActions: rejectedSeat.inputActions })))
  actionNodes(rejected, 'proof-feedback')[0].props.onClick()
  expect(rejectedSeat.sent.length === 1 && rejectedSeat.sent[0]
    === '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 19，@' + TOKEN.rejected19 + '）：[最近输入：exact hwc\' a；最后一步：apply Set.ext；结果：rejected；diag：1]',
  'rejected feedback summary drifted: ' + JSON.stringify(rejectedSeat.sent))
  expect(!rejectedSeat.sent[0].includes('内核长诊断正文'), 'feedback must not inline diagnostic bodies')

  /* open 卡没有最新行高亮（只有闭合卡才标最后一步） */
  const openSeat = composerSeat()
  const open = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: openSeat.inputActions })))
  const openRows = nodesOf(open).filter((node) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('dslc-tactic-row'))
  expect(openRows.every((row) => row.props['data-tactic-latest'] === undefined),
    'open goal card must not highlight a last tactic')
  /* 旧卡（没有 lastInput）仍只带可得字段 */
  actionNodes(open, 'proof-feedback')[0].props.onClick()
  expect(openSeat.sent[0] === '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 2，@' + TOKEN.proofGoal + '）：[最后一步：intro x；结果：open；diag：0；目标：1/2]',
    'open feedback summary drifted: ' + JSON.stringify(openSeat.sent))
})

test('goal card: rejected step keeps diagnostics and the rejected text for one more try', () => {
  const { sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', {
    coach: true,
    problem: PROOF_GOAL.problem,
    stage: 1,
    status: 'rejected',
    tactics: ['apply Set.ext'],
    goals: [{ goal: 'x ∈ A ᶜ', binders: [] }],
    diagnostics: [{ code: 'elab-tactic-failed', line: 13, message: '类型不匹配' }],
    draft: '乱写一个',
  }, { inputActions })))
  const text = textOf(view)
  for (const needle of ['这一步内核不认', 'elab-tactic-failed', '第 13 行', '类型不匹配']) {
    expect(text.includes(needle), 'rejected card missing ' + needle)
  }
  expect(byClass(view, 'dslc-diag').length === 1, 'expected one diagnostic row')
  const input = actionNodes(view, 'proof-step-input')[0]
  expect(input.props.value === '乱写一个', 'the rejected text must be preserved in the in-card input')
  actionNodes(view, 'proof-submit')[0].props.onClick()
  expect(sent[0] === '> ' + PROOF_GOAL.problem + ' · 提交这一步 @' + TOKEN.rejected1 + '\n乱写一个',
    'resubmitting must carry the preserved text + state token, got ' + sent[0])
})

/* #353 P1-3：旧步骤失效卡（stale）+ 巨型 `出路` 诊断折叠 + 回退主按钮；Host 失败卡（error）。 */
const GIANT_WORKAROUND = '出路 ①（**全显式**：连隐式位也逐位写下来）⇒ 在函数名前加 `@`：`@And.right (hh a) (c a)`\n'
  + '出路 ②（**让推断补**：删掉喂给隐式位的那些实参，只留显式形参对应的）⇒ 按显式形参顺序只写 1 个实参。\n'
  + '（补充说明：' + '这一段是很长的可复制出路说明，用来验证折叠不会把卡片撑爆。'.repeat(45) + '）'
const GIANT_DIAG_MESSAGE = '`And.right` 的签名 `{a : Prop} -> {b : Prop} -> (h : And a b) -> b` 里，'
  + '前 2 个形参是**隐式**的（按位置依次是 `a`、`b`），后面的显式形参依次是 `h`。\n' + GIANT_WORKAROUND

const STALE_GOAL = {
  coach: true,
  problem: 'set-theory/I.11/unit32-pointwise/isSup_pointwise',
  source: 'courses/set-theory/units/I.11/unit32-pointwise.sokonanoda:12',
  title: '逐点确界',
  statement: 'theorem isSup_pointwise (α β : Type) (r : β → β → Prop) (F : (α → β) → Prop) (h : α → β) :\n'
    + '    IsSup (α → β) (PointwiseLe α β r) F h',
  stage: 19,
  status: 'stale',
  tactics: ['unfold IsSup', 'constructor', 'apply And.right (hh a) (c a)'],
  goals: [{
    goal: 'r (w a) (c a)',
    goal_runs: [{ text: 'r (w a) (c a)' }],
    binders: [{ name: 'a', ty: 'α' }],
  }],
  diagnostics: [{
    code: 'elab-implicit-argument-unsolved',
    line: 23,
    step: 11,
    message: GIANT_DIAG_MESSAGE,
    hint: '旧步骤回到第 10 步后再换一种写法。',
  }],
  stale: {
    step: 11,
    line: 23,
    code: 'elab-implicit-argument-unsolved',
    message: GIANT_DIAG_MESSAGE,
  },
  rewind: 10,
  note: '当前证明体的第 11 步（第 23 行）在当前内核下已失效：建议先回到第 10 步再继续。',
}

const ERROR_GOAL = {
  coach: true,
  problem: 'set-theory/I.11/unit32-pointwise/isSup_pointwise',
  stage: 19,
  status: 'error',
  tactics: ['unfold IsSup', 'constructor'],
  goals: [{ goal: 'r (w a) (c a)', goal_runs: [{ text: 'r (w a) (c a)' }], binders: [] }],
  diagnostics: [{ code: 'proof-transport-error', message: '快思考引擎没有返回（请求超时 / 连接断开）', line: 0 }],
  note: '引擎这次没答上，盘面没有变；可以直接重试这一步。',
  retryable: true,
  durationMs: 302000,
  attempts: 2,
}

test('goal card stale (#353): 旧步骤已失效 chip、第 K 步 · 第 L 行、折叠出路、回到第 N 步主按钮', () => {
  const { drafted, sent, inputActions } = composerSeat()
  plugin.__test.resetProofCardReport()
  const view = render(LearnCardFence(fenceProps('goal', STALE_GOAL, { inputActions })))
  const text = textOf(view)
  for (const needle of ['旧步骤已失效', '第 11 步 · 第 23 行', 'elab-implicit-argument-unsolved',
    '当前证明体的第 11 步（第 23 行）在当前内核下已失效']) {
    expect(text.includes(needle), 'stale card missing ' + needle)
  }
  const diag = oneByClass(view, 'dslc-diag')
  expect(diag.props['data-diag-code'] === 'elab-implicit-argument-unsolved',
    'diagnostic row must expose data-diag-code, got ' + diag.props['data-diag-code'])
  expect(diag.props['data-diag-step'] === '11' && diag.props['data-diag-line'] === '23',
    'diagnostic row must expose step/line hooks, got ' + JSON.stringify([diag.props['data-diag-step'], diag.props['data-diag-line']]))
  expect(diag.props['data-diag-stale'] === '1', 'stale primary diagnostic must be marked')
  const msg = oneByClass(view, 'dslc-diag-msg')
  const msgText = textOf(msg)
  expect(msgText.length > 0 && msgText.length < 260, 'summary must stay concise, got ' + msgText.length + ': ' + msgText)
  expect(msgText.includes('And.right'), 'summary keeps the first paragraph')
  expect(!msgText.includes('出路 ①'), 'giant workaround must be folded out of .dslc-diag-msg')
  const details = oneByClass(view, 'dslc-diag-details')
  expect(details.type === 'details', 'fold must be a native <details>')
  expect(details.props['data-diag-folded'] === '1', 'details must be marked folded')
  const detailText = textOf(details)
  expect(detailText.includes('出路 ①') && detailText.includes('出路 ②'),
    'folded details must keep the full workaround text')
  expect(detailText.length > 1000, 'folded workaround must stay complete, got ' + detailText.length)
  const summary = nodesOf(details).find((node) => node.type === 'summary')
  expect(summary !== undefined && textOf(summary).includes('查看详情') && textOf(summary).includes('出路'),
    'details summary must say 查看详情 / 出路, got ' + (summary === undefined ? 'none' : textOf(summary)))
  const hint = oneByClass(view, 'dslc-diag-hint')
  expect(textOf(hint).includes('提示：') && textOf(hint).includes('回到第 10 步'),
    'short diagnostic hint must be shown, got ' + textOf(hint))
  /* 恢复按钮：主按钮、data-rewind、点在第一个；提交降为次要按钮且仍可用 */
  const rewind = actionNodes(view, 'proof-rewind-stale')
  expect(rewind.length === 1, 'stale card must render exactly one rewind button')
  expect(rewind[0].props['data-rewind'] === '10', 'rewind button must carry data-rewind=10')
  expect(textOf(rewind[0]).includes('回到第 10 步'), 'rewind label must name the target step, got ' + textOf(rewind[0]))
  expect(String(rewind[0].props.className).includes('dslc-proof-btn-primary'),
    'rewind must be the primary action, got ' + rewind[0].props.className)
  const actions = actionNodes(view, 'proof-actions')[0]
  const buttons = nodesOf(actions).filter((node) => node.type === 'button').map((node) => node.props['data-action'])
  expect(buttons[0] === 'proof-rewind-stale', 'rewind must come before submit, got ' + JSON.stringify(buttons))
  const submit = actionNodes(view, 'proof-submit')[0]
  expect(submit !== undefined, 'stale card keeps submit available for a manual retry')
  expect(!String(submit.props.className).includes('dslc-proof-btn-primary'),
    'stale submit must not be the primary call to action')
  expect(actionNodes(view, 'proof-step-input').length === 1, 'stale card keeps the step input')
  /* 点回退：走同一条 composer 发送路径，tag 为 `> id · 回到第 10 步 @s=<卡自己的 stage>#hash`，随后清空输入框 */
  actionNodes(view, 'proof-rewind-stale')[0].props.onClick()
  expect(sent.length === 1 && sent[0] === '> ' + STALE_GOAL.problem + ' · 回到第 10 步 @' + TOKEN.stale19,
    'rewind must send the exact rewind tag with the card state token, got ' + JSON.stringify(sent))
  expect(drafted[drafted.length - 1] === '', 'composer draft must be cleared after rewind send')
})

test('goal card stale (#353): rewind 0 → 回到最初（发送仍是 回到第 0 步）；无 diagnostics 时用 stale 主诊断', () => {
  const zero = Object.assign({}, STALE_GOAL, { rewind: 0, diagnostics: [], stale: Object.assign({}, STALE_GOAL.stale, { step: 1, line: 3 }) })
  const { sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', zero, { inputActions })))
  const text = textOf(view)
  expect(text.includes('第 1 步 · 第 3 行'), 'diagnostics fallback to stale must keep step/line, got ' + text)
  const rewind = actionNodes(view, 'proof-rewind-stale')
  expect(rewind.length === 1 && textOf(rewind[0]).includes('回到最初'),
    'rewind 0 label must be 回到最初, got ' + textOf(rewind[0]))
  expect(rewind[0].props['data-rewind'] === '0', 'rewind 0 must carry data-rewind=0')
  rewind[0].props.onClick()
  expect(sent[0] === '> ' + STALE_GOAL.problem + ' · 回到第 0 步 @' + TOKEN.stale19,
    'rewind 0 must send 回到第 0 步 with the card state token, got ' + JSON.stringify(sent))
})

test('goal card stale (#353): English labels', () => {
  const { inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', STALE_GOAL, { inputActions, t: translator(en) })))
  const text = textOf(view)
  for (const needle of ['Earlier step is stale', 'step 11 · line 23', 'Details / workaround', 'Rewind to step 10']) {
    expect(text.includes(needle), 'English stale card missing ' + needle)
  }
  const zero = Object.assign({}, STALE_GOAL, { rewind: 0 })
  const zeroView = render(LearnCardFence(fenceProps('goal', zero, { inputActions, t: translator(en) })))
  expect(textOf(zeroView).includes('Back to start'), 'English rewind 0 label must be Back to start')
})

test('goal card stale (#353): a long kernel hint folds into details too (no giant hint line)', () => {
  const longHint = '这个声明的签名里有**隐式**参数（`{α : Type}` 这种），而那些参数补不出来：'
    + '出路：① 在函数名前加 `@`，并在最前面把隐式实参按顺序补上；② 删掉喂给隐式位的那些位置实参。'
    + '⚠ 直接写 `f α a`（不加 `@`）不接受 —— 位置实参只按显式形参逐位绑定，隐式形参由推断补，与 Lean 4 一致。'
  const fixture = Object.assign({}, STALE_GOAL, {
    diagnostics: [Object.assign({}, STALE_GOAL.diagnostics[0], { hint: longHint })],
  })
  const { inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', fixture, { inputActions })))
  expect(byClass(view, 'dslc-diag-hint').length === 0,
    'a long kernel hint must be folded, not printed inline (got ' + textOf(byClass(view, 'dslc-diag-hint')[0] || '') + ')')
  const details = oneByClass(view, 'dslc-diag-details')
  const detailText = textOf(details)
  expect(detailText.includes('出路 ①') && detailText.includes('这个声明的签名里有'),
    'details must keep both the workaround and the long hint')
  expect(textOf(oneByClass(view, 'dslc-diag-msg')).length < 260, 'summary stays concise while hint is folded')
})

test('goal card: normal open/rejected cards keep old diagnostics and never render rewind', () => {
  const { inputActions } = composerSeat()
  const openView = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions })))
  expect(actionNodes(openView, 'proof-rewind-stale').length === 0, 'open goal card must not render a stale rewind button')
  expect(actionNodes(openView, 'proof-rewind').length === 0 && actionNodes(openView, 'proof-undo').length === 0,
    'open goal card must not render per-tactic rewind/undo')
  const rejected = Object.assign({}, PROOF_GOAL, {
    status: 'rejected',
    diagnostics: [{ code: 'elab-tactic-failed', line: 13, message: '类型不匹配' }],
  })
  const rejectedView = render(LearnCardFence(fenceProps('goal', rejected, { inputActions })))
  const text = textOf(rejectedView)
  for (const needle of ['这一步内核不认', 'elab-tactic-failed', '第 13 行', '类型不匹配']) {
    expect(text.includes(needle), 'legacy rejected diagnostic missing ' + needle)
  }
  const diag = oneByClass(rejectedView, 'dslc-diag')
  expect(diag.props['data-diag-line'] === '13' && diag.props['data-diag-step'] === undefined,
    'line-only diagnostic must keep data-diag-line and have no step, got ' + JSON.stringify([diag.props['data-diag-step'], diag.props['data-diag-line']]))
  expect(actionNodes(rejectedView, 'proof-rewind-stale').length === 0,
    'rejected cards must not render a rewind button')
  expect(actionNodes(rejectedView, 'proof-submit').length === 1
    && String(actionNodes(rejectedView, 'proof-submit')[0].props.className).includes('dslc-proof-btn-primary'),
  'rejected submit stays the primary action')
})

test('goal card error (#353): 引擎没答上 chip、note、诊断、耗时/尝试元数据，保留重试输入', () => {
  const { sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', Object.assign({}, ERROR_GOAL, { draft: 'exact hwc\' a' }), { inputActions })))
  const text = textOf(view)
  for (const needle of ['引擎没答上', '引擎这次没答上，盘面没有变', 'proof-transport-error',
    '快思考引擎没有返回', '耗时 302000 ms · 尝试 2 次']) {
    expect(text.includes(needle), 'error card missing ' + needle)
  }
  const meta = byClass(view, 'dslc-goal-meta')
  expect(meta.length === 1 && meta[0].props['data-goal-meta'] === 'error', 'error card must expose metadata line')
  const diag = oneByClass(view, 'dslc-diag')
  expect(diag.props['data-diag-code'] === 'proof-transport-error', 'error diagnostic code hook missing')
  expect(!text.includes('第 0 行'), 'line 0 must not print as 第 0 行')
  expect(actionNodes(view, 'proof-rewind-stale').length === 0, 'error card must not render a stale rewind button')
  expect(actionNodes(view, 'proof-step-input').length === 1, 'error card keeps the input to retry')
  const submit = actionNodes(view, 'proof-submit')[0]
  expect(submit !== undefined && !submit.props.disabled && String(submit.props.className).includes('dslc-proof-btn-primary'),
    'error card keeps a primary submit for retry')
  actionNodes(view, 'proof-submit')[0].props.onClick()
  expect(sent[0] === '> ' + ERROR_GOAL.problem + ' · 提交这一步 @' + TOKEN.error19 + '\nexact hwc\' a',
    'error card retry must send the typed step + state token, got ' + JSON.stringify(sent))
  expect(textOf(view).includes('引擎没答上'), 'error chip must remain visible')
})

test('P2 client-report: goal/proof cards report metadata once per distinct content, never note/message text', () => {
  const calls = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (url) => { calls.push(String(url)); return Promise.resolve({ ok: true, status: 204 }) }
  const proofReports = () => calls
    .map((url) => new URL(url, 'http://dsh.invalid'))
    .filter((url) => url.pathname === '/sokonanoda-client-report' && url.searchParams.get('stage') === 'proof-card')
  try {
    plugin.__test.resetProofCardReport()
    render(LearnCardFence(fenceProps('goal', STALE_GOAL, { inputActions: composerSeat().inputActions })))
    let reports = proofReports()
    expect(reports.length === 1, 'stale goal render must emit exactly one proof-card report, got ' + reports.length)
    const q = reports[0].searchParams
    expect(q.get('kind') === 'goal', 'report kind must be goal, got ' + q.get('kind'))
    expect(q.get('problem') === STALE_GOAL.problem, 'report problem must be the card anchor, got ' + q.get('problem'))
    expect(q.get('status') === 'stale', 'report status must be stale, got ' + q.get('status'))
    expect(q.get('cardstage') === '19', 'report cardstage must be 19, got ' + q.get('cardstage'))
    expect(q.get('diags') === '1', 'report diags must be the diagnostic count, got ' + q.get('diags'))
    expect(q.get('stale') === '1', 'report stale flag must be 1, got ' + q.get('stale'))
    const raw = calls.join('\n')
    for (const secret of ['旧步骤', encodeURIComponent('旧步骤'), 'And.right', '当前证明体', '逐点确界', '出路']) {
      expect(!raw.includes(secret), 'client-report must not carry note/message/title text: leaked ' + secret)
    }
    /* 同一内容重渲染 → 不重复上报（去重） */
    render(LearnCardFence(fenceProps('goal', STALE_GOAL, { inputActions: composerSeat().inputActions })))
    expect(proofReports().length === 1, 're-rendering the same card content must not spam proof-card reports')
    /* 内容不同（普通 open）→ 再报一条 */
    render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: composerSeat().inputActions })))
    reports = proofReports()
    expect(reports.length === 2, 'a distinct goal card content must report once, got ' + reports.length)
    expect(reports[1].searchParams.get('status') === 'open'
      && reports[1].searchParams.get('stale') === '0'
      && reports[1].searchParams.get('cardstage') === '2'
      && reports[1].searchParams.get('diags') === '0',
    'open goal report fields wrong: ' + reports[1].search)
    /* proof 卡也上报（kind=proof, problem=id） */
    render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions: composerSeat().inputActions })))
    reports = proofReports()
    expect(reports.length === 3, 'proof card render must report once, got ' + reports.length)
    expect(reports[2].searchParams.get('kind') === 'proof'
      && reports[2].searchParams.get('problem') === PROOF_CARD.id
      && reports[2].searchParams.get('status') === 'open',
    'proof card report fields wrong: ' + reports[2].search)
    /* 非 proof/goal 卡不上报 proof-card */
    render(LearnCardFence(fenceProps('question', QUESTION, { inputActions: composerSeat().inputActions, useInput: () => ({ phase: 'plain', draft: '' }) })))
    expect(proofReports().length === 3, 'other card kinds must not emit proof-card reports')
  } finally {
    globalThis.fetch = realFetch
    plugin.__test.resetProofCardReport()
  }
})

test('proof actions: Enter 提交 / Shift+Enter 换行 / 输入法组合中不提交；点击即发（清空输入框）', () => {
  /* 用户 2026-12-17：「点击按钮到发送，整个过程不是很丝滑」——补手感：
   * 输入框 Enter 直接提交（Shift+Enter 换行，输入法组合中不触发）。 */
  const { drafted, sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('proof', Object.assign({}, PROOF_CARD, { draft: 'apply Set.ext' }), { inputActions })))
  const input = actionNodes(view, 'proof-step-input')[0]
  expect(typeof input.props.onKeyDown === 'function', 'in-card step input must handle Enter')
  const key = (extra) => Object.assign({
    key: 'Enter', shiftKey: false, isComposing: false, prevented: false,
    preventDefault() { this.prevented = true },
  }, extra)
  const shift = key({ shiftKey: true })
  input.props.onKeyDown(shift)
  expect(sent.length === 0 && shift.prevented === false, 'Shift+Enter must insert a newline, not submit')
  const composing = key({ isComposing: true })
  input.props.onKeyDown(composing)
  expect(sent.length === 0, 'IME composition Enter must not submit')
  const enter = key({})
  input.props.onKeyDown(enter)
  expect(enter.prevented === true, 'Enter must prevent the default newline and submit')
  expect(sent.length === 1 && sent[0] === '> ' + PROOF_CARD.id + ' · 提交这一步 @' + TOKEN.proofCard + '\napply Set.ext',
    'Enter must send the tagged step + state token, got ' + JSON.stringify(sent))
  expect(drafted[drafted.length - 1] === '', 'composer cleared immediately after Enter submit')
})

test('proof steps display: 缩进规范化（单 bullet 展平 / 续行对齐 / cases 保留嵌套）', () => {
  /* 用户 2026-12-17：「证明过程的各个步骤缩进有问题，乱七八糟的，你看看刚刚的卡片」 */
  const messy = [
    'unfold IsInf',
    'constructor\n  · intro h c',
    'apply And.right h c',
    'intro a hFalse\n  exact @False.elim (r c a) hFalse',
    'intro c\n  intro hL\n  exact h c',
  ]
  const view = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 10, status: 'closed', tactics: messy, goals: [],
  }, { inputActions: composerSeat().inputActions })))
  const rows = byClass(view, 'dslc-tactic-row').map((row) => textOf(byClass(row, 'dslc-tactics-code')[0]))
  expect(rows.length === 5, 'expected five tactic rows, got ' + rows.length)
  expect(rows[1] === 'constructor\nintro h c',
    'single bullet must flatten and align to column 0, got ' + JSON.stringify(rows[1]))
  expect(rows[3] === 'intro a hFalse\nexact @False.elim (r c a) hFalse',
    'plain continuation lines must align with the first line, got ' + JSON.stringify(rows[3]))
  expect(rows[4] === 'intro c\nintro hL\nexact h c',
    'multi-line step must align to column 0, got ' + JSON.stringify(rows[4]))
  /* 有嵌套结构（cases | 分支 / have … := by）时保留相对缩进，只去公共前缀 */
  const nested = 'cases h with\n  | inl hA =>\n      intro hx\n      exact hA (And.left hx)\n  | inr hB =>\n      intro hx\n      exact hB (And.right hx)'
  const nestedView = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 1, status: 'open', tactics: [nested],
    goals: [{ goal: 'x ∈ Sᶜ', binders: [] }],
  }, { inputActions: composerSeat().inputActions })))
  expect(textOf(byClass(nestedView, 'dslc-tactics-code')[0]) === nested,
    'nested | branches must keep their relative indentation, got '
    + JSON.stringify(textOf(byClass(nestedView, 'dslc-tactics-code')[0])))
  /* proof 卡（resume 时的已落 tactic 单块）也走同一规范化 */
  const proofView = render(LearnCardFence(fenceProps('proof', Object.assign({}, PROOF_CARD, {
    tactics: ['unfold IsInf', 'constructor\n  · intro h c', 'intro c\n  intro hL\n  exact h c'],
  }), { inputActions: composerSeat().inputActions })))
  const block = textOf(byClass(proofView, 'dslc-tactics-code')[0])
  expect(block === 'unfold IsInf\nconstructor\nintro h c\nintro c\nintro hL\nexact h c',
    'proof card tactic block must be normalized too, got ' + JSON.stringify(block))
})

test('goal card: closed proof drops the input and offers 继续做题 / another exercise', () => {
  const { drafted, sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 5, status: 'closed', tactics: ['rfl'], goals: [],
  }, { inputActions })))
  const text = textOf(view)
  expect(text.includes('证明闭合'), 'closed card must say the proof is closed')
  expect(text.includes('没有剩余目标'), 'closed card must say no goals are left')
  expect(text.includes('继续做题'), 'closed card must offer the 继续做题 button (用户 2026-12-17)')
  expect(actionNodes(view, 'proof-step-input').length === 0, 'closed proof must not accept another step')
  expect(actionNodes(view, 'proof-submit').length === 0, 'closed proof must not offer submit')
  expect(actionNodes(view, 'proof-swap').length === 1, 'closed proof must still offer another exercise')
  const order = nodesOf(view)
    .filter((node) => node.type === 'button' && typeof node.props?.className === 'string'
      && node.props.className.includes('dslc-proof-btn'))
    .map((node) => node.props['data-action'])
  expect(JSON.stringify(order) === JSON.stringify(['proof-continue', 'proof-swap', 'proof-feedback']),
    'closed card buttons must be 继续做题 / 换题 / 反馈, got ' + JSON.stringify(order))
  /* 【继续做题】发纯文本 `继续做题`（quiz 快路径 next → 下一道选择题；不是证明 tag） */
  const cont = actionNodes(view, 'proof-continue')
  expect(cont.length === 1, 'closed proof must offer exactly one 继续做题 button')
  cont[0].props.onClick()
  expect(sent.length === 1 && sent[0] === '继续做题',
    '继续做题 must send the plain quiz command, got ' + JSON.stringify(sent))
  expect(drafted.includes('继续做题'), '继续做题 goes through the composer (setDraft + submit)')
  expect(drafted[drafted.length - 1] === '', 'composer cleared immediately after 继续做题 send')
})

test('goal card: skipped / note cards stay explicit cards (no free chat)', () => {
  const { sent, inputActions } = composerSeat()
  const skipped = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 0, status: 'skipped', tactics: [], goals: [],
    note: '已跳过这道证明题。点【继续做题】回选择题，或说「证明题」再来一道。',
  }, { inputActions })))
  expect(textOf(skipped).includes('已跳过这道题'), 'skipped card must show its status')
  expect(actionNodes(skipped, 'proof-step-input').length === 0, 'skipped card must not accept steps')
  expect(actionNodes(skipped, 'proof-feedback').length === 1, 'skipped card must still offer 反馈')
  const skippedCont = actionNodes(skipped, 'proof-continue')
  expect(skippedCont.length === 1, 'skipped card must offer 继续做题')
  skippedCont[0].props.onClick()
  expect(sent.length === 1 && sent[0] === '继续做题',
    'skipped 继续做题 must send the plain quiz command, got ' + JSON.stringify(sent))
  const note = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 1, status: 'note', tactics: ['apply Set.ext'],
    goals: [], note: '这一步没翻成可执行的 tactic：没有判分、也没有改状态。', draft: '讲讲',
  }, { inputActions })))
  expect(textOf(note).includes('这一步没落成 tactic'), 'note card must show its status')
  expect(actionNodes(note, 'proof-step-input').length === 1, 'note card keeps the step input for another try')
})

test('proof cards without a composer stay display-only (no dead controls)', () => {
  const proofView = render(LearnCardFence(fenceProps('proof', PROOF_CARD)))
  const goalView = render(LearnCardFence(fenceProps('goal', PROOF_GOAL)))
  const actions = nodesOf(proofView).concat(nodesOf(goalView))
    .filter((node) => typeof node.props?.['data-action'] === 'string' && node.props['data-action'].startsWith('proof-'))
  expect(actions.length === 0, 'without inputActions there must be no proof controls')
})

test('proof card CSS rules and locale keys exist', () => {
  for (const selector of ['.dslc-chip{', '.dslc-goal{', '.dslc-hyp{', '.dslc-diag{',
    '.dslc-proof-input{', '.dslc-proof-btn{', '.dslc-tactic-row{', '.dslc-proof-hint{',
    '.dslc-diag-details{', '.dslc-diag-details-summary{', '.dslc-diag-details-body{',
    '.dslc-diag-hint{', '.dslc-goal-meta{', '.dslc-tactic-row-latest{',
    '.dslc-pending-plan{', '.dslc-pending-plan-text{', '.dslc-pending-plan-goal{', '.dslc-pending-plan-status{']) {
    expect(cardCss.includes(selector), 'stylesheet missing ' + selector)
  }
  /* #366：待执行计划块——虚线框 + 圆角 + 内边距 + 可换行正文（与 suggestion 实线框区分）。 */
  const pendingPlanRule = cssRule('.dslc-pending-plan')
  for (const needle of ['display:flex', 'flex-direction:column', 'padding:8px 10px', 'border:1px dashed', 'border-radius:8px', 'background:rgba(11,87,208,.04)']) {
    expect(pendingPlanRule.includes(needle), '.dslc-pending-plan missing ' + needle)
  }
  for (const needle of ['white-space:pre-wrap', 'overflow-wrap:anywhere']) {
    expect(cssRule('.dslc-pending-plan-text').includes(needle), '.dslc-pending-plan-text missing ' + needle)
  }
  expect(cssRule('.dslc-pending-plan-goal').includes('overflow-wrap:anywhere'), '.dslc-pending-plan-goal must allow long target goals to wrap')
  expect(cardCss.includes('.dslc-pending-plan-status[data-pending-plan-status="ready"]{'), 'ready plan status accent rule missing')
  /* 2026-12-17 手感微交互：按压/禁用/发送中呼吸态、卡片入场、减少动效偏好 */
  for (const selector of ['.dslc-proof-btn:active:not(:disabled)', '.dslc-proof-btn:hover:not(:disabled)',
    '.dslc-proof-btn.is-sending{', '@keyframes dslc-btn-pulse{', '@keyframes dslc-fence-in{',
    '@media (prefers-reduced-motion: reduce)', '.dslc-proof-input:focus{',
    '.dslc-stream-bar{', '@keyframes dslc-stream-sweep{', '.dslc-stream-skeleton{',
    '.dslc-skel-line{', '@keyframes dslc-skel-shimmer{']) {
    expect(cardCss.includes(selector), 'stylesheet missing micro-interaction rule ' + selector)
  }
  expect(zh.streamingCardLabel === '正在生成卡片…' && en.streamingCardLabel === 'Building card…',
    'streaming card label locale keys must exist')
  expect(!cardCss.includes('.dslc-tactic-btn'), 'the removed rewind button CSS must be deleted')
  for (const dict of [zh, en]) {
    for (const key of ['proofChip', 'proofInitialGoal', 'proofSubmit', 'proofHint', 'proofSkip',
      'proofSwap', 'proofContinue', 'proofContinueHint', 'proofFeedback', 'proofFeedbackHint', 'proofSent', 'proofStepPlaceholder', 'proofHintsTitle',
      'goalTactics', 'goalStage', 'goalStatusOpen', 'goalStatusClosed', 'goalStatusRejected',
      'goalStatusNote', 'goalStatusSkipped', 'goalStatusStale', 'goalStatusError', 'goalClosedNote',
      'goalDiagnostics', 'goalLine', 'goalStep', 'goalElapsedMs', 'goalAttempts', 'diagDetails', 'diagHintLabel',
      'proofStaleRewind', 'proofStaleRewindStart', 'proofStaleRewindHint', 'proofStaleRewindStartHint',
      'pendingPlanTitle', 'pendingPlanReady', 'pendingPlanWait', 'pendingPlanTarget',
      'proofPlanExecute', 'proofPlanExecuteHint', 'proofPlanCancel', 'proofPlanCancelHint']) {
      expect(typeof dict[key] === 'string' && dict[key] !== '', 'locale missing ' + key)
    }
    for (const key of ['proofUndo', 'proofUndoHint', 'proofRewindTo', 'proofRewindHint']) {
      expect(dict[key] === undefined, 'removed locale key must be deleted: ' + key)
    }
  }
  /* #325: 提交按钮短文案 + 反馈提示改成「直接发送」；词典不再提「填进输入框」 */
  expect(zh.proofSubmit === '提交', 'zh proofSubmit must be 提交, got ' + JSON.stringify(zh.proofSubmit))
  expect(en.proofSubmit === 'Submit', 'en proofSubmit must be Submit, got ' + JSON.stringify(en.proofSubmit))
  expect(zh.proofSubmitHint === '把这一步交给内核判卷；判不过会回诊断，证明体保持在上一步',
    'zh proofSubmitHint drifted: ' + JSON.stringify(zh.proofSubmitHint))
  expect(zh.proofFeedbackHint
    === '点一下直接发送「反馈证明卡 bug（…）：」+ 现场摘要给主模型（不判分、不推进证明）；有补充再追一句',
  'zh proofFeedbackHint drifted: ' + JSON.stringify(zh.proofFeedbackHint))
  expect(en.proofFeedbackHint
    === 'Click to send a proof-card bug report plus a short site summary to the main model right away (no grading, no proof step); add details in a follow-up message',
  'en proofFeedbackHint drifted: ' + JSON.stringify(en.proofFeedbackHint))
  for (const dict of [zh, en]) {
    expect(!dict.proofFeedbackHint.includes('填进输入框'),
      'proofFeedbackHint must not mention 填进输入框: ' + dict.proofFeedbackHint)
  }
  /* #366：待执行计划文案（zh 按契约逐字钉死；en 同键 + 占位符 {k}/{n}）。 */
  expect(zh.pendingPlanTitle === '待执行计划（目标 {k}/{n}）',
    'zh pendingPlanTitle drifted: ' + JSON.stringify(zh.pendingPlanTitle))
  expect(en.pendingPlanTitle === 'Pending plan (goal {k}/{n})',
    'en pendingPlanTitle drifted: ' + JSON.stringify(en.pendingPlanTitle))
  expect(zh.pendingPlanReady === '目标已轮到：点【执行计划】立即追加这组步骤，或等它随下一步自动执行。',
    'zh pendingPlanReady drifted: ' + JSON.stringify(zh.pendingPlanReady))
  expect(zh.pendingPlanWait === '完成当前目标 1/{n} 后自动执行（本子集不能跨目标跳转）；也可先发「执行计划」查看状态，或「取消计划」。',
    'zh pendingPlanWait drifted: ' + JSON.stringify(zh.pendingPlanWait))
  expect(zh.pendingPlanTarget === '目标 {k}：', 'zh pendingPlanTarget drifted: ' + JSON.stringify(zh.pendingPlanTarget))
  expect(zh.proofPlanExecute === '执行计划' && en.proofPlanExecute === 'Execute plan',
    'proofPlanExecute locale drifted: ' + JSON.stringify([zh.proofPlanExecute, en.proofPlanExecute]))
  expect(zh.proofPlanCancel === '取消计划' && en.proofPlanCancel === 'Cancel plan',
    'proofPlanCancel locale drifted: ' + JSON.stringify([zh.proofPlanCancel, en.proofPlanCancel]))
  expect(en.pendingPlanWait.includes('1/{n}') && en.pendingPlanTarget.includes('{k}'),
    'en plan placeholders must keep {n} / {k}')
})


test('progress fence renders summary, chapter bars, heat cells, hotspots and recent dots', () => {
  const view = render(LearnCardFence({
    lang: 'learn-card',
    code: JSON.stringify({ kind: 'progress', payload: PROGRESS }),
    streaming: false,
    t: translator(zh),
  }))
  oneByClass(view, 'dslc-fence')
  const text = textOf(view)
  for (const needle of ['学习进展', '连对', '27', '正确率', '90%', '知识点覆盖', '45%', '已答题', '章节进展', 'I.1', '掌握热力', '建议关注', '⑥ 关系', '刚起步', '最近', '学习地图', '已解 13', '探针中 37', '待做 45', '薄弱 1', '代码 2/916', '闯关', '⑦ 函数', '7/12 题']) {
    expect(text.includes(needle), 'progress card missing ' + needle)
  }
  expect(byClass(view, 'dslc-stat').length === 4, 'expected 4 summary stats')
  expect(byClass(view, 'dslc-map').length === 1, 'expected one learning-map line')
  expect(byClass(view, 'dslc-chapter').length === 1, 'expected one chapter row')
  expect(byClass(view, 'dslc-cell').length >= 2, 'expected heat cells')
  expect(byClass(view, 'dslc-hot').length === 1, 'expected one hotspot row')
  expect(byClass(view, 'dslc-path').length === 1, 'expected one 闯关 progress line')
  expect(byClass(view, 'dslc-dot').length === 2, 'expected two recent dots')
  expect(nodesOf(view).every((node) => node.type !== 'button'), 'cards stay non-interactive')
})

test('progress card CSS rules exist', () => {
  for (const selector of ['.dslc-stats{', '.dslc-stat{', '.dslc-map{', '.dslc-bar{', '.dslc-heat-row{',
    '.dslc-cell{', '.dslc-legend{', '.dslc-hotspots{', '.dslc-hot{', '.dslc-dot{']) {
    expect(cardCss.includes(selector), 'stylesheet missing ' + selector)
  }
  expect(cssRule('.dslc-cell').includes('width:14px'), 'heat cell must be a compact square')
})

test('fast-path cards drop the ⚡ 快思考 badge for every card kind and streaming (#315)', () => {
  for (const [kind, payload] of [['question', QUESTION], ['knowledge', KNOWLEDGE], ['lesson', LESSON],
    ['progress', PROGRESS], ['code', CODE], ['proof', PROOF_CARD], ['goal', PROOF_GOAL]]) {
    const view = render(LearnCardFence(fenceProps(kind, payload)))
    expect(byClass(view, 'dslc-fast-badge').length === 0, kind + ' card must not carry a fast-path badge')
    expect(byClass(view, 'dslc-fast-row').length === 0, kind + ' card must not render a fast-row wrapper')
    expect(!textOf(view).includes('快思考'), kind + ' card must not show 快思考 text')
    expect(!textOf(view).includes('⚡'), kind + ' card must not show the ⚡ glyph')
  }
  const streaming = render(LearnCardFence(fenceProps('question', QUESTION, {
    code: '{"kind":"question"',
    streaming: true,
  })))
  expect(byClass(streaming, 'dslc-stream-skeleton').length === 1, 'streaming early payload shows the skeleton')
  expect(byClass(streaming, 'dslc-fast-badge').length === 0, 'streaming skeleton card must not carry a badge')
  expect(!cardCss.includes('.dslc-fast-badge{'), 'fast badge CSS rule must be removed')
  expect(!cardCss.includes('.dslc-fast-row{'), 'fast row CSS rule must be removed')
  expect(!Object.prototype.hasOwnProperty.call(zh, 'fastBadge'), 'zh dictionary must drop fastBadge')
  expect(!Object.prototype.hasOwnProperty.call(en, 'fastBadge'), 'en dictionary must drop fastBadge')
  for (const token of ['fastRow', 'fastBadge', 'dslc-fast-row', 'dslc-fast-badge', '⚡ 快思考', '我不知道']) {
    expect(!source.includes(token), 'client source must not keep the legacy token ' + JSON.stringify(token))
  }
  expect(!cardCss.includes('.dslc-skip-options'), 'the old separate skip list CSS rule must be removed')
  expect(!cardCss.includes('.dslc-opt-skip{') && !cardCss.includes('.dslc-letter-hint'),
    'the old dashed hint-row CSS rules must be removed')
  expect(cardCss.includes('.dslc-open-hint{'), 'open-hint CSS rule missing')
  expect(cardCss.includes('.dslc-bold{'), 'bold CSS rule missing')
  expect(cardCss.includes('.dslc-question-actions{'), 'action group CSS rule missing')
})

/* --------------------------------------------------------- exercise panel */

const { exercisePanelView, ExercisePanelTitle, PANEL_TYPE_ID } = plugin.__test

function panelView(attempt, extra) {
  return render(exercisePanelView(Object.assign({
    t: translator(zh),
    phase: 'ready',
    exercise: CODE,
    code: CODE.template,
    attempt,
    busy: false,
    errorMessage: '',
    onCode: () => {},
    onRun: () => {},
    onReset: () => {},
    onRetry: () => {},
  }, extra || {})))
}

test('exercise panel: loads the trusted template into a real editor and offers Run', () => {
  const view = panelView(null)
  const root = view
  expect(root.props['data-panel-state'] === 'ready', 'panel must enter the ready state')
  expect(root.props['data-exercise-id'] === CODE.id, 'panel root must name the exercise id')
  const text = textOf(view)
  for (const needle of ['代码练习', '元素落在子集里。', '思路', '编辑声明', '运行（真内核判卷）', '恢复模板']) {
    expect(text.includes(needle), 'panel missing ' + needle)
  }
  const editor = nodesOf(view).find((node) => node.props?.['data-exercise-editor'] === '1')
  expect(editor !== undefined, 'panel must render a real editor')
  expect(editor.props.value === CODE.template, 'editor must start from the trusted template')
  expect(editor.props.readOnly !== true, 'editor must be editable')
  const run = nodesOf(view).find((node) => node.props?.['data-action'] === 'run-exercise')
  expect(run !== undefined && typeof run.props.onClick === 'function', 'Run must be clickable')
  expect(nodesOf(view).every((node) => node.props?.['data-panel-result'] === undefined), 'no result before a run')
})

test('exercise panel: a pass comes only from the kernel result', () => {
  const view = panelView({ phase: 'done', result: {
    ok: true,
    passed: true,
    target: 'mem_of_subset',
    checked: ['mem_of_subset'],
    open: [],
    diagnostics: [],
    exampleChecked: 0,
  } })
  const result = nodesOf(view).find((node) => node.props?.['data-panel-result'] === 'pass')
  expect(result !== undefined, 'a kernel pass must render the pass box')
  const text = textOf(view)
  for (const needle of ['通过（真内核判卷）', 'mem_of_subset', 'open：0', 'diagnostic：0']) {
    expect(text.includes(needle), 'pass box missing ' + needle)
  }
})

test('exercise panel: diagnostics, sorry and service failures never show a pass', () => {
  const failed = panelView({ phase: 'done', result: {
    ok: true,
    passed: false,
    target: 'mem_of_subset',
    checked: [],
    open: [],
    diagnostics: [{ code: 'elab-tactic-failed', message: '期望 x ∈ C，实际是 x ∈ B', line: 6 }],
  } })
  const failBox = nodesOf(failed).find((node) => node.props?.['data-panel-result'] === 'fail')
  expect(failBox !== undefined, 'a kernel rejection must render the fail box')
  const failText = textOf(failed)
  for (const needle of ['还没通过', '目标', 'elab-tactic-failed', '第 6 行', '期望 x ∈ C']) {
    expect(failText.includes(needle), 'fail box missing ' + needle)
  }
  expect(!failText.includes('✅'), 'a rejection must not claim a pass')
  expect(nodesOf(failed).every((node) => node.props?.['data-panel-result'] !== 'pass'), 'a rejection must not render a pass box')

  const sorry = panelView({ phase: 'done', result: {
    ok: true, passed: false, target: 'mem_of_subset', checked: [], open: ['mem_of_subset'], diagnostics: [],
  } })
  expect(textOf(sorry).includes('还是 sorry'), 'an open target must explain the sorry')

  const service = panelView({ phase: 'error', message: 'timeout' })
  const errorBox = nodesOf(service).find((node) => node.props?.['data-panel-result'] === 'error')
  expect(errorBox !== undefined, 'a service failure must render the unavailable box')
  expect(textOf(service).includes('判卷服务不可用'), 'service failure must be explicit')
  expect(textOf(service).includes('timeout'), 'service failure must keep the Host reason')
  expect(!textOf(service).includes('通过（真内核判卷）'), 'a service failure must never look like a pass')
})

test('exercise panel: user-level submission errors are explicit, not infrastructure failures', () => {
  const mismatch = panelView({ phase: 'done', result: { ok: false, code: 'name-mismatch', expectedName: 'mem_of_subset', foundName: 'foo' } })
  expect(textOf(mismatch).includes('声明名对不上'), 'name mismatch must be explained')
  expect(textOf(mismatch).includes('mem_of_subset'), 'name mismatch must name the expected declaration')
  expect(textOf(mismatch).includes('还没通过'), 'a rejected submission stays "not passed yet"')
})

test('exercise panel: load failure is explicit and retryable', () => {
  const view = render(exercisePanelView({
    t: translator(zh), phase: 'error', exercise: null, code: '', attempt: null, busy: false,
    errorMessage: 'not-found', onRetry: () => {},
  }))
  expect(view.props['data-panel-state'] === 'error', 'load failure state missing')
  const text = textOf(view)
  expect(text.includes('题目加载失败') && text.includes('not-found'), 'load failure text missing: ' + text)
  const retry = nodesOf(view).find((node) => node.props?.['data-action'] === 'retry-exercise-load')
  expect(retry !== undefined && typeof retry.props.onClick === 'function', 'load failure must offer retry')
})

test('exercise panel: chip title prefers the exercise title from navigation params', () => {
  const chip = ExercisePanelTitle({
    useTabInfo: () => ({ tab: { navigation: { params: { title: '子集传递' } } } }),
    t: translator(zh),
  })
  expect(textOf(chip) === '子集传递', 'chip must show the exercise title')
  const fallback = ExercisePanelTitle({ useTabInfo: () => ({ tab: { navigation: { params: {} } } }), t: translator(zh) })
  expect(textOf(fallback) === zh.panelTitle, 'chip must fall back to the panel title')
})

test('exercise panel CSS rules exist (surface, editor, result states)', () => {
  for (const selector of ['.dslc-panel{', '.dslc-panel-editor{', '.dslc-panel-run{',
    '.dslc-panel-open{', '.dslc-panel-result[data-state="pass"]{', '.dslc-panel-result[data-state="fail"]{',
    '.dslc-panel-result[data-state="error"]{']) {
    expect(cardCss.includes(selector), 'stylesheet missing ' + selector)
  }
})


/* ----------------------------- #357 A/B/C: suggestion / reopen / confirm / consult ----------------------------- */

const SMART_ANCHOR = PROOF_GOAL.problem

function suggestionPayload(extra) {
  return Object.assign({}, PROOF_GOAL, {
    status: 'note',
    stage: 3,
    tactics: ['apply Set.ext', 'intro x'],
    note: "还差 1 个目标（当前目标：`x ∈ Aᶜ ∩ Bᶜ`）。可选下一步：`exact hwc' a`（这一步可以闭合）——假设 `hwc'` 对 `a` 正好给出目标。",
    suggestion: { step: "exact hwc' a", why: "假设 `hwc'` 对 `a` 正好给出目标。", closes: true, family: 'pi-exact', source: 'advisor' },
  }, extra || {})
}

function closedPayload(extra) {
  return Object.assign({}, PROOF_GOAL, {
    status: 'closed',
    stage: 4,
    tactics: ['apply Set.ext', 'intro x', "exact hwc' a"],
    goals: [],
    note: '证明闭合！点【继续做题】回选择题，或【换题】再来一道证明题。',
    reopen: 3,
    canReopen: true,
  }, extra || {})
}

const CONFIRM_PAYLOAD = Object.assign({}, PROOF_GOAL, {
  status: 'confirm',
  stage: 19,
  note: '要回到最初（清空当前 19 步）吗？点【回到第 0 步】确认；或说「撤销一步」只退一步。',
  confirm: {
    actions: [
      { label: '回到第 0 步', tag: '回到第 0 步', action: 'proof-confirm', primary: true },
      { label: '撤销闭合', tag: '撤销闭合', action: 'proof-confirm', primary: false },
    ],
  },
})

test('suggestion block (#357 C): step + why + 确认闭合 sends the literal step and clears the draft', () => {
  const { drafted, sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', suggestionPayload(), { inputActions })))
  const blocks = byClass(view, 'dslc-suggestion')
  expect(blocks.length === 1, 'one suggestion block expected, got ' + blocks.length)
  const roots = nodesOf(view).filter((node) => node.props?.['data-suggestion'] === '1')
  expect(roots.length === 1, 'expected one [data-suggestion="1"] root, got ' + roots.length)
  expect(roots[0].props['data-suggestion-closes'] === '1', 'closing suggestion must carry data-suggestion-closes="1"')
  const stepNode = nodesOf(view).find((node) => node.props?.['data-suggestion-step'] === '1')
  expect(stepNode !== undefined && textOf(stepNode).includes("exact hwc' a"), 'suggestion step text missing')
  const whyNode = nodesOf(view).find((node) => node.props?.['data-suggestion-why'] === '1')
  expect(whyNode !== undefined && textOf(whyNode).includes("假设 hwc' 对 a 正好给出目标"), 'suggestion why text missing')
  const buttons = actionNodes(view, 'proof-use-suggestion')
  expect(buttons.length === 1, 'exactly one proof-use-suggestion button expected')
  expect(textOf(buttons[0]).trim() === '确认闭合', 'closing suggestion label must be 确认闭合, got ' + JSON.stringify(textOf(buttons[0]).trim()))
  expect(buttons[0].props['data-closes'] === '1', 'closing button must expose data-closes="1"')
  buttons[0].props.onClick()
  expect(sent.length === 1, 'click must send exactly once')
  expect(sent[0] === "> " + SMART_ANCHOR + " · 提交这一步 @" + TOKEN.suggestion + "\nexact hwc' a", 'literal step tag mismatch: ' + JSON.stringify(sent[0]))
  expect(drafted[drafted.length - 1] === '', 'draft must be cleared after sending')
  expect(byClass(view, 'dslc-goal').length >= 1, 'goal card structure must stay intact')
})

test('suggestion block (#357 C): non-closing suggestion uses 用这一步 and no closes marker', () => {
  const { sent, inputActions } = composerSeat()
  const payload = suggestionPayload({ suggestion: { step: 'intro z', why: '先引入参数', closes: false, family: 'intro', source: 'advisor' } })
  const view = render(LearnCardFence(fenceProps('goal', payload, { inputActions })))
  const buttons = actionNodes(view, 'proof-use-suggestion')
  expect(buttons.length === 1, 'non-closing suggestion button missing')
  expect(textOf(buttons[0]).trim() === '用这一步', 'non-closing label must be 用这一步, got ' + JSON.stringify(textOf(buttons[0]).trim()))
  const root = nodesOf(view).find((node) => node.props?.['data-suggestion'] === '1')
  expect(root !== undefined && root.props['data-suggestion-closes'] === undefined, 'non-closing suggestion must not set data-suggestion-closes')
  expect(buttons[0].props['data-closes'] === '0', 'non-closing button must expose data-closes="0"')
  buttons[0].props.onClick()
  expect(sent[0] === "> " + SMART_ANCHOR + " · 提交这一步 @" + TOKEN.suggestion + "\nintro z", 'non-closing send mismatch: ' + JSON.stringify(sent[0]))
})

test('hint card (#357 C): advisor step folds into details[data-hint-suggestion="1"] with course hints first', () => {
  const { sent, inputActions } = composerSeat()
  const payload = suggestionPayload({
    hints: [{ label: '思路', body: '先把目标展开成逐点命题。' }, { label: '关键件', body: "用 hwc' 的逐点式。" }],
    hintSuggestionFolded: true,
    note: '课程提示（不含答案）：按「思路 → 目标形态 → 关键件」看。',
  })
  const view = render(LearnCardFence(fenceProps('goal', payload, { inputActions })))
  const text = textOf(view)
  expect(text.includes('课程提示'), 'hint chip must read 课程提示; got: ' + text.slice(0, 80))
  expect(!text.includes('这一步没落成 tactic'), 'hint card must not reuse the fallback note chip')
  expect(text.includes('先把目标展开成逐点命题'), 'course hints must render')
  const details = nodesOf(view).filter((node) => node.type === 'details' && node.props?.['data-hint-suggestion'] === '1')
  expect(details.length === 1, 'details[data-hint-suggestion="1"] missing')
  const summary = nodesOf(view).find((node) => node.type === 'summary')
  expect(summary !== undefined && textOf(summary).includes('可选下一步（1 步）'), 'fold summary must explain the optional next step')
  expect(summary !== undefined && textOf(summary).includes('先按课程提示想'), 'fold summary must tell learners to think with hints first')
  expect(nodesOf(view).some((node) => node.props?.['data-suggestion-step'] === '1'), 'folded suggestion step missing')
  const useButton = actionNodes(view, 'proof-use-suggestion')[0]
  expect(useButton !== undefined, 'folded suggestion button missing')
  useButton.props.onClick()
  expect(sent[0] === "> " + SMART_ANCHOR + " · 提交这一步 @" + TOKEN.suggestion + "\nexact hwc' a", 'folded suggestion click must send the literal step')
})

test('closed card (#357 C): 撤销闭合 button order, data-reopen, sends 撤销闭合, English label', () => {
  const { sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', closedPayload(), { inputActions })))
  const actions = nodesOf(view)
    .filter((node) => node.type === 'button' && typeof node.props?.['data-action'] === 'string' && node.props['data-action'].startsWith('proof-'))
    .map((node) => node.props['data-action'])
  expect(actions.join(',') === 'proof-continue,proof-reopen,proof-swap,proof-feedback',
    'closed card button order must be continue → reopen → swap → feedback, got ' + actions.join(','))
  const reopen = actionNodes(view, 'proof-reopen')[0]
  expect(reopen !== undefined, 'proof-reopen button missing on a closed card with reopen')
  expect(reopen.props['data-reopen'] === '3', 'data-reopen must carry the target step, got ' + reopen.props['data-reopen'])
  expect(textOf(reopen).includes('撤销闭合'), 'reopen label must read 撤销闭合')
  expect(textOf(reopen).includes('撤销闭合') && reopen.props.title.includes('第 3 步'), 'reopen title must name the target step')
  reopen.props.onClick()
  expect(sent.length === 1 && sent[0] === '> ' + SMART_ANCHOR + ' · 撤销闭合 @' + TOKEN.closed4, 'reopen click send mismatch: ' + JSON.stringify(sent))
  /* English locale. */
  const enView = render(LearnCardFence(fenceProps('goal', closedPayload(), { inputActions: composerSeat().inputActions, t: translator(en) })))
  expect(textOf(actionNodes(enView, 'proof-reopen')[0]).includes('Undo close'), 'English reopen label must be "Undo close"')
  /* Old closed card without reopen: no dead button (existing order test covers the rest). */
  const oldClosed = Object.assign({}, PROOF_GOAL, { status: 'closed', stage: 3, goals: [], note: '证明闭合！' })
  const oldView = render(LearnCardFence(fenceProps('goal', oldClosed, { inputActions: composerSeat().inputActions })))
  expect(actionNodes(oldView, 'proof-reopen').length === 0, 'closed card without reopen/canReopen must not show 撤销闭合')
})

test('closed card (#357 C): closeOrigin is exposed as data-close-origin', () => {
  const view = render(LearnCardFence(fenceProps('goal', closedPayload({ closeOrigin: 'claim' }), { inputActions: composerSeat().inputActions })))
  const marked = nodesOf(view).filter((node) => node.props?.['data-close-origin'] === 'claim')
  expect(marked.length === 1, 'expected one [data-close-origin="claim"] node, got ' + marked.length)
  const plain = render(LearnCardFence(fenceProps('goal', closedPayload(), { inputActions: composerSeat().inputActions })))
  expect(nodesOf(plain).every((node) => node.props?.['data-close-origin'] === undefined), 'ordinary close must not set data-close-origin')
})

test('confirm card (#357 C): 请确认 chip, no input/submit/hint, confirm buttons send their tags', () => {
  const { sent, inputActions } = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', CONFIRM_PAYLOAD, { inputActions })))
  const text = textOf(view)
  expect(text.includes('请确认'), 'confirm card chip must read 请确认; got: ' + text.slice(0, 80))
  expect(text.includes('要回到最初（清空当前 19 步）吗？'), 'confirm note must render')
  for (const action of ['proof-step-input', 'proof-submit', 'proof-hint', 'proof-skip', 'proof-continue']) {
    expect(actionNodes(view, action).length === 0, 'confirm card must not show ' + action)
  }
  expect(actionNodes(view, 'proof-swap').length === 1, 'confirm card keeps 换题')
  expect(actionNodes(view, 'proof-feedback').length === 1, 'confirm card keeps 反馈')
  const buttons = actionNodes(view, 'proof-confirm')
  expect(buttons.length === 2, 'confirm card must render 2 confirm buttons, got ' + buttons.length)
  expect(buttons[0].props['data-confirm-tag'] === '回到第 0 步', 'first confirm tag mismatch')
  expect(textOf(buttons[0]).trim() === '回到第 0 步', 'first confirm label mismatch')
  expect(buttons[1].props['data-confirm-tag'] === '撤销闭合', 'second confirm tag mismatch')
  buttons[0].props.onClick()
  expect(sent.length === 1 && sent[0] === '> ' + SMART_ANCHOR + ' · 回到第 0 步 @' + TOKEN.confirm19, 'confirm click send mismatch: ' + JSON.stringify(sent))
  buttons[1].props.onClick()
  expect(sent.length === 2 && sent[1] === '> ' + SMART_ANCHOR + ' · 撤销闭合 @' + TOKEN.confirm19, 'second confirm click send mismatch: ' + JSON.stringify(sent))
})

test('consult cards (#357 C): kind chips, data-consult-kind, goals fallback, why explanation + lastReject', () => {
  const inputActions = composerSeat().inputActions
  /* next: consult.goals fallback (no payload.goals), chip 下一步建议 + suggestion block. */
  const nextPayload = Object.assign({}, PROOF_GOAL, {
    status: 'note', stage: 19, tactics: [], goals: [], diagnostics: [],
    note: "还差 1 个目标（当前目标：`r (w a) (c a)`）。可选下一步：`exact hwc' a`（这一步可以闭合）——假设 `hwc'` 对 `a` 正好给出目标。",
    suggestion: { step: "exact hwc' a", why: "假设 `hwc'` 对 `a` 正好给出目标。", closes: true, source: 'advisor' },
    consult: { kind: 'next', goals: ['r (w a) (c a)'], lastReject: null },
  })
  const nextView = render(LearnCardFence(fenceProps('goal', nextPayload, { inputActions })))
  expect(textOf(nextView).includes('下一步建议'), 'next consult chip must read 下一步建议')
  expect(!textOf(nextView).includes('这一步没落成 tactic'), 'consult note card must not use the fallback note chip')
  expect(byClass(nextView, 'dslc-consult').length === 1, 'one .dslc-consult block expected')
  expect(byClass(nextView, 'dslc-consult')[0].props['data-consult-kind'] === 'next', '.dslc-consult must carry data-consult-kind="next"')
  expect(textOf(nextView).includes('r (w a) (c a)'), 'consult.goals fallback must render as goal text')
  expect(actionNodes(nextView, 'proof-use-suggestion').length === 1, 'consult suggestion must offer its use button')
  expect(actionNodes(nextView, 'proof-step-input').length === 1, 'note card keeps its step input')

  /* check. */
  const checkPayload = Object.assign({}, nextPayload, {
    suggestion: undefined,
    note: '还差 1 个目标（当前目标：`r (w a) (c a)`）；证明还没闭合。',
    consult: { kind: 'check', goals: ['r (w a) (c a)'], lastReject: null },
  })
  const checkView = render(LearnCardFence(fenceProps('goal', checkPayload, { inputActions })))
  expect(textOf(checkView).includes('检查结果'), 'check consult chip must read 检查结果')
  expect(byClass(checkView, 'dslc-consult')[0].props['data-consult-kind'] === 'check', 'check consult data attr missing')
  expect(actionNodes(checkView, 'proof-use-suggestion').length === 0, 'check without suggestion must not show a suggestion button')

  /* meta (#361): read-only original-question explanation — chip must not say a step failed. */
  const metaPayload = Object.assign({}, nextPayload, {
    suggestion: undefined,
    note: '是的，这张证明卡就是由原选择题现场转出的同一道题：原选择题「I.11.symdiff-4」：`A △ univ` 与下面哪个集合相等？（正确选项：B. `Aᶜ`，读作 `A △ univ = Aᶜ`）；当前证明题：`symmDiff_univ`：`symmDiff α A (@Set.univ α) = (fun (x : α) => ¬ (A x))`。 没有改证明体（仍停在第 1 步，还差 1 个目标），也没有判分、没有调用翻译器。',
    consult: { kind: 'meta', goals: ['r (w a) (c a)'], lastReject: null },
  })
  const metaView = render(LearnCardFence(fenceProps('goal', metaPayload, { inputActions })))
  expect(textOf(metaView).includes('只读说明'), 'meta consult chip must read 只读说明')
  expect(!textOf(metaView).includes('这一步没落成 tactic'), 'meta consult card must not use the fallback note chip')
  expect(byClass(metaView, 'dslc-consult')[0].props['data-consult-kind'] === 'meta', 'meta consult data attr missing')
  expect(textOf(metaView).includes('没有改证明体'), 'meta note text must render')

  /* why: explanation + lastReject summary + diagnostics preserved. */
  const whyPayload = {
    problem: SMART_ANCHOR,
    coach: true,
    stage: 19,
    status: 'note',
    tactics: [],
    goals: [],
    diagnostics: [{ code: 'tactic-missing-arg', line: 0, message: '`exact` 后面需要一个项；例如 `exact hwc\' a`（结论已经由假设给出时可写 `exact <假设名>`）' }],
    note: "上一步 「exact」 被拒：少了实参：`exact` / `apply` / `cases` 后面要跟一个项、引理或假设名，所以内核没法判这一步。 证明体仍停在第 19 步，还差 1 个目标。 可以先试下面这条已通过内核验证的一步：`exact hwc' a`。",
    suggestion: { step: "exact hwc' a", why: '假设 `hwc\'` 对 `a` 正好给出目标。', closes: true, source: 'advisor' },
    consult: {
      kind: 'why',
      goals: ['r (w a) (c a)'],
      explanation: "上一步 「exact」 被拒：少了实参：`exact` / `apply` / `cases` 后面要跟一个项、引理或假设名，所以内核没法判这一步。 证明体仍停在第 19 步，还差 1 个目标。",
      lastReject: { step: 'exact', stage: 19, instruction: 'exact', diagnostics: [{ code: 'tactic-missing-arg', message: '缺少实参' }] },
    },
  }
  const whyView = render(LearnCardFence(fenceProps('goal', whyPayload, { inputActions })))
  const whyText = textOf(whyView)
  expect(whyText.includes('为什么错'), 'why consult chip must read 为什么错')
  expect(whyText.includes('少了实参'), 'why note must carry the plain-language explanation')
  expect(nodesOf(whyView).some((node) => node.props?.['data-consult-last-reject'] === '1'), 'why card must expose [data-consult-last-reject]')
  expect(whyText.includes('上次被拒：') && whyText.includes('exact'), 'why card must name the last rejected step')
  expect(byClass(whyView, 'dslc-diag').length === 1, 'why card must keep its diagnostics')
  expect(textOf(oneByClass(whyView, 'dslc-diag')).includes('tactic-missing-arg'), 'why diagnostics must keep the code')
  /* Explanation must not be duplicated when the note already carries it. */
  expect(whyText.split('少了实参').length - 1 === 1, 'explanation must not be rendered twice')
  expect(actionNodes(whyView, 'proof-use-suggestion').length === 1, 'why card must offer the verified suggestion')
})

test('proof-smart cards stay display-only without a composer (#357)', () => {
  const payloads = [
    suggestionPayload(),
    suggestionPayload({ hintSuggestionFolded: true }),
    closedPayload({ closeOrigin: 'claim' }),
    CONFIRM_PAYLOAD,
  ]
  for (const payload of payloads) {
    const view = render(LearnCardFence(fenceProps('goal', payload)))
    const actions = nodesOf(view)
      .filter((node) => typeof node.props?.['data-action'] === 'string' && node.props['data-action'].startsWith('proof-'))
      .map((node) => node.props['data-action'])
    expect(actions.length === 0, 'without inputActions there must be no proof controls, got ' + actions.join(','))
  }
  /* The suggestion text itself still renders display-only. */
  const view = render(LearnCardFence(fenceProps('goal', suggestionPayload())))
  expect(textOf(view).includes("exact hwc' a"), 'display-only suggestion must still show its step text')
})

test('proof-smart CSS rules and locale keys exist (#357)', () => {
  for (const selector of ['.dslc-suggestions{', '.dslc-suggestion{', '.dslc-suggestion-step{', '.dslc-suggestion-why{',
    '.dslc-hint-suggestion{', '.dslc-hint-suggestion-summary{', '.dslc-consult{', '.dslc-consult-reject{']) {
    expect(cardCss.includes(selector), 'stylesheet missing ' + selector)
  }
  const newKeys = ['proofReopen', 'proofReopenHint', 'proofUseSuggestion', 'proofUseSuggestionHint',
    'proofConfirmClose', 'proofHintFoldSummary', 'proofHintFoldHint', 'proofConsultNext', 'proofConsultCheck',
    'proofConsultWhy', 'proofConsultMeta', 'proofHintCard', 'proofConfirmHint', 'goalStatusConfirm', 'proofLastRejectLabel']
  for (const key of newKeys) {
    expect(typeof zh[key] === 'string' && zh[key] !== '', 'zh missing locale key ' + key)
    expect(typeof en[key] === 'string' && en[key] !== '', 'en missing locale key ' + key)
  }
  expect(zh.proofReopen === '撤销闭合' && en.proofReopen === 'Undo close', 'proofReopen labels drifted')
  expect(zh.proofUseSuggestion === '用这一步' && en.proofUseSuggestion === 'Use this step', 'proofUseSuggestion labels drifted')
  expect(zh.proofConfirmClose === '确认闭合' && en.proofConfirmClose === 'Confirm close', 'proofConfirmClose labels drifted')
})

/* ------------------------- #364: state token / old-future badge / restore-future / poller ------------------------- */

test('proof state token (#364): FNV-1a vectors match lib/proof-state.mjs; tokenOf uses (anchor, stage, tactics)', () => {
  const { proofStateHash, proofStateTokenOf } = plugin.__test
  expect(typeof proofStateHash === 'function' && typeof proofStateTokenOf === 'function',
    'client must export proofStateHash + proofStateTokenOf test hooks')
  /* Contract vectors (§1): the same values must hold in client.js and lib/proof-state.mjs. */
  expect(proofStateHash('set-theory/I.1/unit104-classical/not_forall_imp_exists', 0, []) === 'ac0701ed',
    'vector 1 (stage 0, []) hash drifted')
  expect(proofStateHash('set-theory/I.1/unit01-sets-membership/mem_of_subset', 2, ['apply Set.ext', 'intro x']) === '220b1831',
    'vector 2 (stage 2, two tactics) hash drifted')
  expect(proofStateHash(ISUP_PROBLEM, 4, ISUP_STEPS_4) === '3b438605',
    'vector 3 (stage 4, 4 tactics with newline) hash drifted')
  expect(proofStateTokenOf({ problem: ISUP_PROBLEM, stage: 4, tactics: ISUP_STEPS_4 }) === 's=4#3b438605',
    'tokenOf vector 3 must be s=4#3b438605')
  expect(proofStateTokenOf({ problem: PROOF_GOAL.problem, stage: 2, tactics: ['apply Set.ext', 'intro x'] }) === 's=2#220b1831',
    'tokenOf vector 2 must be s=2#220b1831')
  expect(proofStateTokenOf({ id: PROOF_CARD.id, stage: 0, tactics: [] }) === TOKEN.proofCard,
    'PROOF_CARD token must be ' + TOKEN.proofCard + ', got ' + proofStateTokenOf({ id: PROOF_CARD.id, stage: 0, tactics: [] }))

  /* Independent reference implementation (from the contract pseudocode) over varied inputs:
   * ASCII, CJK, Greek, multi-line steps, empty id, stage 0, long arrays. */
  const referenceHash = (proofId, stage, tactics) => {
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
  const cases = [
    ['x', 0, []],
    ['x', 1, ['a']],
    ['中文/α', 3, ['unfold IsSup', 'intro x\n  exact h']],
    ['', 0, []],
    ['a', 0, ['a', 'b', 'c', 'd', 'e']],
    [PROOF_CARD.id, 12, ['𝒫', 'α → β', "exact hwc' a"]],
    [ISUP_PROBLEM, 7, ISUP_STEPS_7],
  ]
  for (const [id, stage, tactics] of cases) {
    const got = proofStateHash(id, stage, tactics)
    expect(/^[0-9a-f]{8}$/.test(got), 'hash must be 8 lowercase hex chars, got ' + got)
    expect(got === referenceHash(id, stage, tactics), 'hash mismatch for ' + JSON.stringify([id, stage, tactics]))
  }

  /* anchor = problem || id; token ignores non-state fields (status/note/goals/draft/selection). */
  expect(proofStateTokenOf({ problem: PROOF_GOAL.problem, id: 'ignored/id', stage: 2, tactics: ['apply Set.ext', 'intro x'] }) === TOKEN.proofGoal,
    'problem must win over id as the proofId')
  expect(proofStateTokenOf({
    problem: PROOF_GOAL.problem, stage: 2, tactics: ['apply Set.ext', 'intro x'],
    status: 'closed', note: 'changed note', goals: [{ goal: 'x' }], draft: 'typed', selection: ['r1c1'],
  }) === TOKEN.proofGoal, 'token must depend only on (anchor, stage, tactics)')

  /* stage/tactics normalization: missing/negative/non-integer stage → 0; non-array tactics → []; items stringified. */
  expect(proofStateTokenOf({ id: PROOF_CARD.id }) === TOKEN.proofCard, 'missing stage/tactics must normalize to 0 / []')
  expect(proofStateTokenOf({ id: PROOF_CARD.id, stage: -3, tactics: [] }) === TOKEN.proofCard, 'negative stage must normalize to 0')
  expect(proofStateTokenOf({ id: PROOF_CARD.id, stage: 2.5, tactics: [] }) === TOKEN.proofCard, 'non-integer stage must normalize to 0')
  expect(proofStateTokenOf({ id: PROOF_CARD.id, stage: '2', tactics: ['apply Set.ext', 'intro x'] }) === TOKEN.proofGoal,
    'numeric-string stage must normalize to the same integer')
  expect(proofStateHash(PROOF_CARD.id, 1, [42]) === proofStateHash(PROOF_CARD.id, 1, ['42']), 'tactics items must be String()-ed')
  expect(proofStateHash(PROOF_CARD.id, 1, 'not-an-array') === proofStateHash(PROOF_CARD.id, 1, []), 'non-array tactics must read as []')
  /* no mutation of the payload/tactics. */
  const frozenTactics = Object.freeze(['apply Set.ext', 'intro x'])
  expect(proofStateTokenOf(Object.freeze({ problem: PROOF_GOAL.problem, stage: 2, tactics: frozenTactics })) === TOKEN.proofGoal,
    'tokenOf must not mutate its payload')
  /* PROOF_CARD / PROOF_GOAL tokens must be baked into the fixtures, not invented: */
  expect(TOKEN.proofCard === proofStateTokenOf(PROOF_CARD), 'TOKEN.proofCard fixture drifted')
  expect(TOKEN.proofGoal === proofStateTokenOf(PROOF_GOAL), 'TOKEN.proofGoal fixture drifted')
})

test('proof action tags (#364): every button sends `> <anchor> · <verb> @s=<stage>#<hash>`; 提交 puts it on the first line', () => {
  /* proof card (stage 0, []): hint / swap / submit / feedback. */
  const proofSeat = composerSeat()
  const proofView = render(LearnCardFence(fenceProps('proof', Object.assign({}, PROOF_CARD, { draft: 'apply Set.ext' }), { inputActions: proofSeat.inputActions })))
  actionNodes(proofView, 'proof-hint')[0].props.onClick()
  actionNodes(proofView, 'proof-swap')[0].props.onClick()
  actionNodes(proofView, 'proof-submit')[0].props.onClick()
  actionNodes(proofView, 'proof-feedback')[0].props.onClick()
  expect(JSON.stringify(proofSeat.sent) === JSON.stringify([
    '> ' + PROOF_CARD.id + ' · 提示 @' + TOKEN.proofCard,
    '> ' + PROOF_CARD.id + ' · 换题 @' + TOKEN.proofCard,
    '> ' + PROOF_CARD.id + ' · 提交这一步 @' + TOKEN.proofCard + '\napply Set.ext',
    '反馈证明卡 bug（' + PROOF_CARD.id + '，@' + TOKEN.proofCard + '）：[最近输入：apply Set.ext；结果：open；diag：0]',
  ]), 'proof card action tags drifted: ' + JSON.stringify(proofSeat.sent, null, 2))

  /* goal card (stage 2): hint / swap / submit / feedback. */
  const goalSeat = composerSeat()
  const goalView = render(LearnCardFence(fenceProps('goal', Object.assign({}, PROOF_GOAL, { draft: 'rfl' }), { inputActions: goalSeat.inputActions })))
  actionNodes(goalView, 'proof-hint')[0].props.onClick()
  actionNodes(goalView, 'proof-swap')[0].props.onClick()
  actionNodes(goalView, 'proof-submit')[0].props.onClick()
  actionNodes(goalView, 'proof-feedback')[0].props.onClick()
  expect(JSON.stringify(goalSeat.sent) === JSON.stringify([
    '> ' + PROOF_GOAL.problem + ' · 提示 @' + TOKEN.proofGoal,
    '> ' + PROOF_GOAL.problem + ' · 换题 @' + TOKEN.proofGoal,
    '> ' + PROOF_GOAL.problem + ' · 提交这一步 @' + TOKEN.proofGoal + '\nrfl',
    '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 2，@' + TOKEN.proofGoal + '）：[最近输入：rfl；最后一步：intro x；结果：open；diag：0；目标：1/2]',
  ]), 'goal card action tags drifted: ' + JSON.stringify(goalSeat.sent, null, 2))

  /* closed card: swap / feedback carry the token; 继续做题 stays plain text. */
  const closedSeat = composerSeat()
  const closedView = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 5, status: 'closed', tactics: ['rfl'], goals: [],
  }, { inputActions: closedSeat.inputActions })))
  actionNodes(closedView, 'proof-swap')[0].props.onClick()
  actionNodes(closedView, 'proof-continue')[0].props.onClick()
  actionNodes(closedView, 'proof-feedback')[0].props.onClick()
  expect(JSON.stringify(closedSeat.sent) === JSON.stringify([
    '> ' + PROOF_GOAL.problem + ' · 换题 @' + TOKEN.closed5,
    '继续做题',
    '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 5，@' + TOKEN.closed5 + '）：[最后一步：rfl；结果：closed；diag：0]',
  ]), 'closed card action tags drifted: ' + JSON.stringify(closedSeat.sent, null, 2))
  expect(closedSeat.sent[1] === '继续做题' && !closedSeat.sent[1].includes('@s='),
    '继续做题 must stay plain text (no tag, no token)')

  /* skipped card: 换题 carries s=0 token; feedback stage 0 format; 继续做题 plain. */
  const skippedSeat = composerSeat()
  const skippedView = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 0, status: 'skipped', tactics: [], goals: [],
  }, { inputActions: skippedSeat.inputActions })))
  actionNodes(skippedView, 'proof-swap')[0].props.onClick()
  actionNodes(skippedView, 'proof-continue')[0].props.onClick()
  actionNodes(skippedView, 'proof-feedback')[0].props.onClick()
  expect(JSON.stringify(skippedSeat.sent) === JSON.stringify([
    '> ' + PROOF_GOAL.problem + ' · 换题 @' + TOKEN.proofCard,
    '继续做题',
    '反馈证明卡 bug（' + PROOF_GOAL.problem + '，@' + TOKEN.proofCard + '）：[结果：skipped；diag：0]',
  ]), 'skipped card action tags drifted: ' + JSON.stringify(skippedSeat.sent, null, 2))

  /* multi-line step: the state suffix stays on the FIRST line; the step body is untouched. */
  const multiSeat = composerSeat()
  const multiView = render(LearnCardFence(fenceProps('goal', Object.assign({}, PROOF_GOAL, { draft: 'apply Set.ext\nintro x' }), { inputActions: multiSeat.inputActions })))
  actionNodes(multiView, 'proof-submit')[0].props.onClick()
  expect(multiSeat.sent[0] === '> ' + PROOF_GOAL.problem + ' · 提交这一步 @' + TOKEN.proofGoal + '\napply Set.ext\nintro x',
    'multi-line submit must keep the token on the first line, got ' + JSON.stringify(multiSeat.sent))
  expect(multiSeat.sent[0].split('\n')[0] === '> ' + PROOF_GOAL.problem + ' · 提交这一步 @' + TOKEN.proofGoal,
    'submit first line must be exactly `> anchor · 提交这一步 @token`')

  /* a goal card at stage 0 uses the stage-0 token and the stage-0 feedback format (no 阶段 0). */
  const stage0Seat = composerSeat()
  const stage0View = render(LearnCardFence(fenceProps('goal', {
    coach: true, problem: PROOF_GOAL.problem, stage: 0, status: 'open', tactics: [], goals: [],
  }, { inputActions: stage0Seat.inputActions })))
  actionNodes(stage0View, 'proof-feedback')[0].props.onClick()
  expect(stage0Seat.sent[0] === '反馈证明卡 bug（' + PROOF_GOAL.problem + '，@s=0#7c1a5642）：[结果：open；diag：0]',
    'stage-0 goal feedback drifted: ' + JSON.stringify(stage0Seat.sent))
})

test('feedback summary (#364): 最近输入 cap 60 → 200 chars, 最后一步 stays 80, token rides the prefix', () => {
  const snippetOf = (text) => text.slice(text.indexOf('[最近输入：') + '[最近输入：'.length, text.indexOf('；最后一步：'))
  /* 150-char input: truncated at 60 before #364, now complete. */
  const longInput = 'a'.repeat(150)
  const seat1 = composerSeat()
  const view1 = render(LearnCardFence(fenceProps('goal', Object.assign({}, PROOF_GOAL, { lastInput: longInput }), { inputActions: seat1.inputActions })))
  actionNodes(view1, 'proof-feedback')[0].props.onClick()
  expect(seat1.sent.length === 1 && seat1.sent[0].includes('最近输入：' + longInput + '；'), '150-char recent input must not be truncated at 60')
  expect(snippetOf(seat1.sent[0]) === longInput, 'recent snippet must be the full 150 chars, got ' + snippetOf(seat1.sent[0]).length)

  /* 260-char input: capped at 200 (199 chars + ellipsis). */
  const hugeInput = 'b'.repeat(260)
  const seat2 = composerSeat()
  const view2 = render(LearnCardFence(fenceProps('goal', Object.assign({}, PROOF_GOAL, { lastInput: hugeInput }), { inputActions: seat2.inputActions })))
  actionNodes(view2, 'proof-feedback')[0].props.onClick()
  const snippet2 = snippetOf(seat2.sent[0])
  expect(snippet2.length === 200, 'recent snippet must cap at 200 chars, got ' + snippet2.length)
  expect(snippet2 === 'b'.repeat(199) + '…', 'recent snippet must be 199 chars + ellipsis, got ' + JSON.stringify(snippet2.slice(-6)))
  expect(!seat2.sent[0].includes('b'.repeat(201)), 'no more than 200 b chars may appear in the summary')

  /* typed draft beats lastInput and is also capped at 200. */
  const typed = 'c'.repeat(180)
  const seat3 = composerSeat()
  const view3 = render(LearnCardFence(fenceProps('goal', Object.assign({}, PROOF_GOAL, { lastInput: longInput, draft: typed }), { inputActions: seat3.inputActions })))
  actionNodes(view3, 'proof-feedback')[0].props.onClick()
  expect(seat3.sent[0].includes('最近输入：' + typed + '；'), 'typed draft must be the 最近输入 and keep up to 200 chars')

  /* 最后一步 stays 80: a 120-char last tactic is 79 chars + ellipsis. */
  const longStep = 'd'.repeat(120)
  const seat4 = composerSeat()
  const view4 = render(LearnCardFence(fenceProps('goal', Object.assign({}, PROOF_GOAL, { tactics: ['apply Set.ext', 'intro x', longStep] }), { inputActions: seat4.inputActions })))
  actionNodes(view4, 'proof-feedback')[0].props.onClick()
  expect(seat4.sent[0].includes('最后一步：' + 'd'.repeat(79) + '…；'), '最后一步 must stay capped at 80 chars (79 + ellipsis)')
  expect(!seat4.sent[0].includes('d'.repeat(80)), '最后一步 must not exceed 80 chars')
})

/* ----------------------------- #366: proof-card pending plan (multi-tactic plan subset) ----------------------------- */

const PENDING_PLAN = {
  targetIndex: 2,
  total: 2,
  targetGoal: 'x ∈ Aᶜ ∩ Bᶜ → x ∈ (A ∪ B)ᶜ',
  instruction: 'intro h\napply Set.ext\n· exact h.1\n· exact h.2',
  ready: false,
  stage: 3,
}

/** PROOF_GOAL + a pendingPlan (stage/tactics unchanged ⇒ token stays TOKEN.proofGoal). */
function pendingPlanPayload(extra, planExtra) {
  return Object.assign({}, PROOF_GOAL, {
    pendingPlan: Object.assign({}, PENDING_PLAN, planExtra || {}),
  }, extra || {})
}

test('pending plan (#366): goal card renders the plan block (title/status/instruction/target goal) after goals and before note', () => {
  const payload = pendingPlanPayload()
  const view = render(LearnCardFence(fenceProps('goal', payload, { inputActions: composerSeat().inputActions })))
  const roots = byClass(view, 'dslc-pending-plan')
  expect(roots.length === 1, 'expected one .dslc-pending-plan block, got ' + roots.length)
  const root = roots[0]
  expect(root.props['data-pending-plan'] === '1', 'root must carry data-pending-plan="1"')
  expect(root.props['data-pending-plan-target'] === '2/2',
    'root must carry data-pending-plan-target="2/2", got ' + String(root.props['data-pending-plan-target']))
  expect(root.props.style !== undefined, 'plan root must carry inline style (same shape as S.suggestion)')
  expect(nodesOf(view).includes(root) && byClass(view, 'dslc-card').length === 1, 'plan block must be inside the card')
  /* after the goals section, before the note */
  const all = nodesOf(view)
  const rootIndex = all.indexOf(root)
  const goalIndex = all.indexOf(byClass(view, 'dslc-goal-section')[0])
  const noteIndex = all.findIndex((node) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('dslc-goal-note') && textOf(node) === payload.note)
  expect(goalIndex >= 0 && noteIndex >= 0, 'goal section / note must still render')
  expect(rootIndex > goalIndex && rootIndex < noteIndex,
    'plan block must sit after the goals section and before the note, got ' + goalIndex + '/' + rootIndex + '/' + noteIndex)

  const title = nodesOf(view).find((node) => node.props?.['data-pending-plan-title'] === '1')
  expect(title !== undefined, 'missing [data-pending-plan-title="1"]')
  expect(textOf(title) === '待执行计划（目标 2/2）', 'plan title drifted: ' + JSON.stringify(textOf(title)))
  expect(title.props.className.split(' ').includes('dslc-sheading'), 'plan title must reuse .dslc-sheading')

  const status = nodesOf(view).find((node) => node.props?.['data-pending-plan-status'] !== undefined)
  expect(status !== undefined, 'missing [data-pending-plan-status]')
  expect(status.props['data-pending-plan-status'] === 'waiting', 'waiting plan status must be "waiting"')
  expect(textOf(status) === '完成当前目标 1/2 后自动执行（本子集不能跨目标跳转）；也可先发「执行计划」查看状态，或「取消计划」。',
    'waiting status text drifted: ' + JSON.stringify(textOf(status)))

  const instruction = nodesOf(view).find((node) => node.props?.['data-pending-plan-instruction'] === '1')
  expect(instruction !== undefined && instruction.type === 'pre', 'instruction must be a pre node')
  expect(instruction.props.className === 'dslc-pending-plan-text', 'instruction class must be dslc-pending-plan-text')
  expect(textOf(instruction) === PENDING_PLAN.instruction,
    'instruction text must be exact (newlines preserved, plain text); got ' + JSON.stringify(textOf(instruction)))
  expect(instruction.props.style !== undefined, 'instruction must carry inline style')

  const goalLine = nodesOf(view).find((node) => node.props?.['data-pending-plan-goal'] === '1')
  expect(goalLine !== undefined, 'missing [data-pending-plan-goal="1"]')
  expect(textOf(goalLine) === '目标 2：' + PENDING_PLAN.targetGoal,
    'target goal line drifted: ' + JSON.stringify(textOf(goalLine)))
  expect(goalLine.props.className === 'dslc-pending-plan-goal', 'target goal class must be dslc-pending-plan-goal')
})

test('pending plan (#366): ready status flips to "ready"; no block without a plan / with empty instruction; en locale', () => {
  const readyView = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({}, { ready: true }), { inputActions: composerSeat().inputActions })))
  const readyStatus = nodesOf(readyView).find((node) => node.props?.['data-pending-plan-status'] !== undefined)
  expect(readyStatus !== undefined && readyStatus.props['data-pending-plan-status'] === 'ready',
    'ready plan must expose data-pending-plan-status="ready"')
  expect(textOf(readyStatus) === '目标已轮到：点【执行计划】立即追加这组步骤，或等它随下一步自动执行。',
    'ready status text drifted: ' + JSON.stringify(textOf(readyStatus)))

  /* no pendingPlan on the plain fixtures ⇒ no block */
  for (const [kind, payload] of [['goal', PROOF_GOAL], ['proof', PROOF_CARD], ['goal', closedPayload()]]) {
    const plain = render(LearnCardFence(fenceProps(kind, payload, { inputActions: composerSeat().inputActions })))
    expect(byClass(plain, 'dslc-pending-plan').length === 0, kind + ' card without pendingPlan must not render a plan block')
    expect(nodesOf(plain).every((node) => node.props?.['data-pending-plan'] === undefined), 'no data-pending-plan root without a plan')
  }
  /* empty instruction ⇒ no block (nothing to execute) */
  const emptyView = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({}, { instruction: '   ' }), { inputActions: composerSeat().inputActions })))
  expect(byClass(emptyView, 'dslc-pending-plan').length === 0, 'a plan with an empty instruction must not render')
  /* empty targetGoal ⇒ no target-goal line, the rest of the block stays */
  const noGoalView = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({}, { targetGoal: '' }), { inputActions: composerSeat().inputActions })))
  expect(byClass(noGoalView, 'dslc-pending-plan').length === 1, 'plan block must still render without targetGoal')
  expect(nodesOf(noGoalView).every((node) => node.props?.['data-pending-plan-goal'] === undefined), 'empty targetGoal must not render a goal line')

  /* English locale renders the en keys + fills {k}/{n} */
  const enView = render(LearnCardFence(fenceProps('goal', pendingPlanPayload(), { inputActions: composerSeat().inputActions, t: translator(en) })))
  const enText = textOf(enView)
  for (const needle of ['Pending plan (goal 2/2)',
    'Runs automatically once goal 1/2 is done (this subset cannot jump across goals); you can also send Execute plan to check status or Cancel plan.',
    'Goal 2: ' + PENDING_PLAN.targetGoal, PENDING_PLAN.instruction]) {
    expect(enText.includes(needle), 'en plan block missing ' + JSON.stringify(needle))
  }
  const enReadyView = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({}, { ready: true }), { inputActions: composerSeat().inputActions, t: translator(en) })))
  expect(textOf(enReadyView).includes('The target goal is now current: click Execute plan to append these steps now, or let it run with your next submission.'),
    'en ready status text missing')
  expect(textOf(actionNodes(enReadyView, 'proof-plan-execute')[0]).includes('Execute plan'), 'en execute label must be "Execute plan"')
  expect(textOf(actionNodes(enReadyView, 'proof-plan-cancel')[0]).includes('Cancel plan'), 'en cancel label must be "Cancel plan"')
})

test('pending plan (#366): 【执行计划】/【取消计划】 sit after 提示, send tagged plain commands, and hide on closed/skipped/confirm cards', () => {
  const seat = composerSeat()
  const view = render(LearnCardFence(fenceProps('goal', pendingPlanPayload(), { inputActions: seat.inputActions })))
  const actions = nodesOf(view)
    .filter((node) => node.type === 'button' && typeof node.props?.['data-action'] === 'string' && node.props['data-action'].startsWith('proof-'))
    .map((node) => node.props['data-action'])
  expect(actions.join(',') === 'proof-submit,proof-hint,proof-plan-execute,proof-plan-cancel,proof-swap,proof-feedback',
    'open goal card button order must be submit → hint → execute plan → cancel plan → swap → feedback, got ' + actions.join(','))

  const execute = actionNodes(view, 'proof-plan-execute')
  expect(execute.length === 1, 'exactly one proof-plan-execute button expected')
  expect(execute[0].props['data-execute-plan'] === '1', 'execute button must carry data-execute-plan="1"')
  expect(textOf(execute[0]).trim() === '执行计划', 'execute label must be 执行计划, got ' + JSON.stringify(textOf(execute[0]).trim()))
  expect(typeof execute[0].props.title === 'string' && execute[0].props.title.includes('待执行计划'),
    'execute title must explain the pending plan, got ' + String(execute[0].props.title))
  const cancel = actionNodes(view, 'proof-plan-cancel')
  expect(cancel.length === 1, 'exactly one proof-plan-cancel button expected')
  expect(cancel[0].props['data-cancel-plan'] === '1', 'cancel button must carry data-cancel-plan="1"')
  expect(textOf(cancel[0]).trim() === '取消计划', 'cancel label must be 取消计划, got ' + JSON.stringify(textOf(cancel[0]).trim()))
  expect(typeof cancel[0].props.title === 'string' && cancel[0].props.title.includes('当前证明步骤不受影响'),
    'cancel title must state the current proof step is untouched')

  /* client-report carries the plan action stage + target only (never the instruction body). */
  const calls = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (url) => { calls.push(String(url)); return Promise.resolve({ ok: true, status: 204 }) }
  try {
    execute[0].props.onClick()
    cancel[0].props.onClick()
  } finally {
    globalThis.fetch = realFetch
  }
  const reportUrls = calls.map((url) => new URL(url, 'http://dsh.invalid'))
  expect(reportUrls.some((url) => url.searchParams.get('stage') === 'proof-plan-execute' && url.searchParams.get('target') === '2/2'),
    'execute must report stage=proof-plan-execute&target=2/2, got ' + JSON.stringify(calls))
  expect(reportUrls.some((url) => url.searchParams.get('stage') === 'proof-plan-cancel' && url.searchParams.get('target') === '2/2'),
    'cancel must report stage=proof-plan-cancel&target=2/2, got ' + JSON.stringify(calls))
  expect(!calls.join('\n').includes('intro h'), 'plan reports must not carry the instruction body')
  expect(seat.sent.length === 2, 'execute + cancel must each send one message, got ' + seat.sent.length)
  expect(seat.sent[0] === '> ' + PROOF_GOAL.problem + ' · 执行计划 @' + TOKEN.proofGoal,
    'execute must send `> <problem> · 执行计划 @<token>` with no body, got ' + JSON.stringify(seat.sent[0]))
  expect(seat.sent[1] === '> ' + PROOF_GOAL.problem + ' · 取消计划 @' + TOKEN.proofGoal,
    'cancel must send `> <problem> · 取消计划 @<token>` with no body, got ' + JSON.stringify(seat.sent[1]))
  expect(!seat.sent[0].includes('\n') && !seat.sent[1].includes('\n'), 'plan commands must be single-line tags (no trailing body)')
  expect(seat.drafted[seat.drafted.length - 1] === '', 'composer cleared immediately after plan command send')

  /* closed / skipped / confirm cards never show the plan UI (block or buttons), even if a payload carries pendingPlan */
  const closed = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({ status: 'closed', stage: 5, tactics: ['rfl'], goals: [] }), { inputActions: composerSeat().inputActions })))
  expect(actionNodes(closed, 'proof-plan-execute').length === 0 && actionNodes(closed, 'proof-plan-cancel').length === 0,
    'closed card must not show plan buttons even with pendingPlan present')
  expect(byClass(closed, 'dslc-pending-plan').length === 0, 'closed card must not render the pending-plan block even with pendingPlan present')
  const skipped = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({ status: 'skipped', stage: 0, tactics: [], goals: [] }), { inputActions: composerSeat().inputActions })))
  expect(actionNodes(skipped, 'proof-plan-execute').length === 0 && actionNodes(skipped, 'proof-plan-cancel').length === 0,
    'skipped card must not show plan buttons even with pendingPlan present')
  expect(byClass(skipped, 'dslc-pending-plan').length === 0, 'skipped card must not render the pending-plan block even with pendingPlan present')
  const confirm = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({
    status: 'confirm',
    stage: 19,
    confirm: { actions: [{ label: '重来这题', tag: '重来这题', action: 'proof-confirm', primary: true }] },
  }), { inputActions: composerSeat().inputActions })))
  expect(actionNodes(confirm, 'proof-plan-execute').length === 0 && actionNodes(confirm, 'proof-plan-cancel').length === 0,
    'confirm card must not show plan buttons even with pendingPlan present')
  expect(byClass(confirm, 'dslc-pending-plan').length === 0, 'confirm card must not render the pending-plan block even with pendingPlan present')
  expect(actionNodes(confirm, 'proof-confirm').length === 1, 'confirm actions must still render')

  /* rejected / note cards are executable card states ⇒ they keep the plan block + buttons */
  for (const status of ['rejected', 'note']) {
    const other = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({ status: status }), { inputActions: composerSeat().inputActions })))
    expect(byClass(other, 'dslc-pending-plan').length === 1, status + ' card must keep the pending-plan block')
    expect(actionNodes(other, 'proof-plan-execute').length === 1 && actionNodes(other, 'proof-plan-cancel').length === 1,
      status + ' card must keep the plan buttons')
  }

  /* with a preserved future branch the restore button stays AFTER the plan buttons */
  const futurePlanView = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({ future: { stage: 7, baseStage: 2 } }), { inputActions: composerSeat().inputActions })))
  const futurePlanActions = nodesOf(futurePlanView)
    .filter((node) => node.type === 'button' && typeof node.props?.['data-action'] === 'string' && node.props['data-action'].startsWith('proof-'))
    .map((node) => node.props['data-action'])
  expect(futurePlanActions.join(',') === 'proof-submit,proof-hint,proof-plan-execute,proof-plan-cancel,proof-restore-future,proof-swap,proof-feedback',
    'plan buttons must come before 恢复第 N 步 / 换题, got ' + futurePlanActions.join(','))

  /* existing cards without pendingPlan keep their exact old button set/order */
  const plainView = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: composerSeat().inputActions })))
  const plainActions = nodesOf(plainView)
    .filter((node) => node.type === 'button' && typeof node.props?.['data-action'] === 'string' && node.props['data-action'].startsWith('proof-'))
    .map((node) => node.props['data-action'])
  expect(plainActions.join(',') === 'proof-submit,proof-hint,proof-swap,proof-feedback',
    'plain goal card button order must stay submit → hint → swap → feedback, got ' + plainActions.join(','))
  expect(actionNodes(plainView, 'proof-plan-execute').length === 0 && actionNodes(plainView, 'proof-plan-cancel').length === 0,
    'cards without pendingPlan must not grow plan buttons')
})

test('feedback summary (#366): 目标/partial/计划 append after diag in order; ready says （已就绪）; no instruction/target-goal/statement/title/diag body leaks', () => {
  const instruction = '先 exact hplan_step 再 apply Set.ext'
  const targetGoal = 'x ∈ Aᶜ ∩ Bᶜ → x ∈ (A ∪ B)ᶜ'
  const seat = composerSeat()
  const payload = pendingPlanPayload({
    partial: true,
    title: 'PLAN_TITLE_NO_LEAK',
    statement: 'theorem PLAN_STATEMENT_NO_LEAK : True',
    diagnostics: [{ code: 'elab-tactic-failed', line: 7, message: 'DIAG_BODY_NO_LEAK' }],
  }, { instruction: instruction, targetGoal: targetGoal })
  const view = render(LearnCardFence(fenceProps('goal', payload, { inputActions: seat.inputActions })))
  actionNodes(view, 'proof-feedback')[0].props.onClick()
  const expected = '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 2，@' + TOKEN.proofGoal + '）：'
    + '[最后一步：intro x；结果：open；diag：1；目标：1/2；partial=1；计划：目标 2/2 待执行]'
  expect(seat.sent.length === 1 && seat.sent[0] === expected,
    'multi-goal + partial + plan feedback drifted: ' + JSON.stringify(seat.sent[0]))
  for (const body of ['hplan_step', '→', 'PLAN_TITLE_NO_LEAK', 'PLAN_STATEMENT_NO_LEAK', 'DIAG_BODY_NO_LEAK']) {
    expect(!seat.sent[0].includes(body), 'feedback must not inline the body ' + JSON.stringify(body) + ': ' + seat.sent[0])
  }

  /* ready plan: append （已就绪）; a single-goal card must not add 目标：1/1 */
  const readySeat = composerSeat()
  const readyView = render(LearnCardFence(fenceProps('goal', pendingPlanPayload({ goals: [PROOF_GOAL.goals[0]] }, { ready: true }), { inputActions: readySeat.inputActions })))
  actionNodes(readyView, 'proof-feedback')[0].props.onClick()
  expect(readySeat.sent[0].includes('；diag：0；计划：目标 2/2 待执行（已就绪）]'),
    'ready plan feedback must mark （已就绪） after 待执行, got ' + JSON.stringify(readySeat.sent[0]))
  expect(!readySeat.sent[0].includes('目标：1/1'), 'single-goal card must not emit 目标：1/1: ' + readySeat.sent[0])

  /* 2 goals, no plan/partial: only 目标：1/N is added */
  const twoSeat = composerSeat()
  const twoView = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: twoSeat.inputActions })))
  actionNodes(twoView, 'proof-feedback')[0].props.onClick()
  expect(twoSeat.sent[0].includes('；diag：0；目标：1/2]'), 'two-goal card must add 目标：1/2 after diag, got ' + JSON.stringify(twoSeat.sent[0]))
  expect(!twoSeat.sent[0].includes('计划：') && !twoSeat.sent[0].includes('partial=1'), 'no plan/partial parts without pendingPlan/partial')

  /* single-goal card keeps the exact pre-#366 summary */
  const oneSeat = composerSeat()
  const oneView = render(LearnCardFence(fenceProps('goal', Object.assign({}, PROOF_GOAL, { goals: [PROOF_GOAL.goals[0]] }), { inputActions: oneSeat.inputActions })))
  actionNodes(oneView, 'proof-feedback')[0].props.onClick()
  expect(oneSeat.sent[0] === '反馈证明卡 bug（' + PROOF_GOAL.problem + '，阶段 2，@' + TOKEN.proofGoal + '）：[最后一步：intro x；结果：open；diag：0]',
    'single-goal feedback must stay unchanged, got ' + JSON.stringify(oneSeat.sent[0]))
})

test('proof state badge (#364): old/future cards show 旧卡 · 第 S 步（当前第 C 步） near the stage id on goal + proof cards', () => {
  const badgeOf = (view) => byClass(view, 'dslc-proof-state-badge')
  const live = (stage) => ({ ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: stage })
  try {
    /* old card: S < C. */
    plugin.__test.setProofCurrent(live(7))
    const oldGoal = isupPayload(4, ISUP_STEPS_4)
    const view = render(LearnCardFence(fenceProps('goal', oldGoal, { inputActions: composerSeat().inputActions })))
    const badges = badgeOf(view)
    expect(badges.length === 1, 'old goal card must show exactly one badge, got ' + badges.length)
    expect(badges[0].props['data-proof-state-badge'] === '1', 'badge must carry data-proof-state-badge')
    expect(badges[0].props['data-proof-card-state'] === 'old', 'badge must carry data-proof-card-state="old", got ' + badges[0].props['data-proof-card-state'])
    expect(textOf(badges[0]) === '旧卡 · 第 4 步（当前第 7 步）', 'old badge text drifted: ' + JSON.stringify(textOf(badges[0])))
    const head = oneByClass(view, 'dslc-proof-head')
    const headNodes = nodesOf(head)
    const stageIndex = headNodes.findIndex((node) => node.props?.['data-status'] === undefined
      && typeof node.props?.className === 'string' && node.props.className.split(' ').includes('dslc-proof-id')
      && textOf(node).includes('阶段 4'))
    const badgeIndex = headNodes.findIndex((node) => node.props?.['data-proof-state-badge'] !== undefined)
    expect(stageIndex >= 0, 'goal head must still show `阶段 4` as the stage id')
    expect(badgeIndex > stageIndex, 'badge must sit after the stage id inside .dslc-proof-head (stage=' + stageIndex + ', badge=' + badgeIndex + ')')
    /* the stage id / status / other card content stays intact. */
    const text = textOf(view)
    expect(text.includes('阶段 4') && text.includes('还差 0 个目标') && !text.includes('恢复第'),
      'old card badge must not disturb the rest of the card: ' + text.slice(0, 120))

    /* future card: S > C AND current.future matches (same proof + same stage) → state="future"; same wording. */
    const future5 = { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5, future: { proofId: ISUP_PROBLEM, stage: 7, baseStage: 5 } }
    plugin.__test.setProofCurrent(future5)
    const futureView = render(LearnCardFence(fenceProps('goal', isupPayload(7, ISUP_STEPS_7), { inputActions: composerSeat().inputActions })))
    const futureBadges = badgeOf(futureView)
    expect(futureBadges.length === 1, 'future goal card must show exactly one badge')
    expect(futureBadges[0].props['data-proof-card-state'] === 'future', 'future badge must carry data-proof-card-state="future", got ' + futureBadges[0].props['data-proof-card-state'])
    expect(textOf(futureBadges[0]) === '旧卡 · 第 7 步（当前第 5 步）', 'future badge text drifted: ' + JSON.stringify(textOf(futureBadges[0])))
    /* the same stage-4 card is still old relative to current 5. */
    const oldView5 = render(LearnCardFence(fenceProps('goal', oldGoal, { inputActions: composerSeat().inputActions })))
    expect(textOf(badgeOf(oldView5)[0]) === '旧卡 · 第 4 步（当前第 5 步）', 'old badge must track the live current stage (5)')
    /* the current stage-5 card itself is current → no badge (even though a future branch exists). */
    const currentView5 = render(LearnCardFence(fenceProps('goal', isupPayload(5, ISUP_STEPS_5), { inputActions: composerSeat().inputActions })))
    expect(badgeOf(currentView5).length === 0, 'current card must have no badge even when a future branch exists')

    /* S > C on the same proof is `future` by stage order, whatever current.future says
     * (evidence a: stage-6 card is `future` even though the saved branch is stage 7;
     * evidence b: stage-4 card is `future` after undo to 3; evidence f: old stage-7
     * stays `future` when the saved branch is stage 5). */
    for (const current of [
      { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5 },
      { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5, future: null },
      { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5, future: { proofId: ISUP_PROBLEM, stage: 6, baseStage: 5 } },
      { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5, future: { proofId: ISUP_PROBLEM, stage: 7, baseStage: 4 } },
    ]) {
      plugin.__test.setProofCurrent(current)
      const v = render(LearnCardFence(fenceProps('goal', isupPayload(7, ISUP_STEPS_7), { inputActions: composerSeat().inputActions })))
      const b = badgeOf(v)
      expect(b.length === 1 && textOf(b[0]) === '旧卡 · 第 7 步（当前第 5 步）' && b[0].props['data-proof-card-state'] === 'future',
        'S > C on the same proof must be state=future: ' + JSON.stringify(current) + ' → '
          + JSON.stringify(b.map((node) => [node.props['data-proof-card-state'], textOf(node)])))
    }
    /* stage-6 card is future when the live stage is 5 (saved branch at 7). */
    plugin.__test.setProofCurrent(future5)
    const stage6View = render(LearnCardFence(fenceProps('goal', isupPayload(6, ISUP_STEPS_7.slice(0, 6)), { inputActions: composerSeat().inputActions })))
    expect(badgeOf(stage6View).length === 1 && badgeOf(stage6View)[0].props['data-proof-card-state'] === 'future'
      && textOf(badgeOf(stage6View)[0]) === '旧卡 · 第 6 步（当前第 5 步）',
    'stage-6 card under current 5 must be future (stage order, not future.stage equality)')
    /* a closed/skipped card (not live-type) at a higher stage is old, never future. */
    const closedHigherCard = render(LearnCardFence(fenceProps('goal', isupPayload(7, ISUP_STEPS_7, { status: 'closed' }), { inputActions: composerSeat().inputActions })))
    expect(badgeOf(closedHigherCard).length === 1 && badgeOf(closedHigherCard)[0].props['data-proof-card-state'] === 'old'
      && textOf(badgeOf(closedHigherCard)[0]) === '旧卡 · 第 7 步（当前第 5 步）', 'a closed card at a higher stage under a live current is old')
    const skippedHigherCard = render(LearnCardFence(fenceProps('goal', { problem: ISUP_PROBLEM, stage: 7, status: 'skipped', tactics: ISUP_STEPS_7 }, { inputActions: composerSeat().inputActions })))
    expect(badgeOf(skippedHigherCard).length === 1 && badgeOf(skippedHigherCard)[0].props['data-proof-card-state'] === 'old',
      'a skipped card at a higher stage under a live current is old')

    /* proof cards too: anchor = id; badge after the stage chip. */
    plugin.__test.setProofCurrent(live(7))
    const proofOld = Object.assign({}, PROOF_CARD, { id: ISUP_PROBLEM, stage: 4, tactics: ISUP_STEPS_4, goals: [] })
    const proofView = render(LearnCardFence(fenceProps('proof', proofOld, { inputActions: composerSeat().inputActions })))
    const proofBadges = badgeOf(proofView)
    expect(proofBadges.length === 1 && proofBadges[0].props['data-proof-card-state'] === 'old'
      && textOf(proofBadges[0]) === '旧卡 · 第 4 步（当前第 7 步）',
    'proof old card badge drifted: ' + JSON.stringify(proofBadges.map((node) => [node.props['data-proof-card-state'], textOf(node)])))
    const proofHead = nodesOf(oneByClass(proofView, 'dslc-proof-head'))
    const proofStageIndex = proofHead.findIndex((node) => typeof node.props?.className === 'string'
      && node.props.className.includes('dslc-chip-open') && textOf(node).includes('阶段 4'))
    const proofBadgeIndex = proofHead.findIndex((node) => node.props?.['data-proof-state-badge'] !== undefined)
    expect(proofStageIndex >= 0, 'proof head must still show the 阶段 4 chip')
    expect(proofBadgeIndex > proofStageIndex, 'proof badge must sit after the stage chip (stage=' + proofStageIndex + ', badge=' + proofBadgeIndex + ')')
    plugin.__test.setProofCurrent(future5)
    const proofFutureView = render(LearnCardFence(fenceProps('proof', Object.assign({}, PROOF_CARD, {
      id: ISUP_PROBLEM, stage: 7, tactics: ISUP_STEPS_7, goals: [],
    }), { inputActions: composerSeat().inputActions })))
    expect(textOf(badgeOf(proofFutureView)[0]) === '旧卡 · 第 7 步（当前第 5 步）'
      && badgeOf(proofFutureView)[0].props['data-proof-card-state'] === 'future',
    'proof future card badge drifted (must reflect current=5 + matching future)')

    /* evidence a/c (current 7): stages 4/5/6 are all old; stage 7 is current (none). */
    plugin.__test.setProofCurrent(live(7))
    for (const [stage, steps] of [[4, ISUP_STEPS_4], [5, ISUP_STEPS_5], [6, ISUP_STEPS_7.slice(0, 6)]]) {
      const v = render(LearnCardFence(fenceProps('goal', isupPayload(stage, steps), { inputActions: composerSeat().inputActions })))
      expect(badgeOf(v).length === 1 && badgeOf(v)[0].props['data-proof-card-state'] === 'old'
        && textOf(badgeOf(v)[0]) === '旧卡 · 第 ' + stage + ' 步（当前第 7 步）',
      'stage ' + stage + ' under current 7 must be old, got ' + JSON.stringify(badgeOf(v).map((node) => [node.props['data-proof-card-state'], textOf(node)])))
    }
    /* evidence b (after old-base undo → current 3, future branch at 7): stage 4 is future by stage order. */
    plugin.__test.setProofCurrent({ ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 3, future: { proofId: ISUP_PROBLEM, stage: 7, baseStage: 3 } })
    const stage4Under3 = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4), { inputActions: composerSeat().inputActions })))
    expect(badgeOf(stage4Under3).length === 1 && badgeOf(stage4Under3)[0].props['data-proof-card-state'] === 'future'
      && textOf(badgeOf(stage4Under3)[0]) === '旧卡 · 第 4 步（当前第 3 步）',
    'stage 4 under current 3 must be future (evidence b), got ' + JSON.stringify(badgeOf(stage4Under3).map((node) => [node.props['data-proof-card-state'], textOf(node)])))

    /* English badge wording. */
    plugin.__test.setProofCurrent(live(7))
    const enView = render(LearnCardFence(fenceProps('goal', oldGoal, { inputActions: composerSeat().inputActions, t: translator(en) })))
    expect(textOf(badgeOf(enView)[0]) === 'Old card · step 4 (current step 7)',
      'English badge drifted: ' + JSON.stringify(textOf(badgeOf(enView)[0])))
    expect(en.proofStateBadge === 'Old card · step {s} (current step {c})', 'en.proofStateBadge drifted')
    expect(zh.proofStateBadge === '旧卡 · 第 {s} 步（当前第 {c} 步）', 'zh.proofStateBadge drifted')
  } finally {
    plugin.__test.resetProofCurrent()
  }
})

test('proof state badge (#364): no badge for current cards / other proofs / closed-skipped edge cases; pure proofStateBadge hook', () => {
  const badgeOf = (view) => byClass(view, 'dslc-proof-state-badge')
  const live = (stage) => ({ ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: stage })
  const seat = () => composerSeat().inputActions
  try {
    /* current live card at the same stage → no badge node, no empty attrs. */
    plugin.__test.setProofCurrent(live(7))
    const cur = render(LearnCardFence(fenceProps('goal', isupPayload(7, ISUP_STEPS_7), { inputActions: seat() })))
    expect(badgeOf(cur).length === 0, 'current goal card must not show a badge')
    expect(!textOf(cur).includes('旧卡') && !textOf(cur).includes('当前第'), 'current card must not mention 旧卡/当前第')
    expect(nodesOf(cur).every((node) => node.props?.['data-proof-state-badge'] === undefined
      && node.props?.['data-proof-card-state'] === undefined), 'current card must not carry empty badge data attrs')
    const proofCur = render(LearnCardFence(fenceProps('proof', Object.assign({}, PROOF_CARD, {
      id: ISUP_PROBLEM, stage: 7, tactics: ISUP_STEPS_7, goals: [],
    }), { inputActions: seat() })))
    expect(badgeOf(proofCur).length === 0, 'current proof card must not show a badge')

    /* a different live proof → NOT current, so it gets the old badge (current stage = the live proof's stage). */
    plugin.__test.setProofCurrent({ ok: true, kind: 'live', proofId: PROOF_GOAL.problem, stage: 2 })
    const isupCardUnderOtherCurrent = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4), { inputActions: seat() })))
    const sameProofCurrent = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: seat() })))
    expect(badgeOf(isupCardUnderOtherCurrent).length === 1
      && badgeOf(isupCardUnderOtherCurrent)[0].props['data-proof-card-state'] === 'old'
      && textOf(badgeOf(isupCardUnderOtherCurrent)[0]) === '旧卡 · 第 4 步（当前第 2 步）',
    'a card for another proof must get the old badge with the live current stage, got '
      + JSON.stringify(badgeOf(isupCardUnderOtherCurrent).map((node) => [node.props['data-proof-card-state'], textOf(node)])))
    expect(badgeOf(sameProofCurrent).length === 0, 'the current proof card must not show a badge')
    /* another proof stays old even when its stage is above the live stage. */
    const isupHigherUnderOtherCurrent = render(LearnCardFence(fenceProps('goal', isupPayload(7, ISUP_STEPS_7), { inputActions: seat() })))
    expect(badgeOf(isupHigherUnderOtherCurrent).length === 1
      && badgeOf(isupHigherUnderOtherCurrent)[0].props['data-proof-card-state'] === 'old'
      && textOf(badgeOf(isupHigherUnderOtherCurrent)[0]) === '旧卡 · 第 7 步（当前第 2 步）',
    'another proof card with a higher stage is old (never future), got '
      + JSON.stringify(badgeOf(isupHigherUnderOtherCurrent).map((node) => [node.props['data-proof-card-state'], textOf(node)])))

    /* closed current (stage 5): only a closed card on the same proof at stage 5 is current;
     * everything else is old (no future branch exists when the proof is closed). */
    plugin.__test.setProofCurrent({ ok: true, kind: 'closed', proofId: ISUP_PROBLEM, stage: 5, closed: { proofId: ISUP_PROBLEM, stage: 5 } })
    const closedSame = render(LearnCardFence(fenceProps('goal', isupPayload(5, ISUP_STEPS_5, { status: 'closed', reopen: 4, canReopen: true }), { inputActions: seat() })))
    expect(badgeOf(closedSame).length === 0, 'closed card matching the closed current state must not show a badge')
    const closedOld = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4), { inputActions: seat() })))
    expect(badgeOf(closedOld).length === 1 && textOf(badgeOf(closedOld)[0]) === '旧卡 · 第 4 步（当前第 5 步）'
      && badgeOf(closedOld)[0].props['data-proof-card-state'] === 'old', 'old card relative to a closed current must show 旧卡 · 第 4 步（当前第 5 步）')
    const closedHigher = render(LearnCardFence(fenceProps('goal', isupPayload(7, ISUP_STEPS_7), { inputActions: seat() })))
    expect(badgeOf(closedHigher).length === 1 && textOf(badgeOf(closedHigher)[0]) === '旧卡 · 第 7 步（当前第 5 步）'
      && badgeOf(closedHigher)[0].props['data-proof-card-state'] === 'old', 'a higher-stage card under a closed current is old (never future)')
    const liveTypeAtClosedStage = render(LearnCardFence(fenceProps('goal', isupPayload(5, ISUP_STEPS_5), { inputActions: seat() })))
    expect(badgeOf(liveTypeAtClosedStage).length === 1 && textOf(badgeOf(liveTypeAtClosedStage)[0]) === '旧卡 · 第 5 步（当前第 5 步）'
      && badgeOf(liveTypeAtClosedStage)[0].props['data-proof-card-state'] === 'old',
    'a live-type card at the closed stage is not the closed card → old badge')
    const otherProofUnderClosed = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: seat() })))
    expect(badgeOf(otherProofUnderClosed).length === 1 && textOf(badgeOf(otherProofUnderClosed)[0]) === '旧卡 · 第 2 步（当前第 5 步）'
      && badgeOf(otherProofUnderClosed)[0].props['data-proof-card-state'] === 'old', 'another proof card under a closed current gets the old badge')

    /* skipped current (stage 0, empty body): a skipped card for the skipped proof at stage 0 is current;
     * everything else is old with current stage 0. */
    plugin.__test.setProofCurrent({ ok: true, kind: 'skipped', proofId: '', stage: 0, skipped: [ISUP_PROBLEM] })
    const skippedCard = render(LearnCardFence(fenceProps('goal', {
      coach: true, problem: ISUP_PROBLEM, stage: 0, status: 'skipped', tactics: [], goals: [],
    }, { inputActions: seat() })))
    expect(badgeOf(skippedCard).length === 0, 'skipped card matching the skipped current state must not show a badge')
    const oldOnSkipped = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4), { inputActions: seat() })))
    expect(badgeOf(oldOnSkipped).length === 1 && textOf(badgeOf(oldOnSkipped)[0]) === '旧卡 · 第 4 步（当前第 0 步）'
      && badgeOf(oldOnSkipped)[0].props['data-proof-card-state'] === 'old',
    'stage-4 card on a skipped proof must read 旧卡 · 第 4 步（当前第 0 步） as a past card (old), got '
      + JSON.stringify(badgeOf(oldOnSkipped).map((node) => [node.props['data-proof-card-state'], textOf(node)])))
    const liveTypeOnSkipped = render(LearnCardFence(fenceProps('goal', isupPayload(0, []), { inputActions: seat() })))
    expect(badgeOf(liveTypeOnSkipped).length === 1 && textOf(badgeOf(liveTypeOnSkipped)[0]) === '旧卡 · 第 0 步（当前第 0 步）'
      && badgeOf(liveTypeOnSkipped)[0].props['data-proof-card-state'] === 'old',
    'a live-type stage-0 card on a skipped proof is not the skipped card → old badge')
    const otherOnSkipped = render(LearnCardFence(fenceProps('goal', PROOF_GOAL, { inputActions: seat() })))
    expect(badgeOf(otherOnSkipped).length === 1 && textOf(badgeOf(otherOnSkipped)[0]) === '旧卡 · 第 2 步（当前第 0 步）'
      && badgeOf(otherOnSkipped)[0].props['data-proof-card-state'] === 'old', 'another proof card under a skipped current gets the old badge')
    const otherSkippedCard = render(LearnCardFence(fenceProps('goal', {
      coach: true, problem: PROOF_GOAL.problem, stage: 0, status: 'skipped', tactics: [], goals: [],
    }, { inputActions: seat() })))
    expect(badgeOf(otherSkippedCard).length === 1 && textOf(badgeOf(otherSkippedCard)[0]) === '旧卡 · 第 0 步（当前第 0 步）'
      && badgeOf(otherSkippedCard)[0].props['data-proof-card-state'] === 'old',
    'a skipped card for a DIFFERENT proof is not the current skipped card → old badge')
    /* route may also put the skipped proof id in `proofId` instead of `skipped[]`. */
    plugin.__test.setProofCurrent({ ok: true, kind: 'skipped', proofId: ISUP_PROBLEM, stage: 0, skipped: [] })
    const skippedById = render(LearnCardFence(fenceProps('goal', {
      coach: true, problem: ISUP_PROBLEM, stage: 0, status: 'skipped', tactics: [], goals: [],
    }, { inputActions: seat() })))
    expect(badgeOf(skippedById).length === 0, 'skipped card current via current.proofId must not show a badge')

    /* none / null / malformed current → no badge even for a stage-4 card. */
    for (const current of [
      { ok: true, kind: 'none', proofId: '', stage: 0 },
      null,
      undefined,
      { ok: false, kind: 'live', proofId: ISUP_PROBLEM, stage: 7 },
      {},
      { ok: true, kind: 'live', proofId: ISUP_PROBLEM },
      { ok: true, kind: 'closed' },
      { ok: true, kind: 'live', proofId: '', stage: 7 },
    ]) {
      plugin.__test.setProofCurrent(current)
      const v = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4), { inputActions: seat() })))
      expect(badgeOf(v).length === 0, 'no badge expected for current=' + JSON.stringify(current))
    }

    /* pure hook proofStateBadge(payload, current). */
    const badgeFn = plugin.__test.proofStateBadge
    expect(typeof badgeFn === 'function', 'client must export proofStateBadge test hook')
    const oldPayload = isupPayload(4, ISUP_STEPS_4)
    const b1 = badgeFn(oldPayload, live(7))
    expect(b1 !== null && b1.state === 'old' && b1.stage === 4 && b1.currentStage === 7, 'badgeFn old shape wrong: ' + JSON.stringify(b1))
    const future5 = { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5, future: { proofId: ISUP_PROBLEM, stage: 7, baseStage: 5 } }
    const b2 = badgeFn(isupPayload(7, ISUP_STEPS_7), future5)
    expect(b2 !== null && b2.state === 'future' && b2.stage === 7 && b2.currentStage === 5, 'badgeFn future shape wrong: ' + JSON.stringify(b2))
    expect(badgeFn(isupPayload(7, ISUP_STEPS_7), live(7)) === null, 'badgeFn current must be null')
    expect(badgeFn(oldPayload, null) === null, 'badgeFn without current must be null')
    expect(badgeFn(oldPayload, { kind: 'live', proofId: ISUP_PROBLEM, stage: 7 }).state === 'old', 'badgeFn must tolerate a bare view without ok')
    expect(badgeFn({ id: ISUP_PROBLEM, stage: 4, tactics: ISUP_STEPS_4 }, live(7)).state === 'old', 'badgeFn must use id when problem is absent')
    expect(badgeFn({ problem: ISUP_PROBLEM, id: 'other', stage: 4, tactics: ISUP_STEPS_4 }, live(7)).state === 'old', 'badgeFn must prefer problem over id')
    expect(badgeFn({ problem: '', id: '', stage: 4, tactics: ISUP_STEPS_4 }, live(7)) === null, 'badgeFn without an anchor must be null')
    /* S > C on the same proof is future by stage order (evidence: stage-6 card future
     * under current 5; stage-4 future after undo to 3; old-7 future when future=5). */
    const higher = isupPayload(7, ISUP_STEPS_7)
    expect(badgeFn(higher, live(5)).state === 'future', 'S > C on the same proof must be future (no future field)')
    expect(badgeFn(higher, { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5, future: null }).state === 'future', 'S > C with future:null is still future by stage order')
    expect(badgeFn(higher, { ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5, future: { proofId: ISUP_PROBLEM, stage: 5, baseStage: 4 } }).state === 'future',
      'old stage-7 card stays future when the saved branch is stage 5 (evidence f)')
    expect(badgeFn(higher, future5).state === 'future', 'matching future must be future')
    /* another proof is never future, even when its stage is higher. */
    const otherHigher = badgeFn(higher, { ok: true, kind: 'live', proofId: PROOF_GOAL.problem, stage: 5 })
    expect(otherHigher !== null && otherHigher.state === 'old' && otherHigher.stage === 7 && otherHigher.currentStage === 5,
      'a higher-stage card for another proof must be old: ' + JSON.stringify(otherHigher))
    /* closed/skipped cards while current is live → old. */
    const closedCard = isupPayload(7, ISUP_STEPS_7, { status: 'closed' })
    expect(badgeFn(closedCard, live(7)).state === 'old', 'a closed card while current is live must be old, not current')
    const skippedCardPayload = { problem: ISUP_PROBLEM, stage: 0, status: 'skipped', tactics: [] }
    expect(badgeFn(skippedCardPayload, live(7)).state === 'old', 'a skipped card while current is live must be old, not current')
    /* different proof while current live → old with the live current stage. */
    const otherProof = badgeFn(PROOF_GOAL, live(7))
    expect(otherProof !== null && otherProof.state === 'old' && otherProof.stage === 2 && otherProof.currentStage === 7,
      'a different proof card must get old + live current stage: ' + JSON.stringify(otherProof))
    const bClosed = badgeFn(oldPayload, { ok: true, kind: 'closed', proofId: ISUP_PROBLEM, stage: 5, closed: { proofId: ISUP_PROBLEM, stage: 5 } })
    expect(bClosed !== null && bClosed.state === 'old' && bClosed.currentStage === 5, 'badgeFn closed view shape wrong: ' + JSON.stringify(bClosed))
    const bClosedFlat = badgeFn(oldPayload, { ok: true, kind: 'closed', proofId: ISUP_PROBLEM, stage: 5 })
    expect(bClosedFlat !== null && bClosedFlat.state === 'old' && bClosedFlat.currentStage === 5,
      'badgeFn closed view must fall back to top-level proofId/stage when closed is omitted: ' + JSON.stringify(bClosedFlat))
    expect(badgeFn(isupPayload(7, ISUP_STEPS_7), { ok: true, kind: 'closed', proofId: ISUP_PROBLEM, stage: 5, closed: { proofId: ISUP_PROBLEM, stage: 5 } }).state === 'old',
      'a higher-stage card under a closed current is old')
    expect(badgeFn(isupPayload(5, ISUP_STEPS_5), { ok: true, kind: 'closed', proofId: ISUP_PROBLEM, stage: 5, closed: { proofId: ISUP_PROBLEM, stage: 5 } }).state === 'old',
      'a live-type card at the closed stage is old')
    expect(badgeFn(closedCard, { ok: true, kind: 'closed', proofId: ISUP_PROBLEM, stage: 5, closed: { proofId: ISUP_PROBLEM, stage: 5 } }).state === 'old',
      'a closed card at a different stage is old')
    expect(badgeFn(isupPayload(5, ISUP_STEPS_5, { status: 'closed', reopen: 4 }), { ok: true, kind: 'closed', proofId: ISUP_PROBLEM, stage: 5, closed: { proofId: ISUP_PROBLEM, stage: 5 } }) === null,
      'the closed card matching the closed current state is current → no badge')
    const bSkipped = badgeFn(oldPayload, { ok: true, kind: 'skipped', skipped: [ISUP_PROBLEM] })
    expect(bSkipped !== null && bSkipped.state === 'old' && bSkipped.currentStage === 0, 'badgeFn skipped view shape wrong: ' + JSON.stringify(bSkipped))
    expect(badgeFn({ problem: ISUP_PROBLEM, stage: 0, status: 'skipped', tactics: [] }, { ok: true, kind: 'skipped', skipped: [ISUP_PROBLEM] }) === null,
      'the skipped proof card itself (stage 0) is current → no badge')
    expect(badgeFn({ problem: PROOF_GOAL.problem, stage: 0, status: 'skipped', tactics: [] }, { ok: true, kind: 'skipped', skipped: [ISUP_PROBLEM] }).state === 'old',
      'a skipped card for another proof is not current → old')
    expect(badgeFn({ problem: ISUP_PROBLEM, stage: 0, tactics: [] }, { ok: true, kind: 'skipped', skipped: [ISUP_PROBLEM] }).state === 'old',
      'a live-type stage-0 card is not the skipped card → old')

    /* resetProofCurrent(): no current → no badge. */
    plugin.__test.resetProofCurrent()
    const resetView = render(LearnCardFence(fenceProps('goal', oldPayload, { inputActions: seat() })))
    expect(badgeOf(resetView).length === 0, 'after resetProofCurrent there must be no badge')
  } finally {
    plugin.__test.resetProofCurrent()
  }
})

test('future restore (#364): payload.future renders 恢复第 n 步, sends 恢复后续 @s=<card stage>#hash, order before 换题', () => {
  const FUTURE_5 = isupPayload(5, ISUP_STEPS_5, {
    future: { stage: 7, baseStage: 5 },
    note: '这张卡是保留的第 7 步后续分支，当前在第 5 步；点【恢复第 7 步】可切回该分支（当前分支会保留）。',
  })
  const buttonOrder = (view) => nodesOf(view)
    .filter((node) => node.type === 'button' && typeof node.props?.className === 'string'
      && node.props.className.includes('dslc-proof-btn'))
    .map((node) => node.props['data-action'])
  try {
    plugin.__test.setProofCurrent({ ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 5 })
    /* current card at stage 5 with a saved future at 7. */
    const seat = composerSeat()
    const view = render(LearnCardFence(fenceProps('goal', FUTURE_5, { inputActions: seat.inputActions })))
    const restore = actionNodes(view, 'proof-restore-future')
    expect(restore.length === 1, 'payload.future must render exactly one restore button, got ' + restore.length)
    expect(restore[0].props['data-restore-future'] === '7', 'data-restore-future must be the future stage (7), got ' + restore[0].props['data-restore-future'])
    expect(textOf(restore[0]).trim() === '恢复第 7 步', 'restore label must be 恢复第 7 步, got ' + JSON.stringify(textOf(restore[0]).trim()))
    expect(nodesOf(restore[0]).filter((node) => node.type === 'svg').length === 1, 'restore button must carry one inline SVG icon')
    const title = String(restore[0].props.title)
    expect(title.includes('保留') && title.includes('当前') && title.includes('切回'),
      'restore title must explain the preserved branch + kept current branch + switching back, got ' + JSON.stringify(title))
    expect(JSON.stringify(buttonOrder(view)) === JSON.stringify(['proof-submit', 'proof-hint', 'proof-restore-future', 'proof-swap', 'proof-feedback']),
      'restore button must come after submit/hint and before 换题, got ' + JSON.stringify(buttonOrder(view)))
    /* card is the current state (stage 5 == current 5) → no old/future badge. */
    expect(byClass(view, 'dslc-proof-state-badge').length === 0, 'the current card carrying payload.future must not show a badge')
    expect(textOf(view).includes('保留的第 7 步后续分支'), 'note explaining the preserved branch must render')
    /* click sends 恢复后续 with the CARD's own stage (5), not the future stage (7). */
    restore[0].props.onClick()
    expect(seat.sent.length === 1 && seat.sent[0] === '> ' + ISUP_PROBLEM + ' · 恢复后续 @' + TOKEN.isup5,
      'restore click must send 恢复后续 @s=5#..., got ' + JSON.stringify(seat.sent))
    expect(!seat.sent[0].includes('@s=7'), 'restore tag must carry the card stage (5), never the future stage')
    expect(seat.drafted[seat.drafted.length - 1] === '', 'composer draft must be cleared after restore-future send')

    /* English label + title. */
    const enView = render(LearnCardFence(fenceProps('goal', FUTURE_5, { inputActions: composerSeat().inputActions, t: translator(en) })))
    const enRestore = actionNodes(enView, 'proof-restore-future')[0]
    expect(textOf(enRestore).trim() === 'Restore step 7', 'English restore label must be `Restore step 7`, got ' + JSON.stringify(textOf(enRestore).trim()))
    expect(String(enRestore.props.title).includes('preserved') && String(enRestore.props.title).includes('switch back'),
      'English restore title must explain preserved branch + switch back, got ' + JSON.stringify(enRestore.props.title))
    expect(en.proofRestoreFuture === 'Restore step {n}', 'en.proofRestoreFuture drifted')
    expect(zh.proofRestoreFuture === '恢复第 {n} 步', 'zh.proofRestoreFuture drifted')

    /* proof card with future: anchor = id; stage-5 token. */
    const pSeat = composerSeat()
    const proofFuture = Object.assign({}, PROOF_CARD, {
      id: ISUP_PROBLEM, stage: 5, tactics: ISUP_STEPS_5, goals: [], future: { stage: 7, baseStage: 5 },
    })
    const pView = render(LearnCardFence(fenceProps('proof', proofFuture, { inputActions: pSeat.inputActions })))
    const pRestore = actionNodes(pView, 'proof-restore-future')
    expect(pRestore.length === 1 && pRestore[0].props['data-restore-future'] === '7', 'proof card must render the restore-future button')
    expect(JSON.stringify(buttonOrder(pView)) === JSON.stringify(['proof-submit', 'proof-hint', 'proof-restore-future', 'proof-swap', 'proof-feedback']),
      'proof card restore order wrong: ' + JSON.stringify(buttonOrder(pView)))
    pRestore[0].props.onClick()
    expect(pSeat.sent.length === 1 && pSeat.sent[0] === '> ' + ISUP_PROBLEM + ' · 恢复后续 @' + TOKEN.isup5,
      'proof restore click send mismatch: ' + JSON.stringify(pSeat.sent))

    /* stale card with future: after the rewind button, before 换题; token = stale card stage 19. */
    const sSeat = composerSeat()
    const sView = render(LearnCardFence(fenceProps('goal', Object.assign({}, STALE_GOAL, { future: { stage: 7, baseStage: 5 } }), { inputActions: sSeat.inputActions })))
    expect(JSON.stringify(buttonOrder(sView)) === JSON.stringify(['proof-rewind-stale', 'proof-submit', 'proof-hint', 'proof-restore-future', 'proof-swap', 'proof-feedback']),
      'stale+future button order wrong: ' + JSON.stringify(buttonOrder(sView)))
    actionNodes(sView, 'proof-restore-future')[0].props.onClick()
    expect(sSeat.sent.length === 1 && sSeat.sent[0] === '> ' + ISUP_PROBLEM + ' · 恢复后续 @' + TOKEN.stale19,
      'stale restore click must use the card stage (19), got ' + JSON.stringify(sSeat.sent))

    /* closed / skipped cards never show the restore button, even if payload.future is present. */
    const closedFuture = Object.assign({}, FUTURE_5, { status: 'closed', reopen: 4, canReopen: true })
    const closedFutureView = render(LearnCardFence(fenceProps('goal', closedFuture, { inputActions: composerSeat().inputActions })))
    expect(actionNodes(closedFutureView, 'proof-restore-future').length === 0, 'closed card must not show 恢复第 n 步')
    expect(JSON.stringify(buttonOrder(closedFutureView)) === JSON.stringify(['proof-continue', 'proof-reopen', 'proof-swap', 'proof-feedback']),
      'closed card order must stay unchanged, got ' + JSON.stringify(buttonOrder(closedFutureView)))
    const skippedFuture = Object.assign({}, FUTURE_5, { status: 'skipped', stage: 0, tactics: [], goals: [] })
    const skippedFutureView = render(LearnCardFence(fenceProps('goal', skippedFuture, { inputActions: composerSeat().inputActions })))
    expect(actionNodes(skippedFutureView, 'proof-restore-future').length === 0, 'skipped card must not show 恢复第 n 步')
    expect(JSON.stringify(buttonOrder(skippedFutureView)) === JSON.stringify(['proof-continue', 'proof-swap', 'proof-feedback']),
      'skipped card order must stay unchanged, got ' + JSON.stringify(buttonOrder(skippedFutureView)))
    /* confirm cards never show the restore button either (confirm carries no future). */
    const confirmFuture = Object.assign({}, CONFIRM_PAYLOAD, { future: { stage: 7, baseStage: 5 } })
    const confirmFutureView = render(LearnCardFence(fenceProps('goal', confirmFuture, { inputActions: composerSeat().inputActions })))
    expect(actionNodes(confirmFutureView, 'proof-restore-future').length === 0, 'confirm card must not show 恢复第 n 步')
    expect(JSON.stringify(buttonOrder(confirmFutureView)) === JSON.stringify(['proof-confirm', 'proof-confirm', 'proof-swap', 'proof-feedback']),
      'confirm card order must stay unchanged, got ' + JSON.stringify(buttonOrder(confirmFutureView)))

    /* malformed / absent future → no restore button and no empty data-restore-future attribute. */
    for (const future of [undefined, null, {}, { stage: 'x' }, { stage: -1 }, { stage: 7.5 }, '7']) {
      const payload = isupPayload(5, ISUP_STEPS_5, future === undefined ? {} : { future })
      const v = render(LearnCardFence(fenceProps('goal', payload, { inputActions: composerSeat().inputActions })))
      expect(actionNodes(v, 'proof-restore-future').length === 0, 'malformed/absent future must not render restore: ' + JSON.stringify(future))
      expect(nodesOf(v).every((node) => node.props?.['data-restore-future'] === undefined), 'no data-restore-future attr for ' + JSON.stringify(future))
    }
  } finally {
    plugin.__test.resetProofCurrent()
  }
})

test('old cards without future/badge data render exactly as before (#364 regression)', () => {
  plugin.__test.resetProofCurrent()
  const seat = composerSeat()
  const oldGoal = isupPayload(4, ISUP_STEPS_4)
  const view = render(LearnCardFence(fenceProps('goal', oldGoal, { inputActions: seat.inputActions })))
  expect(byClass(view, 'dslc-proof-state-badge').length === 0, 'no badge without current state')
  expect(nodesOf(view).every((node) => node.props?.['data-proof-state-badge'] === undefined
    && node.props?.['data-proof-card-state'] === undefined
    && node.props?.['data-restore-future'] === undefined), 'old cards must not gain empty badge/restore props')
  const text = textOf(view)
  expect(!text.includes('旧卡') && !text.includes('当前第') && !text.includes('恢复第') && !text.includes('恢复后续'),
    'old cards must not mention the badge/restore wording: ' + text.slice(0, 120))
  const order = nodesOf(view)
    .filter((node) => node.type === 'button' && typeof node.props?.className === 'string'
      && node.props.className.includes('dslc-proof-btn'))
    .map((node) => node.props['data-action'])
  expect(JSON.stringify(order) === JSON.stringify(['proof-submit', 'proof-hint', 'proof-swap', 'proof-feedback']),
    'old open card button order must stay submit → hint → swap → feedback, got ' + JSON.stringify(order))
  expect(actionNodes(view, 'proof-step-input').length === 1, 'old card keeps its in-card input')
  expect(actionNodes(view, 'proof-hint').length === 1 && actionNodes(view, 'proof-swap').length === 1
    && actionNodes(view, 'proof-feedback').length === 1 && actionNodes(view, 'proof-submit').length === 1,
  'old card keeps submit/hint/swap/feedback')
  /* old chat cards still get the state token when clicked (token is derived from their payload). */
  actionNodes(view, 'proof-hint')[0].props.onClick()
  expect(seat.sent.length === 1 && seat.sent[0] === '> ' + ISUP_PROBLEM + ' · 提示 @' + TOKEN.isup4,
    'old card hint must send its own state token, got ' + JSON.stringify(seat.sent))
  /* proof card too (PROOF_CARD: stage 0, no problem/id-only anchor). */
  const proofView = render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions: seat.inputActions })))
  expect(byClass(proofView, 'dslc-proof-state-badge').length === 0, 'old proof card must not show a badge')
  expect(nodesOf(proofView).every((node) => node.props?.['data-proof-state-badge'] === undefined
    && node.props?.['data-proof-card-state'] === undefined
    && node.props?.['data-restore-future'] === undefined), 'old proof card must not gain empty badge/restore props')
  actionNodes(proofView, 'proof-hint')[0].props.onClick()
  expect(seat.sent[1] === '> ' + PROOF_CARD.id + ' · 提示 @' + TOKEN.proofCard, 'old proof card hint token mismatch: ' + seat.sent[1])
})

test('stateNotice (#364): legacy/old-tag notice renders as a muted separate line, note stays exact', () => {
  const notice = '未带卡片 state，已按当前第 4 步处理；从旧卡操作请点卡片上的按钮。'
  const note = '旧卡说明：当前证明已到第 4 步。'
  /* goal card: note stays exact in .dslc-goal-note; stateNotice is a separate line after note, before actions. */
  const goalView = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4, { note, stateNotice: notice }), {
    inputActions: composerSeat().inputActions,
  })))
  const notices = byClass(goalView, 'dslc-card-state-notice')
  expect(notices.length === 1, 'goal card must render exactly one .dslc-card-state-notice, got ' + notices.length)
  expect(notices[0].props['data-card-state-notice'] === '1', 'state notice must carry data-card-state-notice="1"')
  expect(textOf(notices[0]) === notice, 'goal state notice text drifted: ' + JSON.stringify(textOf(notices[0])))
  const goalNodes = nodesOf(goalView)
  const noteNodes = goalNodes.filter((node) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('dslc-goal-note'))
  const noteNode = noteNodes.find((node) => textOf(node) === note)
  expect(noteNode !== undefined, 'payload.note must render in its own .dslc-goal-note line')
  expect(textOf(noteNode) === note, 'payload.note must stay exact (stateNotice is a separate field), got ' + JSON.stringify(textOf(noteNode)))
  expect(noteNodes.every((node) => !textOf(node).includes('未带卡片 state')), 'stateNotice must not be folded into payload.note')
  const noteIndex = goalNodes.indexOf(noteNode)
  const noticeIndex = goalNodes.findIndex((node) => node.props?.['data-card-state-notice'] === '1')
  const actionsIndex = goalNodes.findIndex((node) => node.props?.['data-action'] === 'proof-actions')
  expect(noteIndex >= 0 && noticeIndex > noteIndex && actionsIndex > noticeIndex,
    'state notice must sit after note and above the action hint (note=' + noteIndex + ', notice=' + noticeIndex + ', actions=' + actionsIndex + ')')

  /* proof card: stateNotice renders too (proof cards have no payload.note). */
  const proofView = render(LearnCardFence(fenceProps('proof', Object.assign({}, PROOF_CARD, { stateNotice: notice }), {
    inputActions: composerSeat().inputActions,
  })))
  const proofNotices = byClass(proofView, 'dslc-card-state-notice')
  expect(proofNotices.length === 1 && textOf(proofNotices[0]) === notice, 'proof card must render stateNotice')
  const proofNodes = nodesOf(proofView)
  const proofNoticeIndex = proofNodes.findIndex((node) => node.props?.['data-card-state-notice'] === '1')
  const proofActionsIndex = proofNodes.findIndex((node) => node.props?.['data-action'] === 'proof-actions')
  expect(proofActionsIndex > proofNoticeIndex && proofNoticeIndex >= 0, 'proof state notice must sit above the actions')
  expect(nodesOf(proofView).every((node) => !(typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('dslc-goal-note') && textOf(node) === notice)),
  'proof card must not invent a note line from stateNotice')

  /* absent stateNotice → no notice node / no empty attribute (old cards unchanged). */
  const plainGoal = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4, { note }), { inputActions: composerSeat().inputActions })))
  expect(byClass(plainGoal, 'dslc-card-state-notice').length === 0, 'no stateNotice → no notice node')
  expect(nodesOf(plainGoal).every((node) => node.props?.['data-card-state-notice'] === undefined), 'no empty data-card-state-notice attr')
  expect(nodesOf(plainGoal).some((node) => typeof node.props?.className === 'string'
    && node.props.className.split(' ').includes('dslc-goal-note') && textOf(node) === note), 'plain goal note must stay exact')
  const plainProof = render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions: composerSeat().inputActions })))
  expect(byClass(plainProof, 'dslc-card-state-notice').length === 0, 'proof card without stateNotice must not add a notice')
  expect(cardCss.includes('.dslc-card-state-notice{'), 'stylesheet missing .dslc-card-state-notice')
})

test('proof-state CSS + locale keys exist (#364)', () => {
  expect(cardCss.includes('.dslc-proof-state-badge{'), 'stylesheet missing .dslc-proof-state-badge')
  const rule = cssRule('.dslc-proof-state-badge')
  expect(rule.includes('border-radius') && rule.includes('font-size') && rule.includes('white-space:nowrap'),
    'badge CSS must be a compact pill: ' + rule)
  for (const dict of [zh, en]) {
    for (const key of ['proofStateBadge', 'proofRestoreFuture', 'proofRestoreFutureHint']) {
      expect(typeof dict[key] === 'string' && dict[key] !== '', 'locale missing ' + key)
    }
  }
  expect(zh.proofRestoreFutureHint.includes('保留') && zh.proofRestoreFutureHint.includes('切回'), 'zh restore hint must explain the preserved branch')
  expect(en.proofRestoreFutureHint.includes('preserved') && en.proofRestoreFutureHint.includes('switch back'), 'en restore hint must explain the preserved branch')
})

test('proof-current poller (#364): no fetch/timer in the smoke runtime (window.fetch absent)', () => {
  const calls = []
  const intervals = []
  const realFetch = globalThis.fetch
  const realSetInterval = globalThis.setInterval
  globalThis.fetch = (url) => { calls.push(String(url)); return Promise.resolve({ ok: true, status: 204 }) }
  globalThis.setInterval = (fn, ms) => { intervals.push(ms); return realSetInterval(fn, ms) }
  try {
    plugin.__test.resetProofCurrent()
    const view = render(LearnCardFence(fenceProps('goal', isupPayload(4, ISUP_STEPS_4), { inputActions: composerSeat().inputActions })))
    const proofView = render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions: composerSeat().inputActions })))
    expect(calls.every((url) => !url.includes('/sokonanoda-proof-current')),
      'the poller must not fetch when window.fetch is absent (smoke runtime): ' + calls.join(', '))
    expect(intervals.every((ms) => ms !== 2500), 'the poller must not start a 2.5s timer in the smoke runtime: ' + JSON.stringify(intervals))
    expect(byClass(view, 'dslc-proof-state-badge').length === 0 && byClass(proofView, 'dslc-proof-state-badge').length === 0,
      'no badge may appear in the smoke runtime without a current state')
  } finally {
    globalThis.fetch = realFetch
    globalThis.setInterval = realSetInterval
    plugin.__test.resetProofCurrent()
  }
})

testAsync('proof-current poller (#364): real-browser path starts one shared 2.5s timer, caches the response, cleans up', async () => {
  const realSetInterval = globalThis.setInterval
  const realClearInterval = globalThis.clearInterval
  const hadWindowFetch = Object.prototype.hasOwnProperty.call(globalThis.window, 'fetch')
  const previousWindowFetch = globalThis.window.fetch
  const fetched = []
  const intervals = []
  const cleared = []
  try {
    plugin.__test.resetProofCurrent()
    globalThis.window.fetch = (url, options) => {
      fetched.push({ url: String(url), options: options || null })
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ok: true, kind: 'live', proofId: ISUP_PROBLEM, stage: 7, updatedAt: 't1' }),
      })
    }
    globalThis.setInterval = (fn, ms) => { const handle = { fn, ms }; intervals.push(handle); return handle }
    globalThis.clearInterval = (handle) => { cleared.push(handle) }
    const oldGoal = isupPayload(4, ISUP_STEPS_4)
    const seat = () => composerSeat().inputActions
    /* first mounted proof/goal card: immediate GET + one shared 2.5s timer. */
    const firstView = render(LearnCardFence(fenceProps('goal', oldGoal, { inputActions: seat() })))
    expect(fetched.length === 1 && fetched[0].url === '/sokonanoda-proof-current',
      'first mounted card must GET /sokonanoda-proof-current, got ' + JSON.stringify(fetched))
    expect(fetched[0].options !== null && fetched[0].options.cache === 'no-store', 'poll must use cache: no-store')
    expect(intervals.length === 1 && intervals[0].ms === 2500, 'one shared 2.5s timer expected, got ' + JSON.stringify(intervals.map((item) => item.ms)))
    expect(byClass(firstView, 'dslc-proof-state-badge').length === 0, 'no badge before the first response arrives')
    /* another mounted card shares the timer + cache; no extra timer or request. */
    render(LearnCardFence(fenceProps('proof', PROOF_CARD, { inputActions: seat() })))
    expect(intervals.length === 1, 'second mounted card must reuse the shared timer, got ' + intervals.length)
    expect(fetched.length === 1, 'second mounted card must not fire another immediate fetch, got ' + fetched.length)
    /* let the resolved response reach the shared cache; a fresh render picks it up. */
    await new Promise((resolve) => setTimeout(resolve, 0))
    const cachedView = render(LearnCardFence(fenceProps('goal', oldGoal, { inputActions: seat() })))
    const badges = byClass(cachedView, 'dslc-proof-state-badge')
    expect(badges.length === 1 && badges[0].props['data-proof-card-state'] === 'old'
      && textOf(badges[0]) === '旧卡 · 第 4 步（当前第 7 步）',
    'polled /sokonanoda-proof-current response must drive the badge, got ' + JSON.stringify(badges.map((node) => textOf(node))))
    /* interval tick polls again; the timer stays alive while cards are mounted. */
    intervals[0].fn()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetched.length === 2, 'an interval tick must poll /sokonanoda-proof-current again, got ' + fetched.length)
    expect(cleared.length === 0, 'the timer must stay alive while cards are mounted')
    /* reset clears the shared timer + cache; with window.fetch gone nothing restarts. */
    plugin.__test.resetProofCurrent()
    expect(cleared.length === 1 && cleared[0] === intervals[0], 'resetProofCurrent must clear the shared timer')
    globalThis.window.fetch = undefined
    const afterView = render(LearnCardFence(fenceProps('goal', oldGoal, { inputActions: seat() })))
    expect(intervals.length === 1 && fetched.length === 2, 'no poller may start after reset when window.fetch is absent')
    expect(byClass(afterView, 'dslc-proof-state-badge').length === 0, 'badge must clear after resetProofCurrent')
  } finally {
    plugin.__test.resetProofCurrent()
    globalThis.setInterval = realSetInterval
    globalThis.clearInterval = realClearInterval
    if (hadWindowFetch) globalThis.window.fetch = previousWindowFetch
    else delete globalThis.window.fetch
  }
})

async function runAsyncTests() {
  for (const item of asyncTests) {
    try {
      await item.body()
      passes += 1
      console.log('PASS  ' + item.name)
    } catch (error) {
      failures.push(item.name)
      console.error('FAIL  ' + item.name)
      console.error('      ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  console.log('')
  console.log('CLIENT SMOKE: ' + passes + ' passed, ' + failures.length + ' failed')
  if (failures.length > 0) process.exitCode = 1
}
runAsyncTests()
