#!/usr/bin/env node
// quiz-proxy —— 本地 OpenAI 兼容「中转模型站」（零依赖，Node >= 20，实测 Node 24）。
//
// 分流（按请求里【最后一条 user 消息】的文本，model 为 quiz-auto 时）：
//   ① 字母答案 A–D（可带 `> <题号>` 首行；#359 起点选项自动带上）→ 本地题库引擎判卷
//      （毫秒级、不调任何模型），反馈带题号并自动附下一题；题号与当前 issued 不一致 ⇒
//      stale 回复（不判分、不推进、不写 history）。
//   ② 开始做题/下一题/继续/… → 本地引擎出题（不调任何模型）；
//   ③ 其它消息       → 慢路径：原样转发到 opencode-go（用户现有 key 的慢思考）。
//   ④ 卡片模式（QUIZ_PROXY_CARDS=learn，且请求 tools 里声明了 learn_card 时）：
//      快路径直接以 assistant 身份发 learn_card 的 tool_call → DSH 聊天里渲染真卡片；
//      点选项发带题号的普通消息（文字输入框回字母也照常判当前题）；工具结果回来（role=tool）时按
//      tool_call_id 认领并回一条空 content + finish_reason=stop（绝不走慢路径）。
//      QUIZ_PROXY_CARDS=1 保留旧的 ask_user_question 点选卡片逻辑（legacy，默认关闭）。
//
// 只监听 127.0.0.1。日志写 stderr，**永不打印 API key**。
//
// CLI：node server.mjs            （环境变量见 README.md / DEFAULTS）
// 测试：import { createQuizProxy } from './server.mjs'
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  CODE_MAX_BYTES,
  extractFencedCode,
  gradeCodeSubmission,
} from './code-grade.mjs';
/* #299：证明题第 4 条轨道 —— 显式卡片动作的分类与流程（引擎命令/判卷/卡片）。
 * 翻译由 Host 注入（LLM 只在 Host 侧），本文件不持有任何证明题状态。 */
import { PROOF_ACTION_TYPES, classifyProofFast, createProofFlow } from './proof-flow.mjs';
import { classifyIntent, factsOfState } from './proof-intent.mjs';

const execFileAsync = promisify(execFile);

/* 供 Host 半的 decideFast 复用（围栏识别），不复制第二份正则。 */
export { CODE_MAX_BYTES, extractFencedCode };

// ───────────────────────── 常量 ─────────────────────────
export const ENGINE_REL = path.join('courses', 'set-theory', 'knowledge', 'engine.py');
/** 会话预检脚本（issue #151）：出题前查文本规则 + 卡片覆盖 + 无卡兜底。 */
export const PREFLIGHT_REL = path.join('scripts', 'lesson-preflight.py');
/* 用户 2026-12-17「不应该有时限」：本地预检/引擎/判卷/翻译/上游默认 0 = 不限时，
 * 只有显式正数（options 或环境变量）才启用上限。 */
const DEFAULT_PREFLIGHT_TIMEOUT_MS = 0;
/** 连续多少道被预检拦下的题就暂停出题（避免死循环，也避免把坏题发出去）。 */
export const PREFLIGHT_MAX_SKIPS = 5;
/** 同一 qid 的预检结果缓存时间：题库内容在会话内很少变，避免每题都起一个 python。 */
const PREFLIGHT_CACHE_TTL_MS = 60_000;
export const QUIZ_MODEL = 'quiz-auto';
export const SLOW_MODEL = 'deepseek-v4.1-flash';
/**
 * 慢路径用的上游 API key 名。默认跟当前会话的 provider 一致（opencode-go-7），
 * 换 provider 时只改这一个默认值或设 QUIZ_PROXY_API_KEY_ENV。
 */
export const API_KEY_NAME = String(process.env.QUIZ_PROXY_API_KEY_ENV || 'OPENCODE_GO_API_KEY_7').trim();

const DEFAULT_UPSTREAM = 'https://opencode.ai/zen/go/v1/chat/completions';
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3090;
const DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 0;
const DEFAULT_ENGINE_TIMEOUT_MS = 0;

const LETTER_RE = /^\s*([A-Da-d])\s*$/;
const START_RE = /^\s*(?:开始做题|练几题|出题|下一题|下一道|继续|继续做题|继续练习|继续答题|接着做题|继续做|继续练|换一题|换一道|再来一题|再来一道|next)\s*[!！。.~～?？]*\s*$/i;
const LETTER_LOOSE_RE = /(?:^|[^A-Za-z])(?:选|答案|我选|choose|answer)?\s*[:：]?\s*[（(\[【]?\s*([A-Da-d])\s*[）)\]】]?\s*(?:[.。、)）]|$)/;
const CJK_LETTERS = { 甲: 'A', 乙: 'B', 丙: 'C', 丁: 'D' };
const BACK_RE = /^\s*(?:上一题|上一道(?:题)?|回上一题|回到上一题|回到上一道(?:题)?|回到刚才(?:那|这)道题|回到刚才的题|刚才那题|刚才那道题|刚才的题|回看(?:一下)?(?:刚才)?(?:那题|那道题|上一题)?|重看(?:一下)?(?:上一题)?)(?:了|吧|啊|呢|\?|？|。|!|！)*\s*$/i;
const SKIP_RE = /^(?:我会了|懂了不用做|太简单|跳过(?:这个|本)?知识点|跳过)$/;
const MAP_RE = /^\s*(?:(?:学习)?地图|我在哪(?:里|儿)?|到哪(?:了|儿)?|进度|学到哪|还有多少|学习概况|学习进度|学习进展|看看?进度|看下进度)(?:了|啦|呀|呢)?\s*[!！。.?？~～]*\s*$/i;
/* #315：选择题卡选项末行「给点提示」= explain 请求；旧词「我不知道」保留兼容。
 * 只认短口令（锚定整句）；长句如「给点提示这题怎么做」仍是 null 交模型。 */
const EXPLAIN_RE = /^(?:我)?(?:不懂|不会|不明白|不知道|看不懂|没懂|不理解|给点提示|给个提示|来点提示|给点思路|给些提示|提示一下|提示下|讲讲|讲一下|讲解|解释(?:一下)?|知识卡|卡片|帮我讲(?:讲|解)?|这题(?:是)?(?:什么|怎么)|为什么这题)(?:这题|一下|下|吧|啊|呢|\?|？|。|!|！)*$/;
/* C9.4：代码练习（真内核判卷）。命令是**短口令**，不做句子内匹配。 */
const CODE_CMD_RE = /^\s*(?:来|出|给|看|练)?(?:一?道|个)?(?:代码题|代码练习|编程题|写代码|写代码题|code)\s*[!！。.~～?？]*\s*$/i;
const CODE_SKIP_RE = /^\s*(?:跳过|放弃|不会|不做|不想做|先不)(?:这|本)?(?:道)?(?:代码)(?:题|练习)?\s*[!！。.~～?？]*\s*$/i;
/* #361：手打「> <题号> + 换行 + 转证明」= 题卡【转证明】按钮（`> <题号> · 转证明题`）的
 * 自然语言写法。只认**带题号 tag 的整句短口令**（`转证明` / `转证明题` / `转证明一下` /
 * `转成证明` / `转成证明题` / `转个证明题` 等，可带「请/帮我/把这道题」）；长句、疑问句
 * 和没有题号的裸「转证明」仍交模型，不猜意图。 */
const TO_PROOF_NL_RE = /^(?:请|麻烦)?\s*(?:帮我)?\s*(?:把)?\s*(?:这?道?题|这题|它)?\s*(?:转|改|变)(?:成|为)?\s*(?:一下)?\s*(?:一?道|一?个)?\s*(?:证明题?|证明)(?:一下|题)?(?:吧|啊|呀)?[!！。.~～?？]*$/;

// 卡片模式常量
export const ASK_TOOL_NAME = 'ask_user_question'; // legacy：点选卡片（QUIZ_PROXY_CARDS=1）
export const LEARN_CARD_TOOL_NAME = 'learn_card';

/**
 * learn_card 是纯展示工具：DSH 执行完工具会**再请求一次模型**，这一轮必须回一条
 * assistant 消息把回合关掉。回 `content:''` 时 DSH 不会把它记成一条 assistant 消息，
 * 于是它带着**同一条 tool 结果**反复重试（实测一次点题重试 6 次），最终界面报
 * 「卡片渲染失败」。所以这里回一个**非空但不可见**的零宽空格：DSH 记为普通
 * assistant 文本（渲染为空白），回合正常结束，卡片仍是唯一可见输出。
 * 需要完全静默可设 QUIZ_PROXY_ECHO_CONTENT=''。
 */
export const ECHO_SILENT_CONTENT =
  process.env.QUIZ_PROXY_ECHO_CONTENT === undefined
    ? '\u200b'
    : String(process.env.QUIZ_PROXY_ECHO_CONTENT); // 真卡片插件 @local/dsh-learn-card
const CARD_ID_PREFIX = 'quiz-';
const CARD_HEADER_MAX_CHARS = 60;
const CARD_REPLY_CACHE_LIMIT = 200;
const CARD_PENDING_LIMIT = 100;
/** I2：题目已更新（句柄对不上）时的固定提示。 */
const STALE_QUESTION_TEXT = '这道题已更新，请按屏幕上的题重答。';
/** #270：引擎把状态里的 issued 题换掉（旧状态分叉）时的自愈提示；全程最多一次。 */
const STALE_RESET_TEXT = '状态已重置，这是新题（刚才那题的作答没有记上）。';
/** #270：同一 issued 连续第二次拿不到 resume ⇒ 状态无法自愈，响亮失败而不是无限 stale。 */
const STALE_RESET_FAIL_TEXT = '本地做题状态没能自动恢复（引擎连续两次换掉了当前题）：先回「开始做题」重新发一题；还不行就重启 dsh web 后再试。';
/** 连续重置的判定窗口：窗口内没有一次成功判分就再次重置 ⇒ 算「连续」。 */
const STALE_RESET_WINDOW_MS = 10 * 60 * 1000;
/** 句柄/判分幂等缓存的容量上限。 */
const HANDLE_LIMIT = 500;
const GRADE_CACHE_LIMIT = 200;

/**
 * #284：快路径里「做题回合」的类型 —— 出题、判分、换题、跳过、回看都必须由题库
 * 引擎回答。这些回合在引擎超时/出错时**绝不**交给慢模型：模型会自己编一张「题号
 * 相同、题面不同」的卡片（题库里那个题号是另一道题），判分仍读真题库 ⇒ 判分错位/
 * 换题。其它回合（进度/讲解）仍可 fail-open 给模型。
 */
export const QUIZ_TURN_TYPES = Object.freeze([
  'answer', 'next', 'skip', 'open', 'back', 'code', 'code-next', 'code-skip',
  /* #299：证明题卡片显式动作也是「做题回合」——失败绝不回落模型（#284 守卫）。 */
  ...PROOF_ACTION_TYPES,
]);
const QUIZ_TURN_TYPE_SET = new Set(QUIZ_TURN_TYPES);

/** 这个 `fast.type` 是否属于「做题回合」（#284：兜底时不许模型出题）。 */
export function isQuizTurnType(type) {
  return QUIZ_TURN_TYPE_SET.has(String(type === undefined || type === null ? '' : type));
}

/** 用户输入归一化：去 markdown 代码标记/空白，全角字母转半角，甲乙丙丁映射。 */
export function normalizeUserText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[`*_~]/g, '')
    .replace(/[ＡＢＣＤａｂｃｄ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\s+/g, ' ')
    .trim();
}

/** 从（可能很啰嗦的）用户输入里抽 1-based 选项序号；抽不到返回 0。 */
export function parseChoiceLetter(raw) {
  const text = normalizeUserText(raw);
  if (text === '') return 0;
  const cjk = text.match(/[甲乙丙丁]/);
  if (cjk && text.replace(/[甲乙丙丁]/g, '').replace(/[\s选答案:：]/g, '') === '') {
    return 'ABCD'.indexOf(CJK_LETTERS[cjk[0]]) + 1;
  }
  const strict = text.match(LETTER_RE);
  if (strict) return 'ABCD'.indexOf(strict[1].toUpperCase()) + 1;
  if (text.length <= 12) {
    const loose = text.match(LETTER_LOOSE_RE);
    if (loose) return 'ABCD'.indexOf(loose[1].toUpperCase()) + 1;
  }
  return 0;
}
const ENCOURAGEMENTS = [
  '这一步很稳。',
  '保持这个节奏。',
  '思路已经对了。',
  '手感不错。',
  '继续这样推下去就好。',
  '很好，就这样一点点来。',
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ───────────────────────── 小工具 ─────────────────────────
function defaultLogger(line) {
  process.stderr.write(`[${new Date().toISOString()}] ${line}\n`);
}

function defaultCredentialsPath() {
  return path.join(os.homedir(), '.dsh', '.credentials.yaml');
}

/** 只从 credentials.yaml 抽当前 key 名（`API_KEY_NAME`）这一行；绝不打日志。 */
export function readApiKeyFromCredentials(file, keyName = API_KEY_NAME) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const escaped = keyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = text.match(new RegExp('^\\s*' + escaped + '\\s*:\\s*(.+?)\\s*$', 'm'));
    if (!match) return '';
    let value = match[1].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    return value;
  } catch {
    return '';
  }
}

/** 环境变量优先，其次 ~/.dsh/.credentials.yaml。 */
export function loadApiKey({ credentialsPath } = {}) {
  const fromEnv = String(process.env[API_KEY_NAME] || '').trim();
  if (fromEnv) return fromEnv;
  return readApiKeyFromCredentials(credentialsPath || defaultCredentialsPath());
}

/** 从 startDir 逐级向上找含 engine.py 的仓库根。 */
/* ── 升级提醒（用户 2026-11-23：后台 quiz-auto 升级要给个提醒）────────────────
 * 启动时算一次 server.mjs 指纹，和 run/last-build.json 里记的比：
 *   变了 ⇒ 写 run/announce.json（一次性），下一条快路径回复开头带一行「服务已更新」；
 *   没变 ⇒ 不动。
 * 这样重启/换代码后，用户第一眼就知道「后台动过什么」，不用猜为什么行为变了。
 */
const BUILD_FILE = 'last-build.json';
const ANNOUNCE_FILE = 'announce.json';

export function buildRev(file) {
  try {
    const bytes = fs.readFileSync(file);
    return crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 12);
  } catch {
    return '';
  }
}

export function recordBuild(runDir, { rev, mode, pid }) {
  try {
    fs.mkdirSync(runDir, { recursive: true });
    const file = path.join(runDir, BUILD_FILE);
    let previous = '';
    try {
      previous = JSON.parse(fs.readFileSync(file, 'utf8')).rev || '';
    } catch {
      previous = '';
    }
    const record = { rev, mode, pid, at: new Date().toISOString() };
    fs.writeFileSync(file, JSON.stringify(record, null, 2));
    if (previous !== '' && previous !== rev) {
      fs.writeFileSync(path.join(runDir, ANNOUNCE_FILE), JSON.stringify({ ...record, previous }, null, 2));
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** 取出并清掉一次性提醒（返回一行文字，或空串）。 */
export function takeAnnouncement(runDir, { rev, mode }) {
  const file = path.join(runDir, ANNOUNCE_FILE);
  let record = null;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return '';
  }
  try {
    fs.unlinkSync(file);
  } catch {
    /* 删不掉也不影响：下次会再试 */
  }
  const modeText = mode === 'learn' ? '卡片模式' : '纯文本模式';
  return '🔧 题库服务已更新（rev ' + String(rev || '') + ' · ' + modeText + '）——行为可能和刚才不同。';
}

export function findRepoRoot(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, ENGINE_REL))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** 仓库根解析：显式参数 > QUIZ_PROXY_REPO > server.mjs 自身位置 > 当前目录。 */
export function resolveRepoRoot(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.QUIZ_PROXY_REPO) candidates.push(process.env.QUIZ_PROXY_REPO);
  candidates.push(path.resolve(__dirname, '..', '..')); // .cache/quiz-proxy -> 仓库根
  candidates.push(process.cwd());
  for (const candidate of candidates) {
    const root = findRepoRoot(candidate);
    if (root) return root;
  }
  throw new Error(
    '找不到仓库根（要求存在 ' + ENGINE_REL + '）；可用环境变量 QUIZ_PROXY_REPO 指定',
  );
}

/** OpenAI content（string 或 parts 数组）→ 纯文本。 */
export function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          if (typeof part.text === 'string') return part.text;
          if (part.type === 'text' && typeof part.content === 'string') return part.content;
        }
        return '';
      })
      .join('');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return '';
}

/**
 * DSH 会把运行时上下文（时间、时区、elapsed）作为**额外的 user 消息**追加在真实输入之后，
 * 形如 "Time sampled while preparing turn …" / "Browser time zone for this request …" /
 * "Current runtime context: …". 快路径必须跳过这些，取最后一条**真实**用户消息。
 */
export function isRuntimeContextText(text) {
  if (typeof text !== 'string') return false;
  const head = text.trimStart().slice(0, 64);
  return /^(?:Time sampled|Browser time zone|Elapsed since|Current runtime context|Current working directory|Current DSH file policy|Approval policy|You are the Team Lead|You are an AI agent|\[model changed|Background subagent|Team message from|\[system\]|\[reminder\]|<system-reminder|<user_instructions|<runtime|<environment|A skill is a reusable set|Agent Teams is available|Current runtime context)/i.test(
    head,
  );
}

export function extractConversation(messages) {
  const systemParts = [];
  const userParts = [];
  const substantive = [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'system') systemParts.push(contentToText(message.content));
    else if (message.role === 'user') {
      const text = contentToText(message.content);
      userParts.push(text);
      if (!isRuntimeContextText(text)) substantive.push(text);
    }
  }
  return {
    systemText: systemParts.join('\n'),
    firstUserText: substantive.length ? substantive[0] : (userParts.length ? userParts[0] : ''),
    lastUserText: substantive.length ? substantive[substantive.length - 1] : '',
    userCount: userParts.length,
    charCount: systemParts.join('\n').length + userParts.reduce((sum, text) => sum + text.length, 0),
  };
}

/** fingerprint = sha1(system 内容 + "\n" + 第一条 user 内容)。 */
export function fingerprintOf(messages) {
  const { systemText, firstUserText } = extractConversation(messages);
  return crypto.createHash('sha1').update(systemText + '\n' + firstUserText).digest('hex');
}


/** 默认单学习流（跨轮共享）：system prompt 每轮都会变，fingerprint 会漂，不能当会话 ID 用。 */
export function stateKeyOf(app, fingerprint) {
  return app && app.perConversation === true ? fingerprint : 'default';
}

export function stateFileOf(app, fingerprint) {
  /* backend 模式：读共享的 learn state（只读；写走 learn/server.py 的 `/engine`）。
   * 单用户下所有会话共用一份游标；stateKey 仍用于卡片句柄/串行锁。 */
  if (app && app.backend && typeof app.backend.stateFile === 'string' && app.backend.stateFile !== '') {
    return app.backend.stateFile;
  }
  return path.join(app.stateDir, stateKeyOf(app, fingerprint) + '.json');
}

// ───────────────────────── 题目句柄（I2：qid + nonce） ─────────────────────────
/**
 * V5 正确性不变量 I2：题目句柄 nonce = **题面内容 hash**（qid + plain/prompt + 选项）。
 * 稳定可复算：只要题库没变，任何时候从 engine 的 question 对象算出的 nonce 都一样。
 */
export function questionNonce(question) {
  const q = question || {};
  const options = Array.isArray(q.options) ? q.options.map((item) => String(item)) : [];
  const material = [
    String(q.id || ''),
    String(q.plain || ''),
    String(q.prompt || ''),
    ...options,
  ].join('\u0001');
  return crypto.createHash('sha1').update(material).digest('hex').slice(0, 16);
}

/**
 * 记录「这个 state key 最近一次发给屏幕上的题」；返回句柄。
 * issueId 单调递增：响应层用它判断「这一轮到底有没有发新题」，决定要不要带句柄响应头。
 */
export function rememberQuestionHandle(app, stateKey, question) {
  const qid = String((question && question.id) || '');
  if (qid === '') return null;
  const previous = app.questionHandles.get(stateKey);
  const handle = {
    qid,
    nonce: questionNonce(question),
    issueId: (previous && Number(previous.issueId) ? Number(previous.issueId) : 0) + 1,
    at: Date.now(),
  };
  app.questionHandles.set(stateKey, handle);
  trimOldest(app.questionHandles, HANDLE_LIMIT);
  return handle;
}

/** 记录「这个 state key 当前发到屏幕上的代码练习」（提交时对齐 issued_code 用）。 */
export function rememberIssuedCode(app, stateKey, exercise) {
  if (!exercise || typeof exercise.id !== 'string' || exercise.id === '') return null;
  const entry = { ...exercise, at: Date.now() };
  app.issuedCode.set(stateKey, entry);
  trimOldest(app.issuedCode, HANDLE_LIMIT);
  return entry;
}

/** 句柄 → 响应头（对用户不可见，DSH 忽略；测试/排障可断言）。 */
export function questionHandleHeaders(handle) {
  if (!handle || !handle.qid || !handle.nonce) return {};
  return { 'x-quiz-qid': String(handle.qid), 'x-quiz-nonce': String(handle.nonce) };
}

/** 判分请求可显式携带句柄（响应头回显即可；headers 优先，其次 body）。 */
export function extractRequestHandle(req, body) {
  const headers = (req && req.headers) || {};
  const bodyHandle =
    body && body.quiz_handle && typeof body.quiz_handle === 'object' ? body.quiz_handle : {};
  const first = (...values) => {
    for (const value of values) {
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
    }
    return '';
  };
  const qid = first(headers['x-quiz-qid'], body && body.quiz_qid, bodyHandle.qid);
  const nonce = first(headers['x-quiz-nonce'], body && body.quiz_nonce, bodyHandle.nonce);
  return qid !== '' && nonce !== '' ? { qid, nonce, explicit: true } : null;
}

/**
 * 引擎当前 issued 题的探测（不推进）：`{ kind, question, position, reason, error }`。
 * `reason` 原样保留 —— `resume` 之外的值说明引擎把已发出的题换掉了（#270 的现场）。
 */
async function probeIssuedQuestion(app, stateFile) {
  let step = null;
  try {
    step = await engineNext(app, stateFile, false);
  } catch {
    return { kind: '', question: null, position: null, reason: '', error: true };
  }
  const reason = step && step.decision && typeof step.decision.reason === 'string'
    ? step.decision.reason
    : '';
  const question = step && step.kind === 'question' && step.question ? step.question : null;
  return { kind: step ? step.kind : '', question, position: (step && step.position) || null, reason, error: false };
}

/** 引擎当前 issued 题（不推进）：{ question, position } | null。 */
async function currentIssuedQuestion(app, stateFile) {
  const probe = await probeIssuedQuestion(app, stateFile);
  if (!probe.question || probe.reason !== 'resume') return null;
  return { question: probe.question, position: probe.position || null };
}

/**
 * I2：判分前把「屏幕上的题」和「engine 当前 issued 题」对上。
 * - 显式句柄的 qid / nonce 对不上 ⇒ stale；
 * - 无句柄（代理重启 / 从未经代理出题）⇒ 用引擎当前题补记句柄（宽松，保留旧行为）；
 * - 返回 { ok, reason?, question, position, qid, nonce, handle }。
 */
async function resolveGradeTarget(app, stateKey, stateFile, requestHandle) {
  const state = readStateJson(stateFile);
  if (!state || !state.issued_qid) {
    return { ok: false, reason: 'no-question', question: null, position: null };
  }
  const issued = String(state.issued_qid);
  const probe = await probeIssuedQuestion(app, stateFile);
  const current = probe.question && probe.reason === 'resume'
    ? { question: probe.question, position: probe.position }
    : null;
  if (!current || String((current.question || {}).id || '') !== issued) {
    return {
      ok: false,
      reason: 'stale',
      question: current ? current.question : (probe.question || null),
      position: current ? current.position : (probe.position || null),
      issued,
      engineReason: probe.reason,
      engineErrored: probe.error === true,
    };
  }
  const nonce = questionNonce(current.question);
  if (requestHandle && requestHandle.qid !== issued) {
    return { ok: false, reason: 'stale', question: current.question, position: current.position, issued };
  }
  if (requestHandle && requestHandle.nonce !== nonce) {
    return { ok: false, reason: 'stale', question: current.question, position: current.position, issued };
  }
  const known = app.questionHandles.get(stateKey);
  if (known && known.qid === issued && known.nonce !== nonce) {
    /* 代理记录里「屏幕上那道题」的 nonce 与 engine 当前题不一致 ⇒ 状态漂移，
     * 判分一律不记（这正是「用户看到 A 题、判分记到 B 题」的事故防线）。 */
    return { ok: false, reason: 'stale', question: current.question, position: current.position, issued };
  }
  const handle = rememberQuestionHandle(app, stateKey, current.question);
  /* 判分成功 = 状态自愈成功；清掉「连续重置」计数，让下一次真漂移仍有一次自愈机会。 */
  if (app.staleResets) app.staleResets.delete(stateKey);
  return { ok: true, question: current.question, position: current.position, qid: issued, nonce, handle };
}

/** 是否是选择题（verbatim 引擎题面有选项）。 */
function isChoiceQuestion(question) {
  return Boolean(question) && (question.kind || 'choice') === 'choice' && Array.isArray(question.options) && question.options.length >= 2;
}

/** I3：同一 (qid, nonce) 的显式句柄判分幂等缓存。 */
function gradeCacheKey(stateKey, qid, nonce) {
  return stateKey + '\u0001' + String(qid) + '\u0001' + String(nonce);
}

function readGradeCache(app, stateKey, qid, nonce) {
  const cached = app.gradeResults.get(gradeCacheKey(stateKey, qid, nonce));
  return cached || null;
}

function writeGradeCache(app, stateKey, qid, nonce, reply) {
  app.gradeResults.set(gradeCacheKey(stateKey, qid, nonce), reply);
  trimOldest(app.gradeResults, GRADE_CACHE_LIMIT);
}

/**
 * I2：句柄校验失败时的回退回复 —— 不判分、不 advance、不写历史，
 * 只把 engine **当前**题重新发一遍（text 模式给文本，卡片模式给卡片）。
 */
async function buildStaleQuestionReply(app, stateKey, stateFile, resolved, cardMode) {
  const question = resolved.question || null;
  let handle = null;
  let toolCall = null;
  const lines = [STALE_QUESTION_TEXT];
  if (question) {
    handle = rememberQuestionHandle(app, stateKey, question);
    if (cardMode && isChoiceQuestion(question)) {
      toolCall =
        app.cardsMode === 'learn'
          ? buildLearnQuestionCard(question, resolved.position)
          : buildQuestionCard(app, stateKey, stateFile, question);
    } else {
      lines.push(formatQuestion(question, '', resolved.position));
    }
  } else {
    lines.push('回「开始做题」重新发一题吧。');
  }
  return { kind: 'stale', text: lines.join('\n\n'), toolCall, handle, stale: true };
}

/**
 * #359：回答消息里自带题号（点旧卡发的 `> <题号>\n<字母>`）而当前 `issued_qid` 已换题时
 * 的说明文字。旧题/排队/换题后点旧卡 ⇒ 这条不记分，并点明「你点的是哪题、当前是哪题」。
 */
export function expectedQidStaleText(expectedQid, currentQid) {
  const expected = String(expectedQid || '');
  const current = String(currentQid || '');
  if (current !== '') {
    return '你点的是 ' + expected + '，但当前已经换到 ' + current + ' 了；这条没有记分。';
  }
  return '你点的是 ' + expected + '，但当前已经没有在作答的题了；这条没有记分。';
}

/**
 * #359：消息里的题号 ≠ 当前 `issued_qid` ⇒ **不判分、不推进、不写 history**，也不走
 * #270 的 stale 自愈 reset（不碰 `issued_qid`）；只回明确说明 + 引擎当前题（有就重发，
 * 没有就提示回「继续做题」）。与 I2 的「状态分叉 stale」是两条不同的防线：
 * I2 对齐屏幕题与引擎题，本函数对齐**用户点的题**与当前 issued 题。
 */
async function expectedQidStaleReply(app, stateKey, stateFile, expectedQid, currentQid, cardMode) {
  const lines = [expectedQidStaleText(expectedQid, currentQid)];
  let toolCall = null;
  let handle = null;
  let current = null;
  if (currentQid !== '') {
    const probe = await currentIssuedQuestion(app, stateFile);
    if (probe !== null && probe.question && String(probe.question.id || '') === currentQid) {
      current = probe;
    }
  }
  if (current !== null) {
    const question = current.question;
    handle = rememberQuestionHandle(app, stateKey, question);
    if (cardMode && isChoiceQuestion(question)) {
      toolCall = app.cardsMode === 'learn'
        ? buildLearnQuestionCard(question, current.position)
        : buildQuestionCard(app, stateKey, stateFile, question);
      lines.push('下面是当前题，按它重新作答就行。');
    } else {
      lines.push(formatQuestion(question, '📝 当前题', current.position));
    }
  } else {
    lines.push(currentQid !== ''
      ? '当前题暂时取不到；按屏幕上的当前题重新作答，或回「继续做题」。'
      : '回「继续做题」取当前题再答。');
  }
  return { kind: 'stale', text: lines.join('\n\n'), toolCall, handle, stale: true };
}

/** #284：做题回合引擎超时/空回复时的恢复文案（**不判分、不换题、不落 history**）。 */
export const QUIZ_FALLBACK_RECOVERY_TEXT = '这一步**没判上**：本地题库引擎这次没答上来，所以这轮没有判分，也没有换题。题目一律以引擎为准 —— 下面这张卡就是引擎当前题，按它再答一次就行。';
/** #284：引擎里根本没有已发出的题时的恢复文案（同样不交给模型）。 */
export const QUIZ_FALLBACK_NO_QUESTION_TEXT = '这一步**没判上**：本地题库引擎这次没答上来，这轮没有判分。引擎现在没有已发出的题 —— 回「开始做题」重新来一题。';
/** #284：代码题判卷超时/出错时的恢复文案（不伪造「没过」，也不交给模型）。 */
export const CODE_FALLBACK_RECOVERY_TEXT = '这次代码**没判上**：判卷/引擎这次没答上来，这轮**没有记任何结果**。把完整声明再贴一次重试；想放弃就回「跳过这道代码题」。';
/** #284：连恢复回复都组不出来时的兜底文案 —— 仍然绝不把做题回合交给模型。 */
export const QUIZ_FALLBACK_SAFE_TEXT = '这一步**没判上**（本地题库引擎这次没答上来），这轮没有判分。题目一律以引擎为准：回「继续」我把引擎当前题再发一遍。';

/**
 * #284：快路径引擎超时/空回复时的恢复回复（**首选修法**）。
 *
 * 只读，不跑引擎、不推进 `issued`、不写 history：从本地 state 读出引擎当前
 * `issued_qid`，用进程内「最近发出的题」缓存重建**同一道**引擎题（缓存没有时
 * 查静态题库）；代码回合则重发当前代码练习卡。这样玩家看到的题号/题面/答案键
 * 始终来自引擎，慢模型没有机会自己编题。
 *
 * @param app - quiz service app (`startQuizService().app`).
 * @param messages - 与快路径发给 quiz service 的 messages 完全一致（指纹/stateFile 由此复算）。
 * @param options - `{ type }`：decideFast 的 `fast.type`。
 * @returns `{ kind, text, toolCall, qid, card }`（`card` 为 true 表示重发了一张卡）。
 */
export function buildEngineFallbackReply(app, messages, options = {}) {
  const fingerprint = fingerprintOf(Array.isArray(messages) ? messages : []);
  const stateKey = stateKeyOf(app, fingerprint);
  const stateFile = stateFileOf(app, fingerprint);
  const type = String(options && options.type !== undefined && options.type !== null ? options.type : '');
  const state = readStateJson(stateFile) || {};
  const issued = typeof state.issued_qid === 'string' ? state.issued_qid : '';

  if (type === 'proof-switch') {
    /* 转证明回合超时/出错：不换题、不改状态、也绝不交给模型。 */
    return {
      kind: 'fallback-recover',
      text: '转证明没连上本地引擎：这轮没有换题、也没有改状态，仍可继续当前题目。再点一次【转证明】重试。',
      toolCall: null,
      qid: issued !== '' ? issued : (typeof state.issued_proof === 'string' ? state.issued_proof : ''),
      card: false,
    };
  }
  if (PROOF_ACTION_TYPES.includes(type)) {
    /* 证明题回合超时/出错：不判分、不改状态、也绝不交给模型；给一句可重试的说明。 */
    return {
      kind: 'fallback-recover',
      text: '这一步**没判上**：本地引擎/判卷这次没答上来，这轮没有判分、也没有改状态。'
        + '点【提交】重试，或点【提示】。',
      toolCall: null,
      qid: typeof state.issued_proof === 'string' ? state.issued_proof : '',
      card: false,
    };
  }
  if (type === 'code' || type === 'code-next' || type === 'code-skip') {
    const exercise = app.issuedCode instanceof Map ? app.issuedCode.get(stateKey) : null;
    if (exercise !== null && exercise !== undefined && typeof exercise.id === 'string' && exercise.id !== '') {
      const card = app.cardsMode === 'learn';
      return {
        kind: 'fallback-recover',
        text: CODE_FALLBACK_RECOVERY_TEXT,
        toolCall: card ? buildLearnCardToolCall('code', codeCardPayload(exercise)) : null,
        qid: exercise.id,
        card,
      };
    }
    return {
      kind: 'fallback-recover',
      text: CODE_FALLBACK_RECOVERY_TEXT,
      toolCall: null,
      qid: typeof state.issued_code === 'string' ? state.issued_code : '',
      card: false,
    };
  }

  let question = null;
  let position = null;
  let pathInfo = null;
  if (issued !== '') {
    const recent = app.recentQuestions instanceof Map ? app.recentQuestions.get(stateKey) || [] : [];
    for (let index = recent.length - 1; index >= 0; index -= 1) {
      const entry = recent[index];
      if (entry !== null && entry !== undefined && entry.qid === issued) {
        question = entry.question || null;
        position = entry.position || null;
        pathInfo = entry.path || null;
        break;
      }
    }
    if (question === null) {
      const bank = questionBankOf(app);
      question = bank !== null && bank !== undefined && bank.byId instanceof Map
        ? bank.byId.get(issued) || null
        : null;
    }
  }
  if (question === null) {
    return {
      kind: 'fallback-recover',
      text: issued === ''
        ? QUIZ_FALLBACK_NO_QUESTION_TEXT
        : QUIZ_FALLBACK_RECOVERY_TEXT + '\n\n（引擎当前题号：`' + issued + '`）',
      toolCall: null,
      qid: issued,
      card: false,
    };
  }
  const handle = rememberQuestionHandle(app, stateKey, question);
  if (app.cardsMode === 'learn' && (isCardQuestion(question) || !isChoiceQuestion(question))) {
    return {
      kind: 'fallback-recover',
      text: QUIZ_FALLBACK_RECOVERY_TEXT,
      toolCall: buildLearnQuestionCard(question, position, pathInfo),
      qid: issued,
      card: true,
      handle,
    };
  }
  return {
    kind: 'fallback-recover',
    text: QUIZ_FALLBACK_RECOVERY_TEXT + '\n\n' + formatQuestion(question, '📝 当前题', position),
    toolCall: null,
    qid: issued,
    card: false,
    handle,
  };
}

/**
 * #270：stale 是否属于「旧状态分叉」可自愈的一类。
 * 判据 = 引擎对 `next --advance=false` 给出**非 resume、非空**的 reason ⇒ 它已经把
 * 发出的题换成了别的步骤（旧本地状态里 issued 的题已答过就是这种形状）。
 * 句柄对不上但引擎仍 resume（用户点了旧卡）不算 —— 那条保持原来的 stale 重发。
 */
function staleLooksResettable(resolved) {
  return Boolean(resolved)
    && resolved.reason === 'stale'
    && resolved.engineErrored !== true
    && typeof resolved.engineReason === 'string'
    && resolved.engineReason !== ''
    && resolved.engineReason !== 'resume';
}

/**
 * #270 自愈：清掉本地对旧 issued 的句柄/待答卡，推进一次并持久化新 issued，
 * 发一次「状态已重置，这是新题」+ 新题。**两次重置之间必须有一次成功判分**；窗口内
 * 没等到判分又 stale ⇒ 返回响亮失败（`stale-unrecoverable`），禁止连续两轮以上同一句
 * （哪怕引擎每轮换了不同 issued —— 只按 stateKey 计连续，不按 qid 放行）。
 */
async function buildResetQuestionReply(app, stateKey, stateFile, resolved, cardMode, fingerprint = '') {
  const issued = String(resolved.issued || '');
  const resets = (app.staleResets ||= new Map());
  const now = Date.now();
  const last = resets.get(stateKey);
  const streak = last && now - last.at <= STALE_RESET_WINDOW_MS ? last.count + 1 : 1;
  resets.set(stateKey, { issued, at: now, count: streak });
  if (streak > 1) {
    app.log(`stale-unrecoverable fp-less key=${stateKey} qid=${issued} streak=${streak}`);
    return { kind: 'stale-unrecoverable', text: STALE_RESET_FAIL_TEXT, toolCall: null, stale: true, unrecoverable: true };
  }
  app.questionHandles.delete(stateKey);
  if (app.issuedKinds) app.issuedKinds.delete(stateKey);
  try {
    if (cardMode) {
      const next = await cardNextQuestion(app, stateFile, stateKey, { advance: true });
      const reply = cardReplyFromNext(app, stateKey, stateFile, next, STALE_RESET_TEXT, 'reset', '📝 题目');
      return reply;
    }
    const blocks = await nextBlocks(app, stateFile, fingerprint, { advance: true, heading: '' });
    return { kind: 'reset', text: [STALE_RESET_TEXT, ...blocks].join('\n\n') };
  } catch (error) {
    app.log(`stale-reset-error key=${stateKey} qid=${issued} ${String((error && error.message) || error)}`);
    return {
      kind: 'stale-unrecoverable',
      text: STALE_RESET_FAIL_TEXT + '（' + String((error && error.message) || error) + '）',
      toolCall: null,
      stale: true,
      unrecoverable: true,
    };
  }
}

/** stale 的两条出路：可自愈 ⇒ 重置一次 + 新题；其余保持原来的「按屏幕重答」。 */
async function staleOrResetReply(app, stateKey, stateFile, resolved, cardMode, fingerprint = '') {
  if (staleLooksResettable(resolved)) {
    return buildResetQuestionReply(app, stateKey, stateFile, resolved, cardMode, fingerprint);
  }
  return buildStaleQuestionReply(app, stateKey, stateFile, resolved, cardMode);
}

/**
 * I4：「模型不得产出题目」的保守判定。
 * 只有「至少两个 A./B./C./D. 选项行」+「有≥8 字的非选项文字（题干）」才判为题目。
 * 宁可少拦：普通解释里出现 A. / B. 两行列表也不会拦（prose 不够长/行首不像选项则不触发）。
 */
export function looksLikeModelQuestion(text) {
  const raw = typeof text === 'string' ? text : '';
  if (raw.trim() === '') return false;
  const optionLetters = new Set();
  const prose = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^\*\*/, '').replace(/\*\*$/, '').trim();
    const match = trimmed.match(/^([A-D])\s*[.、．)）:：]\s*(\S.*)$/);
    if (match) optionLetters.add(match[1]);
    else if (trimmed !== '') prose.push(trimmed);
  }
  if (optionLetters.size < 2) return false;
  return prose.join(' ').trim().length >= 8;
}

/** 从上游非流式 JSON / SSE 原文里抽 assistant 文本（guard 判定 + 日志用）。 */
function upstreamTextOfJson(raw) {
  try {
    const parsed = JSON.parse(raw);
    return contentToText(parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message && parsed.choices[0].message.content);
  } catch {
    return '';
  }
}

function upstreamTextOfSse(raw) {
  let text = '';
  for (const line of String(raw || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (payload === '' || payload === '[DONE]') continue;
    let chunk = null;
    try {
      chunk = JSON.parse(payload);
    } catch {
      continue;
    }
    const choice = chunk && chunk.choices && chunk.choices[0];
    if (choice && choice.delta && typeof choice.delta.content === 'string') text += choice.delta.content;
    if (choice && choice.message && typeof choice.message.content === 'string') text += choice.message.content;
  }
  return text;
}

/** I4：把上游「自作题」丢掉的回复：改为 engine 当前题（text / 卡片两种形态）。 */
function buildGuardedQuestionReply(app, guard) {
  const handle = rememberQuestionHandle(app, guard.stateKey, guard.question);
  let toolCall = null;
  let text = '这道题以屏幕上的引擎题为准。';
  if (guard.cardMode && isChoiceQuestion(guard.question)) {
    toolCall =
      app.cardsMode === 'learn'
        ? buildLearnQuestionCard(guard.question, guard.position)
        : buildQuestionCard(app, guard.stateKey, guard.stateFile, guard.question);
  } else {
    text = '（刚才那段不是引擎题目，已拦下，以这道题为准）\n\n' + formatQuestion(guard.question, '', guard.position);
  }
  return { kind: 'guard', text, toolCall, handle };
}

// ───────────────────────── 卡片模式工具 ─────────────────────────
/** 请求 tools 里是否声明了 ask_user_question（DSH 会带上全部工具）。 */
export function hasAskUserQuestionTool(tools) {
  if (!Array.isArray(tools)) return false;
  return tools.some((tool) => {
    if (!tool || typeof tool !== 'object') return false;
    const name = tool.function && typeof tool.function === 'object' ? tool.function.name : tool.name;
    return name === ASK_TOOL_NAME;
  });
}

/** 请求 tools 里是否声明了 learn_card（DSH 装了 @local/dsh-learn-card 时会有）。 */
export function hasLearnCardTool(tools) {
  if (!Array.isArray(tools)) return false;
  return tools.some((tool) => {
    if (!tool || typeof tool !== 'object') return false;
    const name = tool.function && typeof tool.function === 'object' ? tool.function.name : tool.name;
    return name === LEARN_CARD_TOOL_NAME;
  });
}

/** tool_choice 明确禁止/指定了别的工具时，不主动发卡片。 */
function cardCallsAllowed(body, toolName) {
  const choice = body && body.tool_choice;
  if (choice === 'none') return false;
  if (choice && typeof choice === 'object') {
    const name = choice.function && choice.function.name;
    if (typeof name === 'string' && name !== '' && name !== toolName) return false;
  }
  return true;
}

/**
 * 卡片模式开关：QUIZ_PROXY_CARDS=learn → learn_card 真卡片；=1/ask → 旧的
 * ask_user_question 点选卡片（legacy）；其它/默认 → off（纯文本快路径）。
 * options.cardsMode 可在测试里显式指定；options.cards === false 强制 off。
 */
/**
 * 顺序学习路径（#256）：默认 sequential；显式 `orderMode: 'adaptive'`
 * 或环境变量 `QUIZ_PROXY_ORDER_MODE=adaptive` 可回滚到探针算法。
 */
export function resolveOrderMode(options = {}) {
  const explicit = typeof options.orderMode === 'string' ? options.orderMode.trim().toLowerCase() : '';
  const raw = explicit !== '' ? explicit : String(process.env.QUIZ_PROXY_ORDER_MODE || '').trim().toLowerCase();
  if (raw === 'adaptive' || raw === 'probe' || raw === 'off') return 'adaptive';
  return 'sequential';
}

export function resolveCardsMode(options = {}) {
  if (options && options.cards === false) return 'off';
  const explicit = typeof (options && options.cardsMode) === 'string' ? options.cardsMode.trim().toLowerCase() : '';
  const raw = explicit !== '' ? explicit : String(process.env.QUIZ_PROXY_CARDS || '').trim().toLowerCase();
  if (raw === 'learn' || raw === 'learn_card' || raw === 'learn-card') return 'learn';
  if (raw === '1' || raw === 'ask' || raw === 'ask_user_question' || raw === 'on' || raw === 'true') return 'ask';
  return 'off';
}

/**
 * 最后一条消息是不是 learn_card 的工具执行回显。
 * **按 tool_call_id 匹配前面 assistant 的 tool_calls**（不解析 content）：
 * Host 的 tool result 文本只是 render() 的一行说明，不是卡片 JSON。
 */
/** 跳过尾部的 runtime-context 用户消息（DSH 会在工具结果后面再插 <system-reminder>）。 */
export function lastNonRuntimeMessage(messages) {
  if (!Array.isArray(messages)) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'user' && isRuntimeContextText(contentToText(message.content))) continue;
    return message;
  }
  return null;
}

/** 尾部（跳过 runtime-context）是否是一条 tool 结果。 */
export function endsWithToolResult(messages) {
  const message = lastNonRuntimeMessage(messages);
  return Boolean(message && message.role === 'tool');
}

export function isLearnCardToolResult(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return false;
  const last = lastNonRuntimeMessage(messages);
  if (!last || last.role !== 'tool') return false;
  const id = last.tool_call_id || last.toolCallId;
  if (typeof id !== 'string' || id === '') return false;
  return messages.some(
    (message) =>
      message &&
      message.role === 'assistant' &&
      Array.isArray(message.tool_calls) &&
      message.tool_calls.some((call) => {
        if (!call || call.id !== id) return false;
        const name =
          call.function && typeof call.function === 'object' ? call.function.name : call.name;
        return name === LEARN_CARD_TOOL_NAME;
      }),
  );
}

export function isQuizModel(model) {
  return !model || model === QUIZ_MODEL;
}

/** 最后一条消息若是「我们发的卡片」的回答，返回解析后的答案；否则 null。 */
export function lastQuizCardAnswer(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const message = messages[messages.length - 1];
  if (!message || message.role !== 'tool') return null;
  let parsed = null;
  try {
    parsed = JSON.parse(contentToText(message.content));
  } catch {
    return null;
  }
  const answers = parsed && Array.isArray(parsed.answers) ? parsed.answers : [];
  const answer = answers.find(
    (item) => item && typeof item.id === 'string' && item.id.startsWith(CARD_ID_PREFIX),
  );
  if (!answer) return null;
  return {
    toolCallId:
      typeof message.tool_call_id === 'string' && message.tool_call_id !== ''
        ? message.tool_call_id
        : answer.id,
    cardId: answer.id,
    selected: Array.isArray(answer.selected)
      ? answer.selected.filter((label) => typeof label === 'string' && label !== '')
      : [],
    custom: typeof answer.custom === 'string' ? answer.custom : '',
  };
}

function readStateJson(stateFile) {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return null;
  }
}

function trimOldest(map, limit) {
  if (!(map instanceof Map) || map.size <= limit) return;
  let drop = map.size - limit;
  for (const key of map.keys()) {
    if (drop <= 0) break;
    map.delete(key);
    drop -= 1;
  }
}

function makeCardHeader(question) {
  const text = [question && question.chapter, question && question.unit].filter(Boolean).join(' · ');
  return text.length > CARD_HEADER_MAX_CHARS ? text.slice(0, CARD_HEADER_MAX_CHARS) : text;
}

/** 卡片序号：state.flow.served（引擎每发一步 +1）派生的单调序号，保证同流内不重复。 */
function nextCardSeq(app, stateKey, stateFile) {
  const state = readStateJson(stateFile) || {};
  const served = Number(state.flow && state.flow.served) || 0;
  let used = app.cardSeqs.get(stateKey);
  if (!used) {
    used = new Set();
    app.cardSeqs.set(stateKey, used);
  }
  let seq = Math.max(1, served);
  while (used.has(seq)) seq += 1;
  used.add(seq);
  if (used.size > 500) {
    const keep = [...used].sort((a, b) => a - b).slice(-200);
    used.clear();
    for (const value of keep) used.add(value);
  }
  return seq;
}

/** 把一道选择题做成 ask_user_question 的 tool_call（DSH 原生卡片）。 */
export function buildQuestionCard(app, stateKey, stateFile, question) {
  const seq = nextCardSeq(app, stateKey, stateFile);
  const cardId = CARD_ID_PREFIX + seq;
  const options = (Array.isArray(question.options) ? question.options : []).filter(
    (item) => typeof item === 'string',
  );
  const args = {
    questions: [
      {
        header: makeCardHeader(question),
        id: cardId,
        question: String(question.prompt || ''),
        options: options.slice(0, 4).map((label) => ({ label })),
      },
    ],
  };
  const toolCall = {
    id: 'call_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20),
    type: 'function',
    function: { name: ASK_TOOL_NAME, arguments: JSON.stringify(args) },
  };
  app.pendingCards.set(toolCall.id, {
    stateKey,
    cardId,
    qid: String(question.id || ''),
    options: options.slice(0, 4),
  });
  trimOldest(app.pendingCards, CARD_PENDING_LIMIT);
  return toolCall;
}

/**
 * learn_card 的通用调用：{ id, type, function: { name: 'learn_card',
 * arguments: JSON.stringify({ kind, payload }) } }（payload 原样透传给客户端渲染）。
 */
export function buildLearnCardToolCall(kind, payload) {
  return {
    id: 'call_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20),
    type: 'function',
    function: {
      name: LEARN_CARD_TOOL_NAME,
      arguments: JSON.stringify({ kind, payload: payload && typeof payload === 'object' ? payload : {} }),
    },
  };
}

/**
 * 选择题 → 客户端 question 卡片的 payload（issue #316：抽出来供快路径工具复用）。
 *
 * payload 字段按 card-dev 的 README §Exact proxy change spec：
 * {code, chapter, unit, unitNo, unitTotal, questionNo, questionTotal, stem, plain,
 *  options:[{key,text}]}。`code` = 引擎题号（= state.issued_qid），客户端在卡片首行渲染；
 * 缺了它用户就看不到 `I.9.family-3` 这类编号（issue #161）。
 * `path` 只在顺序模式加入（保持完整对象）；卡片路径行只渲染统一的一层字符串
 * （`formatPathLine`：章 · 单元 · 第 x/y 题）。
 */
export function questionCardPayload(question, position = null, pathInfo = null) {
  const q = question || {};
  const pos = position && typeof position === 'object' ? position : {};
  const options = (Array.isArray(q.options) ? q.options : []).filter(
    (item) => typeof item === 'string',
  );
  const payload = {
    code: String(q.id || ''),
    chapter: q.chapter || pos.chapter || '',
    unit: q.unit || pos.unit || '',
    unitNo: Number(pos.unitIndex) || undefined,
    unitTotal: Number(pos.unitTotal) || undefined,
    questionNo: Number(pos.questionIndex) || undefined,
    questionTotal: Number(pos.questionTotal) || undefined,
    stem: String(q.prompt || ''),
    plain: typeof q.plain === 'string' && q.plain !== '' ? q.plain : undefined,
    options: options.slice(0, 4).map((text, index) => ({ key: 'ABCD'[index], text })),
  };
  const questionKind = String(q.kind || 'choice');
  if (questionKind !== 'choice') payload.questionKind = questionKind;
  if (pathInfo && typeof pathInfo === 'object' && pathInfo.mode === 'sequential') {
    payload.path = {
      mode: 'sequential',
      chapter: pathInfo.chapter,
      unit: pathInfo.unit,
      unitIndex: pathInfo.unitIndex,
      unitTotal: pathInfo.unitTotal,
      level: pathInfo.level,
      levelTotal: pathInfo.levelTotal,
      levelDone: pathInfo.levelDone,
      levelSize: pathInfo.levelSize,
      questionIndex: pathInfo.questionIndex,
      questionTotal: pathInfo.questionTotal,
    };
  }
  for (const key of Object.keys(payload)) {
    if (payload[key] === undefined) delete payload[key];
  }
  return payload;
}

/** 选择题 → learn_card 工具调用（kind='question'）；payload 见 {@link questionCardPayload}。 */
export function buildLearnQuestionCard(question, position = null, pathInfo = null) {
  return buildLearnCardToolCall('question', questionCardPayload(question, position, pathInfo));
}

function normalizeOptionLabel(value) {
  return String(value || '')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 把卡片回来的 selected label / custom 文本解析成 1-based 选项序号；0 = 认不出。 */
export function resolveCardChoice(options, selected, custom) {
  const labels = Array.isArray(options) ? options.map((item) => String(item)) : [];
  for (const candidate of Array.isArray(selected) ? selected : []) {
    if (typeof candidate !== 'string' || candidate === '') continue;
    const exact = labels.indexOf(candidate);
    if (exact >= 0) return exact + 1;
    const normalized = normalizeOptionLabel(candidate);
    if (normalized !== '') {
      const loose = labels.findIndex((label) => normalizeOptionLabel(label) === normalized);
      if (loose >= 0) return loose + 1;
    }
    const byLetter = parseChoiceLetter(candidate);
    if (byLetter >= 1) return byLetter;
  }
  if (typeof custom === 'string' && custom.trim() !== '') {
    const letter = parseChoiceLetter(custom);
    if (letter >= 1) return letter;
  }
  return 0;
}

function isCardQuestion(question) {
  return (
    Boolean(question) &&
    (question.kind || 'choice') === 'choice' &&
    Array.isArray(question.options) &&
    question.options.length >= 2
  );
}

function rememberCardReply(app, toolCallId, reply) {
  app.cardReplies.set(toolCallId, reply);
  trimOldest(app.cardReplies, CARD_REPLY_CACHE_LIMIT);
}

function epochSeconds() {
  return Math.floor(Date.now() / 1000);
}

function completionId() {
  return 'chatcmpl-' + crypto.randomUUID().replace(/-/g, '').slice(0, 24);
}

function estimateTokens(chars) {
  if (!chars) return 0;
  return Math.max(1, Math.ceil(chars / 3));
}

function errorPayload(status, message, type = 'invalid_request_error', code) {
  return {
    error: {
      message: String(message),
      type,
      code: code || `${type}_${status}`,
      status,
    },
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        failed = true;
        reject(Object.assign(new Error('request body too large'), { code: 'too_large' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

// ───────────────────────── 本地引擎（快路径） ─────────────────────────
const engineEnv = (() => {
  const env = { ...process.env };
  delete env[API_KEY_NAME]; // 引擎不需要 key，不给它
  env.PYTHONDONTWRITEBYTECODE = '1';
  env.PYTHONIOENCODING = 'utf-8';
  return env;
})();

/**
 * backend 模式的 token：优先用已读到的值，否则读 `backendTokenFile`（`learn/server.py`
 * 生成的 `$SOKO_LEARN_HOME/token`，0600）。读不到就返回 '' —— 调用方**响亮报错**，
 * 绝不静默退回本地状态（那会写出第二份游标，正是 #270 的现场）。
 */
function backendToken(backend) {
  if (backend && typeof backend.token === 'string' && backend.token !== '') return backend.token;
  if (backend && typeof backend.tokenFile === 'string' && backend.tokenFile !== '') {
    try {
      backend.token = fs.readFileSync(backend.tokenFile, 'utf8').trim();
    } catch {
      backend.token = '';
    }
  }
  return backend && typeof backend.token === 'string' ? backend.token : '';
}

/**
 * backend 模式：把同一组 engine 参数转给 `learn/server.py` 的 `POST /engine`
 * （一个后端 · N 前端，见 `docs/notes/learn-backend-split.md`）。
 * 返回体与本地 `engine.py --json` 同形，所以卡片/流程代码不用改。
 */
export async function runEngineBackend(app, args) {
  const backend = app && app.backend;
  if (!backend || typeof backend.url !== 'string' || backend.url === '') {
    throw new Error('learn backend 未配置');
  }
  const token = backendToken(backend);
  if (token === '') {
    throw new Error('learn backend token 缺失：' + String(backend.tokenFile || ''));
  }
  const controller = new AbortController();
  const timer = app.engineTimeoutMs > 0 ? setTimeout(() => controller.abort(), app.engineTimeoutMs) : null;
  try {
    const response = await fetch(backend.url.replace(/\/$/, '') + '/engine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ args }),
      signal: controller.signal,
    });
    let parsed = null;
    try { parsed = await response.json(); } catch { parsed = null; }
    if (!response.ok || parsed === null || parsed.ok !== true) {
      throw new Error('learn backend /engine 失败：'
        + String((parsed && (parsed.error || parsed.error?.message)) || response.status));
    }
    return parsed;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function runEngine(app, args) {
  /* backend 模式：所有 engine 命令走同一个入口，插件侧不 spawn 引擎、不写本地游标。 */
  if (app && app.backend) return runEngineBackend(app, args);
  let stdout;
  try {
    ({ stdout } = await execFileAsync('python3', [app.enginePath, ...args], {
      cwd: app.repoRoot,
      timeout: app.engineTimeoutMs > 0 ? app.engineTimeoutMs : 0,
      maxBuffer: 32 * 1024 * 1024,
      encoding: 'utf8',
      env: engineEnv,
    }));
  } catch (error) {
    /* engine.py 的业务失败（rc=1）把 `{ok:false,error}` 打到 stdout；execFile 对非 0
     * 退出抛 `Command failed: python3 <abs path>…`（含内部路径，不能给用户看）。
     * #364：先读 stdout JSON，翻译回原来的 `engine.py 返回失败：<error>` 契约；
     * 非 JSON 的崩溃仍原样抛出（调用方负责兜底/脱敏）。 */
    const raw = String((error && error.stdout) || '');
    let parsedFail = null;
    try { parsedFail = JSON.parse(raw.trim()); } catch { parsedFail = null; }
    if (parsedFail && parsedFail.ok === false) {
      throw new Error('engine.py 返回失败：' + String(parsedFail.error || 'unknown error'));
    }
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(String(stdout).trim());
  } catch {
    throw new Error('engine.py 输出不是 JSON：' + String(stdout).slice(0, 200));
  }
  if (!parsed || parsed.ok !== true) {
    throw new Error('engine.py 返回失败：' + String((parsed && parsed.error) || 'unknown error'));
  }
  return parsed;
}

/**
 * Run one engine command for the Host half (`sokonanoda_fast_think` next/answer).
 * Uses the same backend/legacy channel as the quiz service (#316).
 */
export async function runEngineCommand(app, args) {
  return runEngine(app, args);
}

/** @see engineNext */
export async function engineNext(app, stateFile, advance, noLesson = false, noProof = false) {
  const args = ['next', '--state', stateFile];
  if (advance) args.push('--advance');
  /* 「下一题」= 我就要题目：跳过教学环节卡与 primer 卡，否则连出两张课/卡很烦。 */
  if (noLesson) args.push('--no-lesson');
  /* #355：只恢复待答选择题（不恢复进行中的证明 / 不穿插证明），issued_proof 原样保留。 */
  if (noProof) args.push('--no-proof');
  /* 顺序模式（#256）由引擎切换并持久化；每轮都传，保证状态与配置一致。 */
  if (app.orderMode === 'adaptive' || app.orderMode === 'sequential') {
    args.push('--order-mode', app.orderMode);
  }
  return runEngine(app, args);
}

// ───────────────────── 内容版本（issue #151 跟进） ─────────────────────
/**
 * 内容版本号的意义：backend 的 worker 是常驻进程（缓存 engine 代码 + 题库），
 * 预检/插件每次新起进程读磁盘。两边一旦漂移，预检算出的题与实际发出的题就对不上
 * （2026-12-09 实测：预检猜 I.11.distrib-3，实际发 I.1.singleton-1）。
 *
 * `learn/snapshot.py` 给两边同一个确定性 id（code + data 内容哈希）。这里只做
 * 「backend /health 的 loaded snapshot ⇄ 预检输出的 disk snapshot」比对：不一致就
 * 给一行可执行警告（重启 backend）；数据漂移由 worker 自愈（worker.py 的
 * ensure_fresh）。不改变判卷，也不阻塞出题。
 */
let backendHealthCache = null;

/** Backend `/health`（免 token），60s 缓存；不可用时返回 null。 */
export async function backendHealthOf(app, { fresh = false } = {}) {
  const backend = app && app.backend;
  if (!backend || typeof backend.url !== 'string' || backend.url === '') return null;
  const now = Date.now();
  if (!fresh && backendHealthCache !== null && now - backendHealthCache.at < 60_000) {
    return backendHealthCache.value;
  }
  let value = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch(backend.url.replace(/\/$/, '') + '/health', { signal: controller.signal });
      if (response.ok) {
        const payload = await response.json().catch(() => null);
        if (payload !== null && typeof payload === 'object') value = payload;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    value = null;
  }
  backendHealthCache = { at: now, value };
  return value;
}

/**
 * Compare the backend's loaded snapshot with the preflight's disk snapshot.
 * @returns '' when consistent/unknown, otherwise one actionable line.
 */
export function contentVersionMismatch(backendHealth, preflightSnapshot) {
  const loaded = backendHealth !== null && typeof backendHealth === 'object'
    ? backendHealth.snapshot : null;
  if (loaded === null || typeof loaded !== 'object') return '';
  if (preflightSnapshot === null || typeof preflightSnapshot !== 'object') return '';
  const loadedId = String(loaded.id ?? '');
  const diskId = String(preflightSnapshot.id ?? '');
  if (loadedId === '' || diskId === '' || loadedId === diskId) return '';
  const loadedCounts = loaded.data !== null && typeof loaded.data === 'object' ? loaded.data.counts : null;
  const diskCounts = preflightSnapshot.data !== null && typeof preflightSnapshot.data === 'object'
    ? preflightSnapshot.data.counts : null;
  const count = (counts) => (counts !== null && Number.isFinite(Number(counts.questions))
    ? String(counts.questions) + ' 题' : '题数未知');
  return '内容版本不一致：backend ' + loadedId + '（' + count(loadedCounts) + '）≠ 磁盘 '
    + diskId + '（' + count(diskCounts) + '）；重启 learn backend 让 worker 重载代码/题库';
}

let contentMismatchShown = '';

// ───────────────────────── 会话预检（issue #151） ─────────────────────────
/**
 * 出题前对「即将发出的这道题」跑 `scripts/lesson-preflight.py`（#151）：
 * 文本规则（X11 自造术语 = blocker）+ 卡片覆盖（#146）+ 无卡兜底。
 *
 * 契约：
 *  - 返回 `{ ok, blocked, warnings, degraded }`；`blocked` 非空 ⇒ **不要发这道题**；
 *  - `ok:false` + `degraded` ⇒ 预检本身不可用（脚本缺失 / exit 3 / 超时 / 输出坏）——
 *    **绝不因此中断正常出题**，调用方回落原行为并给一行警告；
 *  - 结果按 qid 做短 TTL 缓存（题库内容在会话内很少变，别每题都起 python）。
 * 测试可用 `options.preflightRunner({stateFile,qid})` 注入；`options.preflight=false` 关闭。
 */
export async function runLessonPreflight(app, stateFile, qid, { fresh = false } = {}) {
  const id = String(qid || '');
  if (!app || app.preflightEnabled === false || id === '') {
    return { ok: false, disabled: true, blocked: [], warnings: [], degraded: '' };
  }
  if (!fresh && app.preflightCache instanceof Map) {
    const cached = app.preflightCache.get(id);
    if (cached && Date.now() - cached.at < PREFLIGHT_CACHE_TTL_MS) return cached.verdict;
  }
  let verdict;
  if (typeof app.preflightRunner === 'function') {
    try {
      verdict = normalizePreflightResult(await app.preflightRunner({ stateFile, qid: id }), id);
    } catch (error) {
      verdict = {
        ok: false,
        blocked: [],
        warnings: [],
        degraded: 'preflightRunner 抛错：' + String((error && error.message) || error),
      };
    }
  } else {
    verdict = await spawnLessonPreflight(app, stateFile, id);
  }
  if (app.preflightCache instanceof Map) app.preflightCache.set(id, { at: Date.now(), verdict });
  return verdict;
}

/** 把（外部注入或脚本解析出的）预检结果归一化成固定的 wire 形状。 */
export function normalizePreflightResult(result, qid = '') {
  const finding = (item) => {
    if (!item || typeof item !== 'object') return null;
    return {
      code: String(item.code || ''),
      field: String(item.field || ''),
      name: String(item.name || ''),
      note: String(item.note || ''),
    };
  };
  if (!result || result.ok !== true) {
    return {
      ok: false,
      blocked: [],
      warnings: [],
      degraded: String((result && (result.degraded || result.error)) || 'preflight 返回失败'),
    };
  }
  const list = (value) => (Array.isArray(value) ? value.map(finding).filter(Boolean) : []);
  return {
    ok: true,
    blocked: list(result.blocked),
    warnings: list(result.warnings),
    degraded: String(result.degraded || ''),
    qid: String(result.qid || qid || ''),
  };
}

/** 起 python3 跑 `scripts/lesson-preflight.py --json --qid Q --limit 1 --state S` 并解析。 */
async function spawnLessonPreflight(app, stateFile, qid) {
  const script = app.preflightScript;
  if (!script || !fs.existsSync(script)) {
    return {
      ok: false,
      blocked: [],
      warnings: [],
      degraded: '找不到预检脚本 ' + String(script || PREFLIGHT_REL),
    };
  }
  let stdout = '';
  try {
    const result = await execFileAsync(
      'python3',
      /* issue #151 跟进：已知 qid 就直接校验这道题——**不要**靠「猜下一题」。
       * 猜要求预检进程与跑着的 backend 用同一份 engine 代码 / 题库快照 / 游标；
       * backend 的 worker 是常驻进程（worker.py 缓存 data 与已 import 的模块），
       * 而预检每次都起新 python 读磁盘 ⇒ 两边会漂（实测 2026-12-09：预检猜
       * I.11.distrib-3，实际发 I.1.singleton-1）。--qid 只查这一道题的内容规则
       * （文本规则 + 卡片覆盖 + 无卡兜底），与顺序/游标/state 无关。 */
      [script, '--json', '--limit', '1', '--qid', qid, '--state', stateFile],
      {
        cwd: app.repoRoot,
        timeout: app.preflightTimeoutMs > 0 ? app.preflightTimeoutMs : 0,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
        env: engineEnv,
      },
    );
    stdout = String(result.stdout || '');
  } catch (error) {
    const exitCode = error && typeof error.code === 'number' ? error.code : null;
    /* exit 1 = 有 blocker，但 stdout 仍是合法 JSON（这是预检的正常判红，不是基础设施失败）。 */
    if (exitCode === 1 && error && error.stdout) {
      stdout = String(error.stdout);
    } else {
      const stderr = String((error && (error.stderr || error.message)) || '').trim().slice(0, 200);
      return {
        ok: false,
        blocked: [],
        warnings: [],
        degraded:
          exitCode === 3
            ? 'preflight exit 3（前提缺失）：' + stderr
            : 'preflight 失败（' + (exitCode === null ? 'spawn/timeout' : 'exit ' + exitCode) + '）：' + stderr,
      };
    }
  }
  let payload = null;
  try {
    payload = JSON.parse(stdout.trim());
  } catch {
    return { ok: false, blocked: [], warnings: [], degraded: 'preflight 输出不是 JSON' };
  }
  /* 版本对账：backend 的 loaded snapshot vs 预检的 disk snapshot。
   * 同一个 mismatch 只提示一次/进程；重启 backend 后自动恢复。 */
  const mismatch = contentVersionMismatch(await backendHealthOf(app), payload && payload.snapshot);
  if (mismatch !== '') {
    if (contentMismatchShown === mismatch) {
      return { ok: true, blocked: [], warnings: [], degraded: '' };
    }
    contentMismatchShown = mismatch;
    return { ok: false, blocked: [], warnings: [], degraded: mismatch };
  }
  contentMismatchShown = '';
  const questions = Array.isArray(payload && payload.questions) ? payload.questions : [];
  const entry = questions.find((item) => item && String(item.qid) === qid);
  if (!entry) {
    return {
      ok: false,
      blocked: [],
      warnings: [],
      degraded: 'preflight 输出里没有当前题 ' + qid,
    };
  }
  const findings = Array.isArray(entry.findings) ? entry.findings : [];
  const result = normalizePreflightResult(
    {
      ok: true,
      blocked: findings.filter((item) => item && item.level === 'blocker'),
      warnings: findings.filter((item) => item && item.level === 'warning'),
    },
    qid,
  );
  return result;
}

/** 一行理由（写内部日志：`preflight-blocked <qid>: <reason>`）。 */
export function preflightBlockedReason(verdict) {
  const items = (verdict && verdict.blocked) || [];
  if (items.length === 0) return 'blocker';
  return items
    .map((item) => {
      const where = item.field || item.name || '';
      return [item.code, where ? '[' + where + ']' : '', item.note].filter(Boolean).join(' ');
    })
    .join('；');
}

/** 预检不可用时的**一行**用户可见警告（正常流程继续，不静默跳过）。 */
export function preflightWarningLine(verdict) {
  const reason = String((verdict && verdict.degraded) || 'unknown');
  const short = reason.length > 120 ? reason.slice(0, 120) + '…' : reason;
  return '⚠️ 内容预检暂不可用（' + short + '），按原流程继续出题。';
}

/** 所有待发题都被预检拦下时给学习者的可读提示（不是报错栈）。 */
export function preflightMaintenanceLine() {
  return (
    '⚠️ 内容预检发现接下来连续 ' +
    PREFLIGHT_MAX_SKIPS +
    ' 道题都没过内容门禁，先暂停出题。\n请让老师修好题目内容（blocker）后再回「开始做题」；' +
    '这不是你的问题。'
  );
}

/** 出题循环里统一处理预检：返回 'serve' | 'skip' | 'degraded'。 */
async function preflightVerdictFor(app, stateFile, question, blocks) {
  const verdict = await runLessonPreflight(app, stateFile, (question && question.id) || '');
  if (verdict.blocked && verdict.blocked.length > 0) {
    app.log('preflight-blocked ' + String((question && question.id) || '?') + ': ' + preflightBlockedReason(verdict));
    return { action: 'skip', verdict };
  }
  if (verdict.ok === false && verdict.degraded) {
    app.log('preflight-degraded ' + String((question && question.id) || '?') + ': ' + verdict.degraded);
    blocks.push(preflightWarningLine(verdict));
    return { action: 'degraded', verdict };
  }
  return { action: 'serve', verdict };
}

function pickEncouragement() {
  return ENCOURAGEMENTS[Math.floor(Math.random() * ENCOURAGEMENTS.length)];
}

function questionMeta(question) {
  const parts = [question && question.chapter, question && question.unit].filter(Boolean);
  return parts.length ? '（' + parts.join(' · ') + '）' : '';
}

/** 「之前 / 现在 / 之后」一行：让每道题在课程里有明确位置。 */
/**
 * 把题库里的出处串（`lib/Order.sokonanoda:57/61`、`units/I.1/unit60-x.sokonanoda:80`）
 * 变成 DSH 可点的文件链接：`[courses/set-theory/...#L57](courses/set-theory/...#L57)`。
 * 路径相对会话工作目录（仓库根），DSH 的聊天会把这种链接渲染成可打开的本地文件。
 */
/**
 * 数学公式自动换行：KaTeX 的 display 模式不会自动折行，长公式在手机上会横向溢出。
 * 做法：按顶层逻辑分隔符（\iff / \to / \qquad …）切段，套进 \begin{aligned}…\\…\end{aligned}，
 * 每行不超过 maxChars 个字符；短公式原样返回。
 */
export function wrapMath(latex, maxChars = 44) {
  const raw = typeof latex === 'string' ? latex.trim() : '';
  if (raw === '') return '';
  if (raw.length <= maxChars) return raw;
  /* 顶层断点：只在花括号深度 0、且后面不是字母处断开（避免切坏 \to / \top、\iff / \iffx）。 */
  const tokens = ['\\iff', '\\Leftrightarrow', '\\implies', '\\to', '\\rightarrow', '\\qquad', '\\quad'];
  const pieces = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    else if (ch === '\\' && depth === 0) {
      let matched = '';
      for (const token of tokens) {
        if (raw.startsWith(token, index) && !/[A-Za-z]/.test(raw[index + token.length] || '')) {
          matched = token;
          break;
        }
      }
      if (matched !== '' && index > start) {
        pieces.push(raw.slice(start, index));
        start = index;
        index += matched.length - 1;
      }
    }
  }
  pieces.push(raw.slice(start));
  /* 贪心打包：每行不超过 maxChars。 */
  const lines = [];
  let buffer = '';
  for (const piece of pieces) {
    const candidate = buffer === '' ? piece : buffer + piece;
    if (candidate.length > maxChars && buffer !== '') {
      lines.push(buffer.trim());
      buffer = piece;
    } else {
      buffer = candidate;
    }
  }
  if (buffer.trim() !== '') lines.push(buffer.trim());
  if (lines.length <= 1) return raw;
  return ['\\begin{aligned}', lines.join(' \\\\\n'), '\\end{aligned}'].join('\n');
}

export function formatSourceLink(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') return '';
  const match = text.match(/^([A-Za-z0-9_.\/-]+\.sokonanoda)(?::([0-9]+(?:\/[0-9]+)*))?/);
  if (!match) return text;
  const relative = 'courses/set-theory/' + match[1].replace(/^\.\//, '');
  const lines = typeof match[2] === 'string' && match[2] !== '' ? match[2].split('/') : [];
  const first = lines.length > 0 ? Number(lines[0]) : NaN;
  const anchor = Number.isFinite(first) && first > 0
    ? (lines.length > 1 ? `#L${lines[0]}-L${lines[lines.length - 1]}` : `#L${lines[0]}`)
    : '';
  const label = match[1] + (lines.length > 0 ? ':' + match[2] : '');
  return `[${label}](${relative}${anchor})`;
}

export function formatPosition(position) {
  const p = position && typeof position === 'object' ? position : null;
  if (!p || typeof p.chapter !== 'string' || p.chapter === '') return '';
  const qIndex = Number(p.questionIndex) || 0;
  const qTotal = Number(p.questionTotal) || 0;
  /* #316 统一成一层：单元名 + 第 x/y 题（不再显示全课程单元序号 245/275）。 */
  const parts = [];
  if (typeof p.unit === 'string' && p.unit !== '') parts.push(p.unit);
  if (qIndex > 0 && qTotal > 0) parts.push(`第 ${qIndex}/${qTotal} 题`);
  const head = parts.length ? '📍 ' + parts.join(' · ') : '📍';
  const before = p.prevUnit ? `上一站：${p.prevUnit}` : '（这是第一站）';
  const after = p.nextUnit ? `下一站：${p.nextUnit}` : '（最后一站）';
  return `${head}｜${before}｜${after}`;
}

/** 「教学环节」渲染：一个单元的微课（目标 / 直觉 / 关键卡 / 范围）。 */
export function formatLesson(lesson) {
  const item = lesson && typeof lesson === 'object' ? lesson : null;
  if (!item) return '📚 本单元简介暂时不可用。';
  const lines = [];
  const unit = typeof item.unit === 'string' ? item.unit : '';
  const chapter = typeof item.chapter === 'string' ? item.chapter : '';
  lines.push(`📚 教学环节 · ${[chapter, unit].filter(Boolean).join(' ')}`);
  if (typeof item.goal === 'string' && item.goal !== '') lines.push('', item.goal);
  const points = Array.isArray(item.knowledgePoints) ? item.knowledgePoints.slice(0, 6) : [];
  if (points.length > 0) {
    lines.push('', '**这一节的知识点**');
    for (const point of points) {
      const title = point && typeof point.title === 'string' ? point.title : '';
      if (title !== '') lines.push('- ' + title);
    }
  }
  if (typeof item.intuition === 'string' && item.intuition !== '') {
    lines.push('', '**一句话直觉**', item.intuition);
  }
  const cards = Array.isArray(item.cards) ? item.cards.slice(0, 2) : [];
  for (const card of cards) {
    const title = card && typeof card.title === 'string' ? card.title : '';
    const oneLiner = card && typeof card.oneLiner === 'string' ? card.oneLiner : '';
    if (title !== '' || oneLiner !== '') lines.push('', `**${title}**`, oneLiner);
  }
  if (Number(item.questionTotal) > 0) {
    lines.push('', `本单元共 ${Number(item.questionTotal)} 道题；上完这几分钟就开始练。`);
  }
  lines.push('', '看完回「懂了」，或者直接回「开始」/「下一题」，我就出第一道题。');
  return lines.join('\n');
}

/**
 * 探针行：只留三件事 —— 知识点（公式用行内代码）、本知识点进度、认知步。
 * 旧版把「L3 · 加压 · 第 2 题 · 第 4/5 题 · 边界」堆在一起，读不懂也没必要。
 */
export function formatProbeLine(probe) {
  if (!probe || typeof probe !== 'object') return '';
  const title = typeof probe.kpTitle === 'string' ? probe.kpTitle : '';
  const continuity = probe.continuity && typeof probe.continuity === 'object' ? probe.continuity : null;
  const index = continuity !== null ? Number(continuity.kpIndex) : NaN;
  const total = continuity !== null ? Number(continuity.kpTotal) : NaN;
  const cognitive = continuity !== null && typeof continuity.cognitiveLabel === 'string' ? continuity.cognitiveLabel : '';
  const parts = [];
  if (title !== '') parts.push(formatKpTitle(title));
  if (Number.isFinite(index) && Number.isFinite(total) && total > 0) {
    parts.push('第 ' + index + '/' + total + ' 题');
  }
  if (cognitive !== '') parts.push(cognitive);
  if (parts.length === 0) return '';
  return '🎯 ' + parts.join(' · ');
}

/** `差集（A\B = A ∧ ¬B）` → ``差集 `A \ B = A ∧ ¬B` ``：公式放进行内代码。 */
export function formatKpTitle(title) {
  const text = typeof title === 'string' ? title.trim() : '';
  if (text === '') return '';
  const matched = text.match(/^(.+?)（(.+)）$/);
  if (matched !== null) {
    const head = matched[1].trim();
    const formula = matched[2].trim();
    if (formula !== '') return head + ' `' + formula + '`';
  }
  return text;
}

export function formatQuestion(question, heading = '📝 题目', position = null, refs = null) {
  /* 极简卡片：题干（完整一句话）+ 可选 Unicode 公式 + 选项 + 一行作答提示。
   * 不显示标题头、位置行、库声明区（用户要求清爽；位置/声明改用「地图」「不懂」按需查）。 */
  const q = question || {};
  const lines = [];
  const plain = typeof q.plain === 'string' && q.plain.trim() !== '' ? q.plain.trim() : '';
  lines.push(`**${plain !== '' ? plain : String(q.prompt || '')}**`);

  const mathOn = String(process.env.QUIZ_PROXY_MATH || '0') === '1';
  if (mathOn && typeof q.math === 'string' && q.math.trim() !== '') {
    lines.push('', '```math', wrapMath(q.math), '```');
  } else if (typeof q.formula === 'string' && q.formula.trim() !== '') {
    lines.push('', '▸ ' + q.formula.trim());
  }

  const options = Array.isArray(q.options) ? q.options.filter((item) => typeof item === 'string') : [];
  const kind = q.kind || 'choice';
  if (kind === 'choice' && options.length) {
    options.slice(0, 4).forEach((option, index) => {
      lines.push('', `**${'ABCD'[index]}.** ${option}`);
    });
    /* 不显示「回复字母作答」提示（用户要求去掉；题型本身已足够明显）。 */
  } else {
    const label =
      kind === 'short' ? '简答' : kind === 'explain' ? '解释' : kind === 'proof' ? '证明' : kind;
    lines.push('', `_这是一道${label}题：直接写出你的回答（会按要点即时判分）_`);
  }
  return lines.join('\n');
}

export function formatCard(card) {
  const value = card || {};
  const lines = [`📇 知识卡：${value.title || value.id || ''}`];
  if (value.oneLiner) lines.push(value.oneLiner);
  const definition = value.definition;
  if (definition && definition.code) {
    lines.push('', '```' + (definition.lang || '') + '\n' + definition.code + '\n```');
  }
  for (const section of (value.sections || []).slice(0, 3)) {
    if (!section || !section.heading) continue;
    lines.push('', `【${section.heading}】`);
    if (section.kind === 'paragraph' && section.text) lines.push(String(section.text));
    else if (section.kind === 'list' && Array.isArray(section.items)) {
      lines.push(...section.items.slice(0, 4).map((item) => '• ' + String(item)));
    } else if (section.kind === 'table' && Array.isArray(section.rows)) {
      if (Array.isArray(section.columns) && section.columns.length) {
        lines.push(' ｜ '.join(section.columns.map(String)));
      }
      lines.push(...section.rows.slice(0, 3).map((row) => (Array.isArray(row) ? row.join(' ｜ ') : String(row))));
    }
  }
  return lines.join('\n');
}

export function formatCodeExercise(exercise) {
  const value = exercise || {};
  const meta = [value.chapter, value.unit].filter(Boolean);
  const lines = [`🧩 代码练习${meta.length ? '（' + meta.join(' · ') + '）' : ''}`];
  if (value.title) lines.push('', `**${value.title}**`);
  if (value.prompt) lines.push('', String(value.prompt).trim());
  const hints = Array.isArray(value.hints) ? value.hints : [];
  for (const hint of hints.slice(0, 4)) {
    if (typeof hint === 'string') {
      if (hint.trim() !== '') lines.push('', `💡 ${hint.trim()}`);
      continue;
    }
    if (hint === null || typeof hint !== 'object') continue;
    const label = typeof hint.label === 'string' && hint.label !== '' ? hint.label : '提示';
    const body = typeof hint.body === 'string' && hint.body !== '' ? hint.body : '';
    if (body !== '') lines.push('', `💡 ${label}：${body}`);
  }
  const template = typeof value.template === 'string' ? value.template.trim() : '';
  if (template !== '') lines.push('', '```sokonanoda', template, '```');
  lines.push('', '把**完整声明贴回来**（从 `theorem`/`def` 那行到证明结束），我用**真内核**判卷；想放弃就回「跳过这道代码题」。');
  return lines.join('\n');
}

/** 代码练习卡片的 payload（learn-card 的 `code` kind）。 */
export function codeCardPayload(exercise) {
  const value = exercise || {};
  const payload = {
    id: value.id || '',
    course: value.course || '',
    chapter: value.chapter || '',
    unit: value.unit || '',
    title: value.title || '',
    prompt: value.prompt || '',
    kind: value.kind || 'theorem',
    name: value.name || '',
    anonymous: value.anonymous === true,
    dataset: value.dataset === true,
    hints: (Array.isArray(value.hints) ? value.hints : []).slice(0, 4).map((hint) => (
      typeof hint === 'string'
        ? { label: '', body: hint }
        : { label: String((hint && hint.label) || ''), body: String((hint && hint.body) || '') }
    )).filter((hint) => hint.body !== ''),
    template: typeof value.template === 'string' ? value.template : '',
    submitHint: '把完整声明贴回来（从 theorem/def 那行到证明结束），我用真内核判卷；想放弃回「跳过这道代码题」。',
  };
  const source = value.source;
  if (source !== null && typeof source === 'object' && typeof source.file === 'string') {
    payload.source = source.file + (Number.isFinite(Number(source.line)) ? ':' + Number(source.line) : '');
  }
  return payload;
}

/** 判卷结果文本：通过/未过都只报内核真实事件，不伪造。 */
export function formatCodeFeedback(exercise, result, extras = {}) {
  const value = exercise || {};
  const data = result || {};
  const name = data.target || value.name || value.id || '';
  if (data.ok !== true) {
    if (data.code === 'too-large') {
      return `代码太长（${data.bytes} 字节，上限 ${data.max} 字节）。只贴目标声明就够了。`;
    }
    if (data.code === 'name-mismatch') {
      return `声明名对不上：这道题要求 \`${data.expectedName}\`，你贴的是 \`${data.foundName || '（匿名）'}\`。把声明名保持不变再试。`;
    }
    if (data.code === 'empty') {
      return '没读到可判的代码：把目标声明（含 `theorem`/`def` 那行和证明）完整贴在一个围栏里。';
    }
    return '这次没能判卷（代码格式没认出来）。把目标声明完整贴在一个 ` ```lean ` 围栏里再试。';
  }
  const lines = [];
  if (data.passed === true) {
    lines.push('✅ **通过**（真内核判卷）');
    lines.push(`· checked：\`${name}\``);
    lines.push(`· open：${data.open.length} · diagnostic：0`);
    const solved = extras.solved;
    const done = solved !== null && solved !== undefined && Number.isFinite(Number(solved.codeDone))
      ? Number(solved.codeDone) : null;
    if (done !== null) lines.push('', `进度：已解 ${done} 道代码练习。`);
    lines.push('', '回「代码题」再来一道，或「开始做题」继续选择题。');
    return lines.join('\n');
  }
  lines.push('❌ **还没通过**（真内核判卷）');
  if (name !== '') lines.push(`· 目标：\`${name}\``);
  const first = Array.isArray(data.diagnostics) && data.diagnostics.length > 0 ? data.diagnostics[0] : null;
  if (first !== null) {
    const where = Number.isFinite(Number(first.line)) ? `（第 ${first.line} 行）` : '';
    lines.push(`· 首条诊断：\`${first.code}\`${where} ${first.message}`);
  } else if (Array.isArray(data.open) && name !== '' && data.open.includes(name)) {
    lines.push('· 目标声明里还是 `sorry`：把证明补完再贴。');
  } else {
    lines.push('· 内核没有 checked 目标声明：检查声明名与证明体。');
  }
  lines.push('', '改好后把完整声明再贴在围栏里；想放弃回「跳过这道代码题」。');
  return lines.join('\n');
}

/** One line that tells the learner where this question sits in the path (issue #316).
 *
 * One layer only: `<章> · <单元> · 第 <x>/<y> 题` (sequential mode), e.g.
 * `I.1 · 集合与隶属 · 第 7/12 题`. The old three-layer stack
 * (`第 x/y 关 · 本关 … 题 · 单元 …`) is gone: the question card and the
 * text-mode question block both consume this one string. */
export function formatPathLine(pathInfo) {
  if (!pathInfo || pathInfo.mode !== 'sequential') return '';
  const parts = [];
  if (typeof pathInfo.chapter === 'string' && pathInfo.chapter !== '') parts.push(pathInfo.chapter);
  if (typeof pathInfo.unit === 'string' && pathInfo.unit !== '') parts.push(pathInfo.unit);
  const qIndex = Number(pathInfo.questionIndex) || 0;
  const qTotal = Number(pathInfo.questionTotal) || 0;
  if (qIndex > 0 && qTotal > 0) parts.push(`第 ${qIndex}/${qTotal} 题`);
  return parts.join(' · ');
}

/**
 * #359：选择题判分反馈。`details`（可选）`{ qid, letter }` 时首行加
 * `题号：<qid> · 你的选择：<letter>`，用户能对照自己点的是哪道题、选了哪个；
 * 旧调用不传 `details` 时输出保持原样。
 */
export function formatFeedback(answer, details = {}) {
  const value = answer || {};
  const feedback = value.feedback || {};
  const kind = value.kind || 'choice';
  const correct = value.correct === true;
  const info = typeof details === 'string'
    ? { qid: details }
    : (details !== null && typeof details === 'object' ? details : {});
  const qid = typeof info.qid === 'string' ? info.qid.trim() : '';
  const rawLetter = typeof info.letter === 'string' ? info.letter.trim().toUpperCase() : '';
  const chosenLetter = /^[ABCD]$/.test(rawLetter) ? rawLetter : '';
  const lines = [];
  if (qid !== '') {
    /* 单独一段：聊天 markdown 里单换行会折成同一行，空行让「题号 · 你的选择」自成首行。 */
    lines.push('题号：' + qid + (chosenLetter !== '' ? ' · 你的选择：' + chosenLetter : ''));
    lines.push('');
  }
  lines.push((correct ? '✅ 对了！' : '差一点。') + pickEncouragement());
  if (kind === 'choice' && feedback.answerIndex != null) {
    const index = Number(feedback.answerIndex);
    const letter = index >= 1 && index <= 4 ? 'ABCD'[index - 1] : '?';
    lines.push(`正确答案：${letter}. ${feedback.answerText || ''}`.replace(/\s+$/, ''));
  }
  if (feedback.why) lines.push(`解析：${feedback.why}`);
  if (feedback.source) lines.push(`出处：${formatSourceLink(feedback.source)}`);
  return lines.join('\n');
}

/**
 * 连续取步骤直到拿到一道题：知识卡（primer）会先展示，再自动跟一道题。
 * 拿到题目后把 (qid, kind) 记进内存缓存，字母判卷时少起一次 python。
 */
async function nextBlocks(app, stateFile, fingerprint, { advance, heading, noLesson = false }) {
  const blocks = [];
  let step = await engineNext(app, stateFile, advance, noLesson);
  let preflightSkips = 0;
  for (let guard = 0; guard < 6 + PREFLIGHT_MAX_SKIPS; guard++) {
    if (step.kind === 'lesson') {
      blocks.push(formatLesson(step.lesson));
      return blocks;
    }
    if (step.kind === 'question') {
      const question = step.question || {};
      /* issue #151：出题前预检；blocker ⇒ 跳过这道题（advance 会把未作答的题记为 skipped）。 */
      const verdict = await preflightVerdictFor(app, stateFile, question, blocks);
      if (verdict.action === 'skip') {
        preflightSkips += 1;
        if (preflightSkips >= PREFLIGHT_MAX_SKIPS) {
          blocks.push(preflightMaintenanceLine());
          return blocks;
        }
        try {
          step = await engineNext(app, stateFile, true, noLesson);
        } catch {
          blocks.push(preflightMaintenanceLine());
          return blocks;
        }
        continue;
      }
      app.issuedKinds.set(stateKeyOf(app, fingerprint), {
        qid: String(question.id || ''),
        kind: question.kind || 'choice',
      });
      rememberQuestionHandle(app, stateKeyOf(app, fingerprint), question); // I2：屏幕上的题 = qid+nonce
      const probeLine = formatProbeLine((step.decision || {}).probe);
      if (probeLine !== '') blocks.push(probeLine);
      const pathLine = formatPathLine((step.decision || {}).path);
      if (pathLine !== '') blocks.push(pathLine);
      blocks.push(formatQuestion(question, heading, step.position, step.lemmas));
      return blocks;
    }
    if (step.kind === 'card') {
      blocks.push(formatCard(step.card));
      step = await engineNext(app, stateFile, true);
      continue;
    }
    if (step.kind === 'code') {
      blocks.push(formatCodeExercise(step.exercise));
      return blocks;
    }
    if (step.kind === 'proof') {
      blocks.push(app.proofFlow.textOf(step));
      return blocks;
    }
    throw new Error('engine.py 返回了未知步骤：' + String(step && step.kind));
  }
  throw new Error('engine.py 连续返回非题目步骤');
}

/**
 * 开放题（short / explain / proof）的**本地判分**：
 * 以前这类题落到慢路径，模型既要判分又要出下一题 ⇒ 它自己「编」题，
 * 于是「显示的题」和引擎记的 issued 题对不上（用户选 A 却被回「这是简答题」）。
 * 现在：文本直接交给引擎 rubric 判分，再由引擎推进下一题 —— 题目只从引擎来。
 */
function formatOpenFeedback(question, result) {
  const feedback = (result && result.feedback) || {};
  const correct = result && result.correct === true;
  const score = Number(result && result.score);
  const matched = Array.isArray(feedback.matched) ? feedback.matched : [];
  const missed = Array.isArray(feedback.missed) ? feedback.missed : [];
  const reference = typeof feedback.reference === 'string' ? feedback.reference.trim() : '';
  const qid = question !== null && typeof question === 'object' && typeof question.id === 'string'
    ? question.id.trim()
    : '';
  const lines = [];
  if (qid !== '') {
    lines.push('题号：' + qid);
    lines.push('');
  }
  lines.push(correct ? '✅ 要点都答到了。' : '⚠️ 要点还不全，再看看。');
  if (Number.isFinite(score)) lines.push('得分：' + Math.round(score * 100) + '%（要点覆盖）');
  if (matched.length > 0) {
    lines.push('答到的要点：' + matched.map((item) => item.id || item.note || '').filter(Boolean).join('、'));
  }
  if (missed.length > 0) {
    lines.push('还差的要点：' + missed.map((item) => item.note || item.id || '').filter(Boolean).join('；'));
  }
  if (reference !== '') lines.push('参考：' + reference);
  const source = typeof question.source === 'string' ? question.source : '';
  if (source !== '') lines.push('出处：' + formatSourceLink(source));
  return lines.join('\n');
}

async function openAnswerFlow(app, fingerprint, stateFile, text) {
  let resume = null;
  try {
    resume = await engineNext(app, stateFile, false);
  } catch {
    return null;
  }
  if (!resume || resume.kind !== 'question') return null;
  const question = resume.question || {};
  const kind = question.kind || 'choice';
  if (kind === 'choice') return null;
  if (text.trim() === '') return null;
  rememberQuestionHandle(app, stateKeyOf(app, fingerprint), question); // I2：屏幕上那道开放题
  /* 先「试判」（dry-run，不记账）：
   *   要点不全 ⇒ 不推进、不记分，把「还差哪几个要点」告诉用户，让他再答一次；
   *   同题连错 2 次 ⇒ 给参考答法并照常判分推进（避免卡死）。
   * 这是用户 2026-11-23 的要求：「答案不全先指出来，给我重答的机会」。 */
  const attemptKey = stateKeyOf(app, fingerprint) + ':' + String(question.id);
  const attempts = (app.openAttempts ||= new Map());
  const tried = attempts.get(attemptKey) || 0;
  let trial = null;
  try {
    trial = await runEngine(app, ['answer', '--state', stateFile, '--qid', String(question.id),
      '--text', text, '--dry-run']);
  } catch {
    trial = null;
  }
  const retryable = trial !== null && trial.dryRun === true && trial.correct !== true && tried < 1;
  if (retryable) {
    attempts.set(attemptKey, tried + 1);
    const feedback = trial.feedback || {};
    const missed = Array.isArray(feedback.missed) ? feedback.missed : [];
    const lines = ['⚠️ 还没答全，先别急着看答案 —— 补上这几点再试一次：'];
    for (const item of missed) {
      const note = typeof item.note === 'string' && item.note !== '' ? item.note : item.id;
      if (note) lines.push('- ' + note);
    }
    lines.push('');
    lines.push(formatQuestion(question, '', null, question.lemmas));
    return { kind: 'answer', text: lines.join('\n') };
  }
  attempts.delete(attemptKey);

  let result = null;
  try {
    result = await runEngine(app, ['answer', '--state', stateFile, '--qid', String(question.id), '--text', text]);
  } catch {
    return null;
  }
  const blocks = [formatOpenFeedback(question, result)];
  blocks.push(...(await nextBlocks(app, stateFile, fingerprint, { advance: true, heading: '' })));
  return { kind: 'answer', text: blocks.join('\n\n') };
}

/**
 * 选择题「先给提示、再给一次机会」：
 * 第一次答错 ⇒ 不推进、不记分，回一句提示 + **同一道题**；
 * 第二次答错 ⇒ 照常揭示答案并推进。
 * 用户 2026-11-23：「不要太快下一道题，选择题也给我提示，再给我一次机会。」
 */
async function choiceRetryHint(app, fingerprint, stateFile, question, choice, resolved) {
  const attemptKey = stateKeyOf(app, fingerprint) + ':' + String(resolved.qid);
  const attempts = (app.choiceAttempts ||= new Map());
  const tried = attempts.get(attemptKey) || 0;
  if (tried >= 1) {
    attempts.delete(attemptKey);
    return null;
  }
  let trial = null;
  try {
    trial = await runEngine(app, ['answer', '--state', stateFile, '--qid', resolved.qid,
      '--choice', String(choice), '--dry-run']);
  } catch {
    return null;
  }
  if (trial === null || trial.dryRun !== true || trial.correct === true) {
    attempts.delete(attemptKey);
    return null;
  }
  attempts.set(attemptKey, tried + 1);
  const hint = typeof trial.hint === 'string' && trial.hint.trim() !== ''
    ? trial.hint.trim()
    : '回到定义：把题干里的符号展开成「逐个元素」的命题，再看哪个选项与它一字不差。';
  const lines = [
    '题号：' + String(resolved.qid) + ' · 你的选择：' + 'ABCD'[choice - 1],
    '',
    '❌ 这个不对，再想一次 —— 先看提示，别急着换题：',
    '',
    '💡 ' + hint,
    '',
    '---',
    '',
  ];
  lines.push(formatQuestion(question, '', null, question.lemmas));
  return { kind: 'answer', text: lines.join('\n') };
}

async function answerFlow(app, fingerprint, stateFile, letter, requestHandle = null, expectedQid = '') {
  const stateKey = stateKeyOf(app, fingerprint);
  const expected = typeof expectedQid === 'string' ? expectedQid.trim() : '';
  const stateExists = fs.existsSync(stateFile);
  if (!stateExists && expected === '') {
    return { kind: 'answer', text: '这轮还没有正在做的题目。想练题就回我「开始做题」～' };
  }
  let state = null;
  if (stateExists) {
    try {
      state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    } catch {
      state = null;
    }
  }
  /* I3：显式句柄的重复判分幂等（同一 qid+nonce 只记一次历史）。
   * 必须在句柄/题号校验之前查：重试请求里的句柄指向「上一题」，而 engine 已推进到下一题。 */
  if (requestHandle) {
    const cachedReply = readGradeCache(app, stateKey, requestHandle.qid, requestHandle.nonce);
    if (cachedReply) return cachedReply;
  }
  /* #359：消息里带的题号（用户点的旧卡/排队后才到的点击）与当前 issued 不一致 ⇒
   * 不判分、不推进、不写 history，也不走 stale 自愈 reset。 */
  if (expected !== '' && String((state && state.issued_qid) || '') !== expected) {
    return expectedQidStaleReply(app, stateKey, stateFile, expected,
      state && state.issued_qid ? String(state.issued_qid) : '', false);
  }
  if (!stateExists) {
    return { kind: 'answer', text: '这轮还没有正在做的题目。想练题就回我「开始做题」～' };
  }
  if (!state || !state.issued_qid) {
    const blocks = await nextBlocks(app, stateFile, fingerprint, {
      advance: true,
      heading: '',
    });
    return { kind: 'answer', text: ['这轮还没有在做的题，先来一道：', ...blocks].join('\n\n') };
  }
  /* I2：判分前先把「屏幕上的题（句柄）」和 engine 当前 issued 题对齐；对不上就不记分。 */
  const resolved = await resolveGradeTarget(app, stateKey, stateFile, requestHandle);
  if (!resolved.ok) {
    return staleOrResetReply(app, stateKey, stateFile, resolved, false, fingerprint);
  }
  const kind = resolved.question.kind || 'choice';
  if (kind !== 'choice') {
    return {
      kind: 'answer',
      text: `这题是「${kind}」题，不是选择题：直接写下你的回答，我会交给慢思考老师看。`,
    };
  }
  const choice = 'ABCD'.indexOf(String(letter).toUpperCase()) + 1;
  /* 首次答错：给提示 + 同一道题（不记分、不推进）。 */
  try {
    const issued = await engineNext(app, stateFile, false);
    const issuedQuestion = issued && issued.kind === 'question' ? issued.question : null;
    if (issuedQuestion) {
      const retry = await choiceRetryHint(app, fingerprint, stateFile, issuedQuestion, choice, resolved);
      if (retry !== null) return retry;
    }
  } catch {
    /* 提示通道失败就照常走原有反馈，不影响主流程 */
  }

  let answer = null;
  try {
    answer = await runEngine(app, [
      'answer',
      '--state',
      stateFile,
      '--qid',
      resolved.qid,
      '--choice',
      String(choice),
    ]);
  } catch {
    const blocks = await nextBlocks(app, stateFile, fingerprint, {
      advance: true,
      heading: '',
    });
    return { kind: 'answer', text: ['这道题的状态对不上，先换一道：', ...blocks].join('\n\n') };
  }
  // 反馈块 + 分隔线 + 自动附上的下一题（模板见 README）
  const feedbackBlock = formatFeedback(answer, { qid: resolved.qid, letter: 'ABCD'[choice - 1] });
  const next = await nextBlocks(app, stateFile, fingerprint, {
    advance: true,
    heading: '📝 下一题',
  });
  const reply = {
    kind: 'answer',
    text: [feedbackBlock, '---', ...next].join('\n\n'),
    handle: app.questionHandles.get(stateKey) || null,
  };
  if (requestHandle) writeGradeCache(app, stateKey, resolved.qid, resolved.nonce, reply);
  return reply;
}

/**
 * Legacy text-mode knowledge card (cards=false): render **every** engine
 * section in order. `sections` already holds the full ordered story; silently
 * keeping only the first two sections (and four items per list) hid the
 * paragraph explaining the point of the question.
 */
export function renderKnowledgeCard(result) {
  const card = (result && result.card) || {};
  const lines = [];
  const kicker = typeof card.kicker === 'string' && card.kicker !== '' ? card.kicker : '';
  const title = typeof card.title === 'string' && card.title !== '' ? card.title : '知识卡';
  lines.push('📖 ' + (kicker !== '' ? kicker + ' · ' : '') + title);
  if (typeof card.oneLiner === 'string' && card.oneLiner !== '') lines.push('', card.oneLiner);
  const definition = card.definition && typeof card.definition === 'object' ? card.definition : null;
  if (definition && typeof definition.code === 'string' && definition.code !== '') {
    lines.push('', '```lean', definition.code, '```');
  }
  const sections = Array.isArray(card.sections) ? card.sections : [];
  for (const section of sections) {
    if (!section || typeof section !== 'object') continue;
    const heading = typeof section.heading === 'string' ? section.heading : '';
    if (heading !== '') lines.push('', '**' + heading + '**');
    if (typeof section.text === 'string' && section.text !== '') lines.push(section.text);
    if (Array.isArray(section.items)) {
      for (const item of section.items) {
        if (typeof item === 'string' && item !== '') lines.push('- ' + item);
      }
    }
    const columns = Array.isArray(section.columns) ? section.columns.map((column) => String(column ?? '')) : [];
    const rows = Array.isArray(section.rows) ? section.rows.filter((row) => Array.isArray(row)) : [];
    if (columns.length > 0 && rows.length > 0) {
      const cell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      lines.push('', '| ' + columns.map(cell).join(' | ') + ' |',
        '| ' + columns.map(() => '---').join(' | ') + ' |');
      for (const row of rows) lines.push('| ' + row.map(cell).join(' | ') + ' |');
    }
  }
  if (typeof card.source === 'string' && card.source !== '') lines.push('', '出处：' + formatSourceLink(card.source));
  const types = Array.isArray(card.types) ? card.types.slice(0, 4) : [];
  if (types.length > 0) {
    lines.push('', '**涉及的术语**');
    for (const type of types) {
      if (type && typeof type.term === 'string') lines.push('- `' + type.term + '`：' + String(type.oneLiner || ''));
    }
  }
  lines.push('', '看完就继续答这道题（回复 A / B / C / D），或者回「下一题」换一道。');
  return lines.join('\n');
}

async function mapReply(app, stateFile) {
  try {
    const output = await runEngine(app, ['map', '--state', stateFile]);
    const lines = Array.isArray(output.lines) ? output.lines : [];
    return { kind: 'map', text: lines.join('\n') };
  } catch (error) {
    return { kind: 'map', text: '学习地图暂时取不到，回「开始做题」继续练吧。' };
  }
}


/**
 * Build the display-only "progress / hotspot" card payload from the engine's
 * `state` and `map` snapshots. The card is a pure rendering of these numbers;
 * it never changes quiz state.
 * @param app - quiz app (enginePath/repoRoot/timeout).
 * @param stateFile - current quiz state JSON.
 * @returns payload, or null when the state cannot be read.
 */
export async function buildProgressCardPayload(app, stateFile) {
  if (!fs.existsSync(stateFile)) return null;
  let state;
  let map;
  try {
    state = await runEngine(app, ['state', '--state', stateFile]);
    map = await runEngine(app, ['map', '--state', stateFile]);
  } catch {
    return null;
  }
  const progress = state.progress || {};
  const positive = state.positive || {};
  const coverage = state.coverage || {};
  const theory = coverage.theory || {};
  const heat = state.heatmap || {};
  const history = Array.isArray(state.history_tail) ? state.history_tail : [];
  const mapSnapshot = map.map || {};
  const mapUnits = Array.isArray(mapSnapshot.units) ? mapSnapshot.units : [];
  const mapChapters = {};
  for (const chapter of (Array.isArray(mapSnapshot.chapters) ? mapSnapshot.chapters : [])) {
    if (chapter && typeof chapter.chapter === 'string') mapChapters[chapter.chapter] = chapter
  }
  const chapters = Object.entries(coverage.chapters || {})
    .map(([id, row]) => {
      const mapRow = mapChapters[id] || {};
      return {
        id,
        title: (row && row.title) || id,
        completion: Number(row && row.completion) || 0,
        asked: Number(row && row.asked) || 0,
        touched: Number(row && row.tags_touched) || 0,
        total: Number(row && row.tags_total) || 0,
        solved: Number(mapRow.kpsSolved) || 0,
        probing: Number(mapRow.kpsProbing) || 0,
        todo: Number(mapRow.kpsTodo) || 0,
        weak: Number(mapRow.kpsWeak) || 0,
        codeSolved: Number(mapRow.codeSolved) || 0,
        codeTotal: Number(mapRow.codeTotal) || 0,
        proofSolved: Number(mapRow.proofSolved) || 0,
        proofTotal: Number(mapRow.proofTotal) || 0,
      };
    })
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const heatRows = (Array.isArray(heat.rows) ? heat.rows : []).map((row) => ({
    chapter: row.chapter,
    title: row.title || row.chapter,
    units: (Array.isArray(row.units) ? row.units : []).map((unit) => ({
      unit: unit.unit,
      touched: Number(unit.touched) || 0,
      total: Number(unit.total) || 0,
      mastery: Number(unit.mastery) || 0,
      level: Number(unit.level) || 0,
    })),
  }));
  /* Hotspots: units already started but weak, plus the engine's due tags. */
  const weak = mapUnits
    .filter((unit) => unit && Number(unit.touched) > 0
      && (unit.status === '刚起步' || (unit.status === '在学' && Number(unit.mastery) < 0.6)))
    .map((unit) => ({
      kind: 'unit',
      label: String(unit.unit || ''),
      chapter: String(unit.chapter || ''),
      mastery: Number(unit.mastery) || 0,
      level: unit.status === '刚起步' ? 1 : 2,
      reason: unit.status === '刚起步' ? '刚起步' : '掌握偏弱',
      touched: Number(unit.touched) || 0,
      total: Number(unit.total) || 0,
    }))
    .sort((a, b) => a.mastery - b.mastery);
  const due = Array.isArray(progress.due_tags) ? progress.due_tags : [];
  const dueHotspots = due.slice(0, 2).map((tag) => ({
    kind: 'tag', label: String(tag), reason: '待复习',
  }));
  const hotspots = [...dueHotspots, ...weak].slice(0, 4);
  const recent = history.slice(-12).map((entry) => ({
    qid: String(entry.qid || ''),
    correct: entry.correct === true,
    at: String(entry.at || ''),
  }));
  const mapKps = (mapSnapshot.kps && typeof mapSnapshot.kps === 'object') ? mapSnapshot.kps : {};
  const mapCode = (mapSnapshot.code && typeof mapSnapshot.code === 'object') ? mapSnapshot.code : {};
  const mapProof = (mapSnapshot.proof && typeof mapSnapshot.proof === 'object') ? mapSnapshot.proof : {};
  return {
    generatedAt: new Date().toISOString(),
    summary: {
      asked: Number(progress.asked) || 0,
      correct: Number(progress.correct) || 0,
      accuracy: Number(progress.accuracy) || 0,
      streak: Number(positive.streak !== undefined ? positive.streak : progress.streak) || 0,
      streakDays: Number(positive.streak_days) || 0,
      served: Number(state.flow && state.flow.served) || 0,
      tagsTouched: Number(positive.tags_touched !== undefined ? positive.tags_touched : theory.touched) || 0,
      tagsTotal: Number(theory.total) || 0,
      coverage: Number(positive.coverage_ratio !== undefined ? positive.coverage_ratio : theory.ratio) || 0,
      chaptersStarted: Number(positive.chapters_started) || 0,
      currentUnit: String(mapSnapshot.currentUnit || ''),
      unitDone: Number(mapSnapshot.unitDone) || 0,
      unitTotal: Number(mapSnapshot.unitTotal) || 0,
      dueCount: due.length,
      /* 学习地图（C9.5）：与 engine.py map 同一份结构计数 */
      kpsTotal: Number(mapKps.total) || 0,
      kpsWithQuestions: Number(mapKps.withQuestions) || 0,
      solvedKps: Number(mapKps.solved) || 0,
      probingKps: Number(mapKps.probing) || 0,
      todoKps: Number(mapKps.todo) || 0,
      weakKps: Number(mapKps.weak) || 0,
      codeSolved: Number(mapCode.solved) || 0,
      codeSkipped: Number(mapCode.skipped) || 0,
      codeTotal: Number(mapCode.total) || 0,
      /* #299：证明题进度（与代码题并列；来源 engine.py map 的同一份快照） */
      proofSolved: Number(mapProof.solved) || 0,
      proofSkipped: Number(mapProof.skipped) || 0,
      proofTotal: Number(mapProof.total) || 0,
    },
    chapters,
    heatRows,
    hotspots,
    recent,
    /* 闯关视角（learning_path.snapshot 同源）：当前单元/关卡/本关过关进度。 */
    path: mapSnapshot.path !== null && typeof mapSnapshot.path === 'object' ? mapSnapshot.path : null,
  };
}

/** 「进度/地图」：发一张进展热点卡（纯展示，不改状态）。 */
async function cardMapFlow(app, stateKey, stateFile) {
  const payload = await buildProgressCardPayload(app, stateFile);
  if (payload === null) {
    return { kind: 'map', text: '学习进展暂时取不到，回「开始做题」继续练吧。', toolCall: null };
  }
  return { kind: 'map', text: '', toolCall: buildLearnCardToolCall('progress', payload) };
}

async function explainReply(app, stateFile, qidOverride = '') {
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch (error) {
    state = {};
  }
  const qid = typeof qidOverride === 'string' && qidOverride !== ''
    ? qidOverride
    : (typeof state.issued_qid === 'string' && state.issued_qid !== '' ? state.issued_qid : '');
  if (qid === '') {
    return { kind: 'explain', text: '现在还没有正在做的题目。回我「开始做题」我就给你出第一题 😊' };
  }
  try {
    const output = await runEngine(app, ['explain', '--state', stateFile, '--qid', qid]);
    return { kind: 'explain', text: renderKnowledgeCard(output) };
  } catch (error) {
    return { kind: 'explain', text: '这张卡片暂时没找到匹配的讲解，可以直接问我这题为什么。' };
  }
}

// ───────────────────────── 卡片模式流程 ─────────────────────────
/**
 * 连续取步骤直到拿到一道题（知识卡 primer 先并入正文）。
 * 返回 { blocks, question }；question 为 null 表示这轮没有题目（如代码练习）。
 */
async function cardNextQuestion(app, stateFile, stateKey, { advance, noLesson = false, noProof = false }) {
  const blocks = [];
  const learn = app.cardsMode === 'learn';
  let step = await engineNext(app, stateFile, advance, noLesson, noProof);
  let preflightSkips = 0;
  for (let guard = 0; guard < 6 + PREFLIGHT_MAX_SKIPS; guard += 1) {
    if (step.kind === 'lesson') {
      if (learn) {
        /* learn_card 模式：教学环节本身出一张 lesson 卡片，题目等用户回「继续」再发
         * （引擎已把 after_lesson_qid 记好，下一次 --advance 会出那道题）。 */
        return { blocks, question: null, position: step.position || null, lessonObject: step.lesson };
      }
      blocks.push(formatLesson(step.lesson));
      return { blocks, question: null, position: step.position || null };
    }
    if (step.kind === 'question') {
      const question = step.question || {};
      /* issue #151：出题前预检；blocker ⇒ 不发这道题，advance 跳过它再取下一道。 */
      const verdict = await preflightVerdictFor(app, stateFile, question, blocks);
      if (verdict.action === 'skip') {
        preflightSkips += 1;
        if (preflightSkips >= PREFLIGHT_MAX_SKIPS) {
          return { blocks, question: null, position: null, maintenance: preflightMaintenanceLine() };
        }
        try {
          step = await engineNext(app, stateFile, true, noLesson, noProof);
        } catch {
          return { blocks, question: null, position: null, maintenance: preflightMaintenanceLine() };
        }
        continue;
      }
      app.issuedKinds.set(stateKey, {
        qid: String(question.id || ''),
        kind: question.kind || 'choice',
      });
      rememberQuestionHandle(app, stateKey, question); // I2：屏幕上的题 = qid+nonce
      rememberRecentQuestion(app, stateKey, question, step.position || null,
        (step.decision && step.decision.path) || null);
      return { blocks, question, position: step.position || null,
               path: (step.decision && step.decision.path) || null };
    }
    if (step.kind === 'card') {
      if (learn) {
        /* learn_card 模式：知识卡 primer 单独出一张 knowledge 卡片；
         * 引擎已记录 after_primer_qid，下一次 --advance 会出配对的题。 */
        return { blocks, question: null, position: step.position || null, knowledgeCard: step.card };
      }
      blocks.push(formatCard(step.card));
      step = await engineNext(app, stateFile, true, false, noProof);
      continue;
    }
    if (step.kind === 'code') {
      rememberIssuedCode(app, stateKey, step.exercise);
      if (!learn) blocks.push(formatCodeExercise(step.exercise));
      return { blocks, question: null, position: step.position || null, codeExercise: step.exercise };
    }
    if (step.kind === 'proof') {
      /* #299：引擎在穿插时发证明题 —— 与选择题/代码题同一条出题链，卡片由证明轨道给。 */
      const proofReply = await app.proofFlow.cardFromStep(stateFile, step);
      return { blocks, question: null, position: step.position || null, proofReply };
    }
    throw new Error('engine.py 返回了未知步骤：' + String(step && step.kind));
  }
  throw new Error('engine.py 连续返回非题目步骤');
}

/**
 * 用 next 步骤拼一条卡片模式回复：题干只进 tool_call（不进正文，避免重复），
 * 知识卡 primer 原文进正文；非选择题退回纯文本。
 */
function cardReplyFromNext(app, stateKey, stateFile, next, leadingText, kind, heading) {
  const blocks = [...next.blocks];
  const learn = app.cardsMode === 'learn';
  let toolCall = null;
  if (next.maintenance) {
    /* 所有待发题都被预检拦下：给可读提示，不发坏题（issue #151）。 */
    blocks.push(next.maintenance);
  } else if (next.question) {
    if (isCardQuestion(next.question) || (learn && !isChoiceQuestion(next.question))) {
      toolCall = learn
        ? buildLearnQuestionCard(next.question, next.position, next.path)
        : buildQuestionCard(app, stateKey, stateFile, next.question);
    } else {
      blocks.push(formatQuestion(next.question, heading || '📝 题目', next.position));
    }
  } else if (learn && next.codeExercise) {
    toolCall = buildLearnCardToolCall('code', codeCardPayload(next.codeExercise));
  } else if (learn && next.proofReply) {
    toolCall = next.proofReply.toolCall;
  } else if (learn && next.knowledgeCard) {
    toolCall = buildLearnCardToolCall('knowledge', next.knowledgeCard);
  } else if (learn && next.lessonObject) {
    toolCall = buildLearnCardToolCall('lesson', next.lessonObject);
  }
  /* #361：自动穿插/现场转出的证明卡可能带一段说明（原选择题 + 转出的定理）；
   * 卡片模式原先只取 tool_call 丢掉 text，这里把 proofReply.text 也并进正文。 */
  const proofLead = next.proofReply !== null && typeof next.proofReply === 'object'
    && typeof next.proofReply.text === 'string' ? next.proofReply.text : '';
  const text = [leadingText, proofLead, ...blocks]
    .filter((part) => typeof part === 'string' && part !== '')
    .join('\n\n');
  const out = { kind, text, toolCall };
  if (next.proofReply !== null && typeof next.proofReply === 'object'
    && next.proofReply.meta !== null && typeof next.proofReply.meta === 'object') {
    out.meta = next.proofReply.meta;
  }
  return out;
}

/**
 * 「开始做题 / 继续做题 / 下一题 / 换一题」：发一张卡片；content 留空（或只带知识卡原文）。
 *
 * #357 A: `options.intent` (from `classifyFast` → `proof-intent.mjs`) selects one
 * of two families:
 *   - `continue` (继续/开始做题, legacy default): unanswered pending question →
 *     resend it; else in-flight proof → resume the proof; else next question.
 *   - `next-choice` / `exit-proof` (下一题/退出证明): pending unanswered → resend;
 *     else NEXT choice question, keeping the in-flight proof intact (`--no-proof`,
 *     never advance it into `skipped` / never resume it).
 *   - `force-next-choice` (换一题/再来一题, or plain 换题 when the last card was
 *     not a proof): skip the pending question and issue the next choice question,
 *     keeping any in-flight proof.
 * `--no-proof` suppresses both proof restore AND proof interleaving, so choice
 * track turns never touch a live proof; `continue` passes no `--no-proof` so the
 * engine resumes the live proof when there is no pending question.
 */
async function cardNextFlow(app, stateKey, stateFile, noLesson = false, force = false, options = null) {
  const state = readStateJson(stateFile) || {};
  const opts = options !== null && typeof options === 'object' ? options : {};
  const intent = typeof opts.intent === 'string' ? opts.intent : '';
  const currentQid = typeof state.issued_qid === 'string' && state.issued_qid !== '' ? state.issued_qid : '';
  const history = Array.isArray(state.history) ? state.history : [];
  const currentAnswered = currentQid !== ''
    && history.some((entry) => entry && entry.qid === currentQid);
  const proofId = typeof state.issued_proof === 'string' && state.issued_proof !== '' ? state.issued_proof : '';
  const proofDone = state.proof_done && typeof state.proof_done === 'object' ? state.proof_done : {};
  const proofInFlight = proofId !== '' && proofDone[proofId] !== true;
  const proofBodyLen = Array.isArray(state.proof_body) ? state.proof_body.length : 0;
  const proofReservedNote = proofInFlight
    ? ` 证明进度已保留在第 ${proofBodyLen} 步；做完这题说「回到证明」可继续。`
    : '';
  const choiceTrack = intent === 'next-choice' || intent === 'exit-proof';
  const forceChoice = intent === 'force-next-choice' || force === true;
  /* 只要当前 issued 题还没作答，普通「下一题 / 继续做题」就重发它，不推进。
   * 中间聊 bug、看知识卡、隔多少页都不影响；明确想跳题用「换一题 / 再来一题」。
   * #355：证明在飞时引擎先恢复证明（a2）再恢复 issued_qid（b）；不传 --no-proof 会
   * 先拿到证明卡而丢掉待答选择题，随后落到 advance 分支把该题记 skipped。 */
  if (currentQid !== '' && currentAnswered !== true && forceChoice !== true) {
    const current = await cardNextQuestion(app, stateFile, stateKey, {
      advance: false, noLesson: true, noProof: true,
    });
    if (current && current.question) {
      return cardReplyFromNext(
        app, stateKey, stateFile, current,
        '这道题还没作答；先完成它，或者回「换一题」跳过。' + proofReservedNote,
        'next', '📝 当前题',
      );
    }
  }
  const stateExists = fs.existsSync(stateFile);
  let advance;
  let noProofForNext;
  if (choiceTrack || forceChoice) {
    /* #357 A: choice track — advance to the next CHOICE question, never resume or
     * skip the in-flight proof; `--no-proof` suppresses both restore + interleave. */
    advance = stateExists;
    noProofForNext = true;
  } else {
    /* #355: 证明在飞时不能 advance（会把未答 issued_qid 记 skipped 并清空）；
     * 未答当前题也只有显式「换一题 / 再来一题」（force）才推进。 */
    advance = stateExists
      && proofInFlight !== true
      && (force === true || currentQid === '' || currentAnswered === true);
    noProofForNext = opts.noProof === true;
  }
  const next = await cardNextQuestion(app, stateFile, stateKey, {
    advance,
    noLesson,
    noProof: noProofForNext,
  });
  return cardReplyFromNext(app, stateKey, stateFile, next, '', 'next', '📝 题目');
}

/**
 * C9.4「代码题」：从课程数据集（compose）或引擎小题库发一道代码练习。
 * 不改题目瀑布：只有用户明确要代码题时才走这里。
 */
async function codeNextFlow(app, stateKey, stateFile, cardMode) {
  const step = await runEngine(app, ['code-next', '--state', stateFile]);
  if (step.kind !== 'code' || !step.exercise || typeof step.exercise.id !== 'string') {
    return {
      kind: 'code',
      text: '没有更多可以发的代码练习了。回「开始做题」继续选择题吧。',
      toolCall: null,
    };
  }
  rememberIssuedCode(app, stateKey, step.exercise);
  if (cardMode && app.cardsMode === 'learn') {
    return {
      kind: 'code',
      text: '',
      toolCall: buildLearnCardToolCall('code', codeCardPayload(step.exercise)),
    };
  }
  return { kind: 'code', text: formatCodeExercise(step.exercise), toolCall: null };
}

/** 「跳过这道代码题」：记 skipped 并清 issued_code（不记已解）。 */
async function codeSkipFlow(app, stateFile) {
  const state = readStateJson(stateFile) || {};
  const exercise = typeof state.issued_code === 'string' ? state.issued_code : '';
  if (exercise === '') {
    return { kind: 'code', text: '现在没有正在做的代码题。回「代码题」来一道。', toolCall: null };
  }
  await runEngine(app, ['skip-code', '--state', stateFile, '--exercise', exercise]);
  return {
    kind: 'code',
    text: `好，\`${exercise}\` 记为跳过。回「代码题」再来一道，或「开始做题」继续选择题。`,
    toolCall: null,
  };
}

/**
 * 用户提交围栏代码：命中 issued_code 才判；resume 失败/判卷基础设施失败返回 null，
 * 调用方据此回落到 `next()`（绝不把超时/缺工具伪装成「没过」）。
 */
async function codeSubmitFlow(app, stateKey, stateFile, text) {
  const userCode = extractFencedCode(text);
  if (userCode === null) return null;
  const state = readStateJson(stateFile) || {};
  const issued = typeof state.issued_code === 'string' ? state.issued_code : '';
  if (issued === '') return null;
  const step = await runEngine(app, ['code-next', '--state', stateFile]); // resume issued
  if (step.kind !== 'code' || !step.exercise || step.exercise.id !== issued) return null;
  const exercise = step.exercise;
  rememberIssuedCode(app, stateKey, exercise);
  let result = null;
  try {
    result = await gradeCodeSubmission({
      repoRoot: app.repoRoot,
      exercise,
      userCode,
      maxBytes: CODE_MAX_BYTES,
      timeoutMs: app.codeGradeTimeoutMs,
      composeTimeoutMs: app.codeComposeTimeoutMs,
    });
  } catch (error) {
    app.log(`code-grade fallback id=${issued} code=${String((error && error.code) || 'unknown')}`);
    return null;
  }
  app.log(`code-grade id=${issued} passed=${result.passed === true ? 1 : 0} bytes=${result.bytes || 0} ms=${result.ms || 0}`);
  if (result.ok === true && result.passed === true) {
    let solved = null;
    try {
      solved = await runEngine(app, ['mark-code', '--state', stateFile, '--exercise', issued, '--solved']);
    } catch {
      solved = null; // 进度写失败不改变「内核已 checked」这个事实
    }
    return { kind: 'code', text: formatCodeFeedback(exercise, result, { solved }), toolCall: null };
  }
  return { kind: 'code', text: formatCodeFeedback(exercise, result), toolCall: null };
}

/** 用户直接打字回字母（没点卡片）：判卷 + 下一张卡片。 */
/**
 * 卡片模式下的「首次答错」：dry-run 判卷 + 提示 + 重发同一张题卡，
 * 不进 history、不推进 issued。第二次仍错才走正常判卷/公布答案。
 * 与文本模式的 choiceRetryHint 同一语义，只是输出 learn_card 题卡。
 */
async function cardChoiceRetryHint(app, stateKey, stateFile, question, choice, resolved, position) {
  const attemptKey = stateKey + ':' + String(resolved.qid);
  const attempts = (app.choiceAttempts ||= new Map());
  const tried = attempts.get(attemptKey) || 0;
  if (tried >= 1) {
    attempts.delete(attemptKey);
    return null;
  }
  let trial = null;
  try {
    trial = await runEngine(app, ['answer', '--state', stateFile, '--qid', resolved.qid,
      '--choice', String(choice), '--dry-run']);
  } catch {
    return null;
  }
  if (trial === null || trial.dryRun !== true || trial.correct === true) {
    attempts.delete(attemptKey);
    return null;
  }
  attempts.set(attemptKey, tried + 1);
  const hint = typeof trial.hint === 'string' && trial.hint.trim() !== ''
    ? trial.hint.trim()
    : '回到定义：把题干里的符号展开成「逐个元素」的命题，再看哪个选项与它一字不差。';
  const lines = [
    '题号：' + String(resolved.qid) + ' · 你的选择：' + 'ABCD'[choice - 1],
    '',
    '❌ 这个不对，再想一次 —— 先看提示，别急着换题：',
    '',
    '💡 ' + hint,
  ];
  let toolCall = null;
  if (isCardQuestion(question)) {
    toolCall = app.cardsMode === 'learn'
      ? buildLearnQuestionCard(question, position)
      : buildQuestionCard(app, stateKey, stateFile, question);
  }
  return { kind: 'answer', text: lines.join('\n'), toolCall };
}

/**
 * 卡片模式下的开放性/简答题判卷：dry-run 先指出还差的要点并重发同一张
 * 问答题卡；完整/第二次后才记账并附带下一张卡片。与 openAnswerFlow 同一判据。
 */
async function cardOpenAnswerFlow(app, stateKey, stateFile, text, position = null) {
  if (String(text).trim() === '') return null;
  let resume = null;
  try {
    resume = await engineNext(app, stateFile, false);
  } catch {
    return null;
  }
  if (!resume || resume.kind !== 'question') return null;
  const question = resume.question || {};
  if ((question.kind || 'choice') === 'choice') return null;
  rememberQuestionHandle(app, stateKey, question);
  const attemptKey = stateKey + ':' + String(question.id);
  const attempts = (app.openAttempts ||= new Map());
  const tried = attempts.get(attemptKey) || 0;
  let trial = null;
  try {
    trial = await runEngine(app, ['answer', '--state', stateFile, '--qid', String(question.id),
      '--text', text, '--dry-run']);
  } catch {
    trial = null;
  }
  const retryable = trial !== null && trial.dryRun === true && trial.correct !== true && tried < 1;
  if (retryable) {
    attempts.set(attemptKey, tried + 1);
    const feedback = trial.feedback || {};
    const missed = Array.isArray(feedback.missed) ? feedback.missed : [];
    const lines = ['⚠️ 还没答全，先别急着看答案 —— 补上这几点再试一次：'];
    for (const item of missed) {
      const note = typeof item.note === 'string' && item.note !== '' ? item.note : item.id;
      if (note) lines.push('- ' + note);
    }
    return {
      kind: 'answer',
      text: lines.join('\n'),
      toolCall: buildLearnQuestionCard(question, resume.position || position),
    };
  }
  attempts.delete(attemptKey);

  let result = null;
  try {
    result = await runEngine(app, ['answer', '--state', stateFile, '--qid', String(question.id), '--text', text]);
  } catch {
    return null;
  }
  const lead = formatOpenFeedback(question, result);
  const next = await cardNextQuestion(app, stateFile, stateKey, { advance: true });
  return cardReplyFromNext(app, stateKey, stateFile, next, lead, 'answer', '📝 下一题');
}

async function cardAnswerByLetterFlow(app, stateKey, stateFile, letter, requestHandle = null, expectedQid = '') {
  const state = readStateJson(stateFile);
  const expected = typeof expectedQid === 'string' ? expectedQid.trim() : '';
  /* I3：显式句柄重复判分幂等（先查缓存，再校验句柄/题号 —— 重试时 engine 已推进到下一题）。 */
  if (requestHandle) {
    const cachedReply = readGradeCache(app, stateKey, requestHandle.qid, requestHandle.nonce);
    if (cachedReply) return cachedReply;
  }
  /* #359：消息里带的题号（用户点的旧卡/排队后才到的点击）与当前 issued 不一致 ⇒
   * 不判分、不推进、不写 history，也不走 stale 自愈 reset。 */
  if (expected !== '' && String((state && state.issued_qid) || '') !== expected) {
    return expectedQidStaleReply(app, stateKey, stateFile, expected,
      state && state.issued_qid ? String(state.issued_qid) : '', true);
  }
  if (!state || !state.issued_qid) {
    return { kind: 'answer', text: '先回我「开始做题」，我给你发第一张卡片 😊', toolCall: null };
  }
  /* I2：句柄校验（卡片模式下屏幕上的题 = learn_card/ask 卡里的那道）。 */
  const resolved = await resolveGradeTarget(app, stateKey, stateFile, requestHandle);
  if (!resolved.ok) {
    return staleOrResetReply(app, stateKey, stateFile, resolved, true);
  }
  const kind = resolved.question.kind || 'choice';
  if (kind !== 'choice') {
    return {
      kind: 'answer',
      text: `这题是「${kind}」题，不是选择题：直接写下你的回答，我会交给慢思考老师看。`,
      toolCall: null,
    };
  }
  const choice = 'ABCD'.indexOf(String(letter).toUpperCase()) + 1;
  /* 首次答错：给提示 + 重发同一张题卡（不记分、不推进）；第二次才正常判卷。 */
  try {
    const issued = await engineNext(app, stateFile, false);
    const issuedQuestion = issued && issued.kind === 'question' ? issued.question : null;
    if (issuedQuestion) {
      const retry = await cardChoiceRetryHint(app, stateKey, stateFile, issuedQuestion, choice, resolved, resolved.position);
      if (retry !== null) return retry;
    }
  } catch {
    /* 提示通道失败就照常判卷，不影响主流程 */
  }

  let answer = null;
  try {
    answer = await runEngine(app, [
      'answer',
      '--state',
      stateFile,
      '--qid',
      resolved.qid,
      '--choice',
      String(choice),
    ]);
  } catch {
    const next = await cardNextQuestion(app, stateFile, stateKey, { advance: true });
    return cardReplyFromNext(
      app,
      stateKey,
      stateFile,
      next,
      '这道题的状态对不上，先换一张卡片：',
      'answer',
      '📝 下一题',
    );
  }
  const next = await cardNextQuestion(app, stateFile, stateKey, { advance: true });
  const reply = cardReplyFromNext(
    app, stateKey, stateFile, next,
    formatFeedback(answer, { qid: resolved.qid, letter: 'ABCD'[choice - 1] }),
    'answer', '📝 下一题',
  );
  reply.handle = app.questionHandles.get(stateKey) || null;
  if (requestHandle) writeGradeCache(app, stateKey, resolved.qid, resolved.nonce, reply);
  return reply;
}

/** 当前正在做的那道题再发一张卡片（explain / 自定义提问后用，不消耗题目）。 */
async function currentQuestionCard(app, stateKey, stateFile) {
  const state = readStateJson(stateFile);
  if (!state || !state.issued_qid) return null;
  let step = null;
  try {
    step = await engineNext(app, stateFile, false);
  } catch {
    return null;
  }
  if (
    step &&
    step.kind === 'question' &&
    step.decision &&
    step.decision.reason === 'resume' &&
    isCardQuestion(step.question)
  ) {
    app.issuedKinds.set(stateKey, {
      qid: String(step.question.id || ''),
      kind: step.question.kind || 'choice',
    });
    rememberQuestionHandle(app, stateKey, step.question);
    return buildQuestionCard(app, stateKey, stateFile, step.question);
  }
  return null;
}

/** 指定题（默认当前 issued 题）的 engine explain 原始输出（含 card 对象），取不到返回 null。 */
async function explainCardObject(app, stateFile, qidOverride = '') {
  const state = readStateJson(stateFile) || {};
  const qid = typeof qidOverride === 'string' && qidOverride !== ''
    ? qidOverride
    : (typeof state.issued_qid === 'string' && state.issued_qid !== '' ? state.issued_qid : '');
  if (qid === '') return null;
  try {
    const output = await runEngine(app, ['explain', '--state', stateFile, '--qid', qid]);
    return output && output.card && typeof output.card === 'object' ? output.card : null;
  } catch {
    return null;
  }
}

/**
 * 「不懂/讲讲」：输出知识卡（不判卷、不换题）。
 * @param qidOverride - 题目 tag 指的题号；空串 = 当前 issued 题（#297）。
 */
async function cardExplainFlow(app, stateKey, stateFile, qidOverride = '') {
  if (app.cardsMode === 'learn') {
    /* learn_card：知识卡也走真卡片（engine 的 card 对象原样透传），content 留空。 */
    const card = await explainCardObject(app, stateFile, qidOverride);
    if (card) {
      return { kind: 'explain', text: '', toolCall: buildLearnCardToolCall('knowledge', card) };
    }
    const explain = await explainReply(app, stateFile, qidOverride);
    return { kind: 'explain', text: explain.text, toolCall: null };
  }
  /* legacy ask 模式：知识卡文本 + 同一道题再发一张点选卡片。 */
  const explain = await explainReply(app, stateFile, qidOverride);
  const toolCall = await currentQuestionCard(app, stateKey, stateFile);
  return { kind: 'explain', text: explain.text, toolCall };
}

/** 处理「上一张卡片被用户点了」的 tool 结果：本地判卷 + 下一张卡片。 */
async function cardAnswerFromToolFlow(app, stateKey, stateFile, cardAnswer) {
  const cacheKey = cardAnswer.toolCallId;
  const cachedReply = app.cardReplies.get(cacheKey);
  if (cachedReply) return cachedReply; // 幂等：同一 tool_call_id 重试不重复判分

  const state = readStateJson(stateFile);
  const pending = app.pendingCards.get(cacheKey) || null;
  let qid = pending ? pending.qid : state && state.issued_qid ? String(state.issued_qid) : '';
  let options = pending ? pending.options : null;
  if (!pending && qid && !options) {
    // 服务重启 / 内存丢失：用引擎 resume「当前发出的题」（不推进）补出选项。
    // 只认 reason=resume 的题，避免把引擎顺手新发的题当成本次卡片。
    let step = null;
    try {
      step = await engineNext(app, stateFile, false);
    } catch {
      step = null;
    }
    if (
      step &&
      step.kind === 'question' &&
      step.decision &&
      step.decision.reason === 'resume' &&
      isCardQuestion(step.question)
    ) {
      options = step.question.options;
      qid = String(step.question.id || qid);
      app.issuedKinds.set(stateKey, {
        qid,
        kind: step.question.kind || 'choice',
      });
      rememberQuestionHandle(app, stateKey, step.question);
    }
  }
  if (!qid) {
    const guidance = {
      kind: 'card-miss',
      text: '这张卡片对应的题目已经找不到了。回我「开始做题」重新发一张吧。',
      toolCall: null,
    };
    rememberCardReply(app, cacheKey, guidance);
    return guidance;
  }
  /* I2：点击路径同样校验「屏幕上的卡」= engine 当前 issued 题；对不上不记分。 */
  const resolved = await resolveGradeTarget(app, stateKey, stateFile, null);
  if (!resolved.ok || resolved.qid !== qid) {
    const staleReply = await staleOrResetReply(app, stateKey, stateFile, resolved, true);
    rememberCardReply(app, cacheKey, staleReply);
    return staleReply;
  }

  const choiceIndex = resolveCardChoice(options || [], cardAnswer.selected, cardAnswer.custom);
  if (choiceIndex < 1) {
    if (cardAnswer.custom.trim() !== '') {
      // custom 不是字母 ⇒ 当作用户提问/吐槽：本地 explain 知识卡 + 原题卡片再来一张
      const explain = await explainReply(app, stateFile);
      const toolCall = await currentQuestionCard(app, stateKey, stateFile);
      const reply = {
        kind: 'card-explain',
        text: `你问的是：「${cardAnswer.custom.trim().slice(0, 200)}」\n\n${explain.text}`,
        toolCall,
      };
      rememberCardReply(app, cacheKey, reply);
      return reply;
    }
    const guidance = {
      kind: 'card-miss',
      text: '没认出这次选择的选项（可能题库刚换了一题）。回我「开始做题」重新发一张卡片吧。',
      toolCall: null,
    };
    rememberCardReply(app, cacheKey, guidance);
    return guidance;
  }

  let answer = null;
  try {
    answer = await runEngine(app, [
      'answer',
      '--state',
      stateFile,
      '--qid',
      qid,
      '--choice',
      String(choiceIndex),
    ]);
  } catch {
    const next = await cardNextQuestion(app, stateFile, stateKey, { advance: true });
    const reply = cardReplyFromNext(
      app,
      stateKey,
      stateFile,
      next,
      '这道题的状态对不上，先换一张卡片：',
      'answer',
      '📝 下一题',
    );
    rememberCardReply(app, cacheKey, reply);
    return reply;
  }
  const next = await cardNextQuestion(app, stateFile, stateKey, { advance: true });
  const reply = cardReplyFromNext(
    app,
    stateKey,
    stateFile,
    next,
    formatFeedback(answer, { qid, letter: 'ABCD'[choiceIndex - 1] }),
    'answer',
    '📝 下一题',
  );
  app.pendingCards.delete(cacheKey); // 这张卡已消费
  rememberCardReply(app, cacheKey, reply);
  return reply;
}

/** 记下最近发出的题目对象（回看用；引擎状态里的 last_decision 在校准阶段没有 continuity）。
 *  `path` 也一并留着：#284 的兜底恢复卡要重发「同一张卡」，带进度路径才不丢档位。 */
function rememberRecentQuestion(app, stateKey, question, position, pathInfo = null) {
  if (!question || typeof question.id !== 'string' || question.id === '') return;
  const list = app.recentQuestions.get(stateKey) || [];
  const last = list[list.length - 1];
  if (!last || last.qid !== question.id) {
    list.push({ qid: question.id, question, position: position || null, path: pathInfo || null, at: Date.now() });
    if (list.length > 16) list.splice(0, list.length - 16);
    app.recentQuestions.set(stateKey, list);
  }
}

/** 懒加载静态题库（回看卡用；不额外起一次 engine）。 */
function questionBankOf(app) {
  if (app.questionBank !== undefined) return app.questionBank;
  try {
    const dataDir = typeof process.env.SK_KNOWLEDGE_DIR === 'string' && process.env.SK_KNOWLEDGE_DIR !== ''
      ? process.env.SK_KNOWLEDGE_DIR
      : path.join(app.repoRoot, 'courses', 'set-theory', 'knowledge', 'data');
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'questions.json'), 'utf8'));
    const byId = new Map();
    for (const question of Array.isArray(raw) ? raw : raw.questions || []) {
      if (question && typeof question.id === 'string') byId.set(question.id, question);
    }
    app.questionBank = { byId };
  } catch {
    app.questionBank = null;
  }
  return app.questionBank;
}

/**
 * 「上一题 / 回看刚才那题」：只读回顾，不判分、不推进 issued、不写 history。
 * 优先用 engine 的 last_decision.probe.continuity.prevQid（当前题之前的题），
 * 再退化为内存里的最近发题栈，最后退化为最近一条 history 的 qid。
 */
async function cardReviewFlow(app, stateKey, stateFile) {
  const state = readStateJson(stateFile) || {};
  const issued = typeof state.issued_qid === 'string' ? state.issued_qid : '';
  const continuity = state.last_decision && state.last_decision.probe
    && state.last_decision.probe.continuity && typeof state.last_decision.probe.continuity === 'object'
    ? state.last_decision.probe.continuity
    : null;
  const recent = app.recentQuestions.get(stateKey) || [];
  const recentOf = (qid) => {
    if (typeof qid !== 'string' || qid === '') return null;
    for (let index = recent.length - 1; index >= 0; index -= 1) {
      if (recent[index].qid === qid) return recent[index];
    }
    return null;
  };
  const bank = questionBankOf(app);
  const fromBank = (qid) => (bank !== null && typeof qid === 'string' && qid !== ''
    ? bank.byId.get(qid)
    : undefined);

  let qid = continuity && typeof continuity.prevQid === 'string' ? continuity.prevQid : '';
  let stacked = recentOf(qid);
  let question = stacked !== null ? stacked.question : fromBank(qid);

  if (!question) {
    /* 没有 continuity（校准/自适应出题），或它指向的题已不在内存栈。 */
    for (let index = recent.length - 1; index >= 0; index -= 1) {
      const entry = recent[index];
      if (entry.qid !== issued) {
        qid = entry.qid;
        stacked = entry;
        question = entry.question;
        break;
      }
    }
  }
  if (!question) {
    const history = Array.isArray(state.history) ? state.history : [];
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const candidate = history[index] && typeof history[index].qid === 'string' ? history[index].qid : '';
      if (candidate === '' || candidate === issued) continue;
      stacked = recentOf(candidate);
      question = stacked !== null ? stacked.question : fromBank(candidate);
      if (question) { qid = candidate; break; }
    }
  }
  if (!question) {
    return { kind: 'review', text: '还没有可以回看的题；先做题吧。', toolCall: null };
  }

  const toolCall = buildLearnQuestionCard(question, null);
  let args = null;
  try { args = JSON.parse(toolCall.function.arguments); } catch { args = null; }
  if (args !== null && args.payload && typeof args.payload === 'object') {
    args.payload.review = true;
    if (Number.isInteger(question.answer) && question.answer >= 1 && question.answer <= 4) {
      args.payload.correctKey = 'ABCD'[question.answer - 1];
    }
    if (typeof question.why === 'string' && question.why !== '') args.payload.why = question.why;
    if (typeof question.source === 'string' && question.source !== '') args.payload.source = question.source;
    toolCall.function.arguments = JSON.stringify(args);
  }
  return {
    kind: 'review',
    text: '回看上一题（不计分、不推进）：',
    toolCall,
  };
}

/** #357 A: attach the routing intent metadata to one fast reply (`quiz_meta`). */
function withIntentMeta(reply, fast) {
  if (reply === null || typeof reply !== 'object') return reply;
  if (fast === null || typeof fast !== 'object' || typeof fast.intent !== 'string' || fast.intent === '') return reply;
  const meta = reply.meta !== null && typeof reply.meta === 'object' ? reply.meta : {};
  const existingIntent = typeof meta.intent === 'string' && meta.intent !== '' ? meta.intent : '';
  const action = typeof fast.action === 'string' && fast.action !== ''
    ? fast.action
    : (typeof meta.action === 'string' ? meta.action : undefined);
  reply.meta = Object.assign({}, meta, {
    /* Keep the flow's more specific intent (e.g. `confirm` / `literal-step`) when it
     * already set one; otherwise record the routing intent as a string. */
    intent: existingIntent !== '' ? existingIntent : fast.intent,
    ...(action !== undefined ? { action } : {}),
    /* #366: a flow-specific `reason` (e.g. plan-execute `not-ready`) wins over the
     * routing reason; otherwise keep the historical routing reason. */
    reason: typeof meta.reason === 'string' && meta.reason !== ''
      ? meta.reason
      : (typeof fast.reason === 'string' ? fast.reason : ''),
    confidence: 'high',
  });
  return reply;
}

async function cardFastReply(app, fingerprint, fast, requestHandle = null) {
  const stateKey = stateKeyOf(app, fingerprint);
  const stateFile = stateFileOf(app, fingerprint);
  /* #299：证明题卡片动作（状态全在引擎；翻译由 host 注入的 translator 完成） */
  if (PROOF_ACTION_TYPES.includes(fast.type)) return withIntentMeta(await app.proofFlow.handle(stateFile, fast), fast);
  if (fast.type === 'explain') return cardExplainFlow(app, stateKey, stateFile, fast.qid || '');
  if (fast.type === 'map') return cardMapFlow(app, stateKey, stateFile);
  if (fast.type === 'next') {
    return withIntentMeta(
      await cardNextFlow(app, stateKey, stateFile, fast.noLesson === true, fast.forceNext === true, fast),
      fast,
    );
  }
  if (fast.type === 'back') return cardReviewFlow(app, stateKey, stateFile);
  if (fast.type === 'code-next') return codeNextFlow(app, stateKey, stateFile, true);
  if (fast.type === 'code-skip') return codeSkipFlow(app, stateFile);
  return cardAnswerByLetterFlow(app, stateKey, stateFile, fast.letter, requestHandle,
    typeof fast.qid === 'string' ? fast.qid : '');
}

/** 「我会了 / 太简单」：把这个知识点标记为已会，直接换下一个知识点。 */
async function skipFlow(app, stateFile, fingerprint) {
  let skipped = '';
  try {
    const result = await runEngine(app, ['skip-kp', '--state', stateFile]);
    skipped = typeof result.skipped === 'string' ? result.skipped : '';
  } catch {
    skipped = '';
  }
  const blocks = await nextBlocks(app, stateFile, fingerprint, { advance: true, heading: '' });
  const lead = skipped !== '' ? '好，`' + skipped + '` 记为已掌握，换下一个知识点：' : '好，换下一个知识点：';
  return { kind: 'skip', text: [lead, '', ...blocks].join('\n') };
}

async function fastReply(app, fingerprint, fast, rawText, requestHandle = null) {
  const stateFile = stateFileOf(app, fingerprint);
  if (fast !== null && PROOF_ACTION_TYPES.includes(fast.type)) {
    return withIntentMeta(await app.proofFlow.handle(stateFile, fast), fast);
  }
  if (fast === null) {
    /* 不是命令也不是字母：若当前是开放题，这段文字就是它的回答 —— 本地 rubric 判分，
     * 绝不再把这轮交给慢模型（否则模型会自己「编」下一题，displayed ≠ issued）。 */
    const answered = await openAnswerFlow(app, fingerprint, stateFile, String(rawText || ''));
    if (answered !== null) return answered;
  }
  if (fast.type === 'next') {
    const blocks = await nextBlocks(app, stateFile, fingerprint, {
      advance: fs.existsSync(stateFile),
      heading: '',
      noLesson: fast.noLesson === true,
    });
    return { kind: 'next', text: blocks.join('\n\n') };
  }
  if (fast.type === 'back') {
    return cardReviewFlow(app, stateKeyOf(app, fingerprint), stateFileOf(app, fingerprint));
  }
  if (fast.type === 'skip') return skipFlow(app, stateFile, fingerprint);
  if (fast.type === 'map') return mapReply(app, stateFile);
  if (fast.type === 'explain') return explainReply(app, stateFile, fast.qid || '');
  if (fast.type === 'code-next') {
    const reply = await codeNextFlow(app, stateKeyOf(app, fingerprint), stateFile, false);
    return { kind: 'code', text: reply.text };
  }
  if (fast.type === 'code-skip') return codeSkipFlow(app, stateFile);
  return answerFlow(app, fingerprint, stateFile, fast.letter, requestHandle,
    typeof fast.qid === 'string' ? fast.qid : '');
}

/**
 * 题卡左上角编号的 tag（#297）：点击插入的是引用块，模型看到的消息首行是
 * `> <题号>`（可带 `· 题面`，见 #297 的题面 tag）。这里把 tag 行剥掉、
 * 留下 anchor，让分类只看学习者自己写的那部分。
 * @param text - 用户消息原文。
 * @returns `{ qid, rest }`；不是题目 tag ⇒ null。`rest` 是 tag 之后的正文本。
 */
export function parseQuestionTag(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.replace(/^\s+/, '');
  const breakAt = trimmed.indexOf('\n');
  const firstLine = breakAt === -1 ? trimmed : trimmed.slice(0, breakAt);
  const rest = breakAt === -1 ? '' : trimmed.slice(breakAt + 1).trim();
  const match = /^>\s*([A-Za-z0-9][A-Za-z0-9._\/-]*)\s*(?:·\s*题面)?\s*$/.exec(firstLine);
  if (match === null) return null;
  return { qid: match[1], rest };
}

/**
 * Map one state-aware intent (#357 A) to the `fast` action object the flows
 * understand. Only the closed whitelist in `proof-intent.mjs` reaches here.
 */
function fastFromIntent(intent, lastUserText, facts) {
  const normalized = normalizeUserText(lastUserText);
  const wantsQuestion = /下一题|下一道|换一题|换一道|再来一题|再来一道|继续做题|继续练习|继续答题|接着做题|继续做|继续练/.test(normalized);
  const base = { intent: intent.kind, reason: intent.reason || '' };
  if (typeof intent.action === 'string' && intent.action !== '') base.action = intent.action;
  switch (intent.kind) {
    case 'continue':
      return { type: 'next', noLesson: wantsQuestion, forceNext: false, ...base };
    case 'next-choice':
    case 'exit-proof':
      return { type: 'next', noLesson: true, noProof: true, forceNext: false, ...base };
    case 'force-next-choice':
      return { type: 'next', noLesson: true, noProof: true, forceNext: true, ...base };
    case 'proof-swap':
      return { type: 'proof-next', proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '', swap: true, ...base };
    case 'resume-proof':
      return { type: 'proof-resume', proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '', ...base };
    case 'proof-hint':
      return { type: 'proof-hint', proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '', ...base };
    case 'consult':
      return { type: 'proof-consult', proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '', kind: intent.action || 'next', ...base };
    case 'rewind':
      return {
        type: 'proof-rewind',
        proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '',
        ...(Number.isInteger(intent.stage) ? { stage: intent.stage } : {}),
        ...base,
      };
    case 'reopen':
      return {
        type: 'proof-reopen',
        proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '',
        ...(Number.isInteger(intent.stage) ? { stage: intent.stage } : {}),
        ...base,
      };
    case 'reset':
      return {
        type: 'proof-rewind',
        proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '',
        stage: 0,
        confirm: true,
        resetMode: intent.action || '',
        ...base,
      };
    case 'plan-execute':
      return { type: 'proof-plan-execute', proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '', ...base };
    case 'plan-cancel':
      return { type: 'proof-plan-cancel', proofId: facts && typeof facts.proofId === 'string' ? facts.proofId : '', ...base };
    default:
      return null;
  }
}

/**
 * Classify one user turn for the fast path (#299/#315/#316/#357).
 *
 * @param model - request model; only `quiz-auto` takes the fast path.
 * @param lastUserText - raw user text.
 * @param facts - optional `factsOfState(state)` snapshot (#357 A). When given,
 *   a closed whitelist of state-aware commands (继续做题 / 下一题 / 换一题 /
 *   回到证明 / 提示 / 下一步 / 检查 / 为什么错 / 撤销 / 撤销闭合 / 重来 /
 *   确认 ...) is routed by `classifyIntent`; everything else falls through to
 *   the legacy classifier (letters, question tags, 开始做题, explain, ...).
 *   Omitted/`null` keeps the historical tag-only behavior (Host `hasPriorStart`,
 *   `sokonanoda_fast_think explain`, unit tests).
 */
export function classifyFast(model, lastUserText, facts = null) {
  if (typeof lastUserText !== 'string') return null;
  if (model && model !== QUIZ_MODEL) return null; // 其它 model 一律直连转发
  /* #299：证明题只认**卡片显式动作**（`> <id> · 提交这一步` 等）和显式「证明题」命令；
   * 普通自然语言永远落到 null（交主模型），不猜意图、不全局拦截。
   * #357：显式 tag 优先于自然语言意图（tag 是协议，不是猜测）。 */
  const proofFast = classifyProofFast(model, lastUserText);
  if (proofFast !== null) return proofFast;
  if (facts !== null && typeof facts === 'object') {
    const intent = classifyIntent(lastUserText, facts);
    if (intent.kind !== 'chat') {
      const mapped = fastFromIntent(intent, lastUserText, facts);
      if (mapped !== null) return mapped;
    }
  }
  const tag = parseQuestionTag(lastUserText);
  const body = tag !== null ? tag.rest : lastUserText;
  /* 只发了 tag（点编号后直接发送）：按「讲讲这道题」处理，anchor = 那道题。 */
  if (tag !== null && body === '') return { type: 'explain', qid: tag.qid };
  /* #361：`> <题号>` + 换行 + 手打「转证明」= 题卡【转证明】按钮（`> <题号> · 转证明题`）：
   * 走同一个 `proof-switch`（fromQid 取消息里的题号，不取当前题），不再落到慢模型。 */
  if (tag !== null && TO_PROOF_NL_RE.test(normalizeUserText(body))) {
    return { type: 'proof-switch', fromQid: tag.qid };
  }
  const choice = parseChoiceLetter(body);
  /* #359：消息带题目 tag（`> <题号>`，客户端点选项时自动带上）⇒ 把 tag 的题号一起交给
   * 判分流程校验：旧卡/排队时带着旧题号 ⇒ 不记到当前题。手打裸字母无 tag ⇒ 沿用当前题。 */
  if (choice >= 1) {
    return {
      type: 'answer',
      letter: 'ABCD'[choice - 1],
      index: choice,
      ...(tag !== null ? { qid: tag.qid } : {}),
    };
  }
  const normalized = normalizeUserText(body);
  if (START_RE.test(normalized)) {
    /* 「下一题 / 换一题 / 继续做题…」= 我就要题：跳过教学环节与 primer 卡；
     * 「开始做题 / 继续」= 允许先上课（教学环节是设计的一部分）。
     * #316：「继续做题 / 继续练习 / 继续答题 / 接着做题 / 继续做 / 继续练」也明确是「我就要题」。 */
    const wantsQuestion = /下一题|下一道|换一题|换一道|再来一题|再来一道|继续做题|继续练习|继续答题|接着做题|继续做|继续练/.test(normalized);
    /* 「换一题 / 再来一题」= 明确放弃当前题；普通「下一题 / 继续」在当前题
     * 还没作答时只重发当前题（见 cardNextFlow）。 */
    const forceNext = /换一题|换一道|再来一题|再来一道/.test(normalized);
    return { type: 'next', noLesson: wantsQuestion, forceNext };
  }
  if (BACK_RE.test(normalized)) return { type: 'back' };
  if (CODE_CMD_RE.test(normalized)) return { type: 'code-next' };
  if (CODE_SKIP_RE.test(normalized)) return { type: 'code-skip' };
  if (SKIP_RE.test(normalized)) return { type: 'skip' };
  if (MAP_RE.test(normalized)) return { type: 'map' };
  if (EXPLAIN_RE.test(normalized)) return tag !== null ? { type: 'explain', qid: tag.qid } : { type: 'explain' };
  return null;
}

// ───────────────────────── OpenAI 兼容响应（快路径） ─────────────────────────
function splitForStream(text, maxChars = 160) {
  const raw = String(text);
  if (!raw) return [''];
  const pieces = [];
  for (let offset = 0; offset < raw.length; offset += maxChars) {
    pieces.push(raw.slice(offset, offset + maxChars));
  }
  return pieces;
}

function fastCompletionJson(text, promptChars, toolCall = null, emptyToolCalls = false, meta = null) {
  const content = text == null ? '' : String(text);
  const promptTokens = estimateTokens(promptChars);
  const completionTokens = estimateTokens(content.length);
  const message = { role: 'assistant', content };
  if (toolCall) message.tool_calls = [toolCall];
  else if (emptyToolCalls) message.tool_calls = [];
  const completion = {
    id: completionId(),
    object: 'chat.completion',
    created: epochSeconds(),
    model: QUIZ_MODEL,
    choices: [
      {
        index: 0,
        message,
        // OpenAI 规定：带 tool_calls 时 finish_reason 必须是 tool_calls（不能混 stop）
        finish_reason: toolCall ? 'tool_calls' : 'stop',
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
    },
  };
  /* #353：快路径回复的可选结构化元数据（如 proof 卡的 {outcome, stage, attempts}）原样放
   * 在非标准顶层字段 `quiz_meta`，供 Host 记日志；没有 meta 的回复字段集合不变。 */
  if (meta !== null && typeof meta === 'object') completion.quiz_meta = meta;
  return completion;
}

function writeFastStream(res, text, includeUsage = false, promptChars = 0, toolCall = null, extraHeaders = {}) {
  const id = completionId();
  const created = epochSeconds();
  const chunk = (delta, finishReason = null) => ({
    id,
    object: 'chat.completion.chunk',
    created,
    model: QUIZ_MODEL,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'x-quiz-proxy-path': 'fast',
    ...extraHeaders,
  });
  res.write(`data: ${JSON.stringify(chunk({ role: 'assistant' }))}\n\n`);
  const content = text == null ? '' : String(text);
  for (const piece of splitForStream(content)) {
    if (piece === '') continue;
    res.write(`data: ${JSON.stringify(chunk({ content: piece }))}\n\n`);
  }
  if (toolCall) {
    // 整段 arguments 一次发（OpenAI 允许，pi-ai 会拼接后 JSON.parse）
    res.write(
      `data: ${JSON.stringify(
        chunk({
          tool_calls: [
            {
              index: 0,
              id: toolCall.id,
              type: 'function',
              function: {
                name: toolCall.function.name,
                arguments: toolCall.function.arguments,
              },
            },
          ],
        }),
      )}\n\n`,
    );
  }
  res.write(`data: ${JSON.stringify(chunk({}, toolCall ? 'tool_calls' : 'stop'))}\n\n`);
  if (includeUsage) {
    const promptTokens = estimateTokens(promptChars);
    const completionTokens = estimateTokens(content.length);
    res.write(
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model: QUIZ_MODEL,
        choices: [],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        },
      })}\n\n`,
    );
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

/**
 * 统一发送快路径回复（JSON / SSE），并带上 I2 的 `x-quiz-qid` / `x-quiz-nonce` 句柄头
 * （对用户不可见；DSH 会忽略，但测试与排障可以据此确认「屏幕上是哪道题」）。
 */
function emitFastReply(res, app, reply, options = {}) {
  const { stream = false, includeUsage = false, promptChars = 0, handle = null, headers = {} } = options;
  const extra = {
    'x-quiz-proxy-path': 'fast',
    ...questionHandleHeaders(handle),
    ...(reply.stale ? { 'x-quiz-stale': '1' } : {}),
    ...headers,
  };
  if (stream) {
    writeFastStream(res, reply.text, includeUsage, promptChars, reply.toolCall, extra);
  } else {
    sendJson(
      res,
      200,
      fastCompletionJson(reply.text, promptChars, reply.toolCall, reply.emptyToolCalls === true,
        reply.meta !== null && typeof reply.meta === 'object' ? reply.meta : null),
      extra,
    );
  }
}

// ───────────────────────── 慢路径（转发 opencode-go） ─────────────────────────
function mapModel(model, app) {
  if (!model || model === QUIZ_MODEL) return app.upstreamModel;
  return model;
}

/** 慢路径需要把 opencode 的路由头带过去（否则上游 400：missing x-opencode-session）。 */
function forwardableHeaders(incomingHeaders, app) {
  const forwarded = {};
  for (const [name, value] of Object.entries(incomingHeaders || {})) {
    if (typeof value === 'string' && name.toLowerCase().startsWith('x-opencode-')) {
      forwarded[name] = value;
    }
  }
  const session = app.opencodeSession;
  if (session) {
    const existing = Object.keys(forwarded).find((name) => name.toLowerCase() === 'x-opencode-session');
    if (!existing) forwarded['x-opencode-session'] = session;
  }
  return forwarded;
}

async function forwardSlow(res, app, body, stream, startedAt, incomingHeaders, guard = null) {
  if (!app.apiKey) {
    sendJson(
      res,
      500,
      errorPayload(
        500,
        '缺少 ' + API_KEY_NAME + '（环境变量或 ~/.dsh/.credentials.yaml）',
        'server_error',
        'missing_api_key',
      ),
    );
    return;
  }
  const outbound = { ...body, model: mapModel(body.model, app) };
  const controller = new AbortController();
  /* 上游默认不限时（0）；显式正数才给流/请求加 abort 上限。 */
  const timer = app.upstreamTimeoutMs > 0 ? setTimeout(() => controller.abort(), app.upstreamTimeoutMs) : null;
  let upstreamRes;
  try {
    upstreamRes = await fetch(app.upstream, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + app.apiKey,
        ...forwardableHeaders(incomingHeaders, app),
      },
      body: JSON.stringify(outbound),
      signal: controller.signal,
    });
  } catch (error) {
    if (timer !== null) clearTimeout(timer);
    const aborted = error && (error.name === 'AbortError' || error.code === 'ABORT_ERR');
    const status = aborted ? 504 : 502;
    app.log(
      `slow error fp=? ${aborted ? 'timeout' : 'network'} status=${status} ${Date.now() - startedAt}ms`,
    );
    sendJson(
      res,
      status,
      errorPayload(
        status,
        aborted
          ? `上游超时（${app.upstreamTimeoutMs}ms）`
          : '上游不可达：' + String((error && error.message) || error),
        'upstream_error',
        aborted ? 'upstream_timeout' : 'upstream_unreachable',
      ),
    );
    return;
  }

  if (!upstreamRes.ok) {
    if (timer !== null) clearTimeout(timer);
    let message = '';
    try {
      message = await upstreamRes.text();
    } catch {
      message = '';
    }
    let shortMessage = message.slice(0, 500);
    try {
      const parsed = JSON.parse(message);
      if (parsed && parsed.error) {
        shortMessage = String(parsed.error.message || parsed.error).slice(0, 500);
      }
    } catch {
      /* 非 JSON 错误体，保留原文前 500 字 */
    }
    app.log(
      `slow upstream-status=${upstreamRes.status} ${Date.now() - startedAt}ms model=${outbound.model}`,
    );
    sendJson(
      res,
      upstreamRes.status,
      errorPayload(
        upstreamRes.status,
        `上游 opencode-go 返回 ${upstreamRes.status}：${shortMessage}`,
        'upstream_error',
        'upstream_http_' + upstreamRes.status,
      ),
    );
    return;
  }

  if (!stream) {
    let text = '';
    try {
      text = await upstreamRes.text();
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    /* I4：有未答选择题时，慢回复若自己出了「题干 + A/B/C/D 选项」⇒ 整段丢弃，改回引擎题。 */
    if (guard && looksLikeModelQuestion(upstreamTextOfJson(text))) {
      app.log(
        `guard:model-question mode=json qid=${String((guard.question || {}).id || '')} bytes=${Buffer.byteLength(text)}`,
      );
      const guardedReply = buildGuardedQuestionReply(app, guard);
      emitFastReply(res, app, guardedReply, {
        stream: false,
        promptChars: 0,
        handle: guardedReply.handle,
        headers: { 'x-quiz-guard': 'model-question' },
      });
      return;
    }
    const bodyBuffer = Buffer.from(text, 'utf8');
    app.log(
      `slow json bytes=${bodyBuffer.length} model=${outbound.model} ${Date.now() - startedAt}ms`,
    );
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(bodyBuffer.length),
      'x-quiz-proxy-path': 'slow',
    });
    res.end(bodyBuffer);
    return;
  }

  // 流式。
  const reader = upstreamRes.body.getReader();
  if (guard) {
    /* I4：有未答选择题时先缓冲整段上游 SSR 回复（模型若自己出题，整段丢弃换引擎题）。
     * 代价：这一轮慢回复不再边生成边显示（正确性优先，且只在有未答题时生效）。 */
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
        reader.cancel().catch(() => {});
      }
    });
    const collected = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        collected.push(Buffer.from(value));
      }
    } catch {
      /* 上游流异常：按空处理，下面照常判定 */
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    const buffered = Buffer.concat(collected);
    const upstreamText = upstreamTextOfSse(buffered.toString('utf8'));
    if (looksLikeModelQuestion(upstreamText)) {
      app.log(
        `guard:model-question mode=sse qid=${String((guard.question || {}).id || '')} bytes=${buffered.length}`,
      );
      const guardedReply = buildGuardedQuestionReply(app, guard);
      emitFastReply(res, app, guardedReply, {
        stream: true,
        promptChars: 0,
        handle: guardedReply.handle,
        headers: { 'x-quiz-guard': 'model-question' },
      });
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-quiz-proxy-path': 'slow',
    });
    res.write(buffered);
    res.end();
    app.log(
      `slow stream bytes=${buffered.length} model=${outbound.model} guard-pass ${Date.now() - startedAt}ms`,
    );
    return;
  }

  // 无守卫：逐块透传（保持 SSE 顺序与 [DONE]）。
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'x-quiz-proxy-path': 'slow',
  });
  let bytes = 0;
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientGone = true;
      controller.abort();
      reader.cancel().catch(() => {});
    }
  });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.writableEnded) break;
      bytes += value.length;
      res.write(Buffer.from(value));
    }
  } catch {
    /* 客户端断开 / 上游流异常：直接收尾 */
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (!res.writableEnded) res.end();
    app.log(
      `slow stream bytes=${bytes} model=${outbound.model} ${clientGone ? 'client-gone ' : ''}${Date.now() - startedAt}ms`,
    );
  }
}

// ───────────────────────── 路由 ─────────────────────────
function modelsPayload() {
  return {
    object: 'list',
    data: [
      { id: QUIZ_MODEL, object: 'model', created: 0, owned_by: 'local-quiz' },
      { id: SLOW_MODEL, object: 'model', created: 0, owned_by: 'opencode-go' },
    ],
  };
}

async function handleChat(req, res, app) {
  const startedAt = Date.now();
  let raw;
  try {
    raw = await readBody(req, app.maxBodyBytes);
  } catch (error) {
    if (error && error.code === 'too_large') {
      sendJson(
        res,
        413,
        errorPayload(
          413,
          `请求体超过上限（${app.maxBodyBytes} 字节）`,
          'invalid_request_error',
          'body_too_large',
        ),
        { connection: 'close' },
      );
      return;
    }
    sendJson(res, 400, errorPayload(400, '读取请求体失败：' + String(error && error.message), 'invalid_request_error', 'body_read_error'));
    return;
  }

  let body;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    sendJson(res, 400, errorPayload(400, '请求体不是合法 JSON', 'invalid_request_error', 'invalid_json'));
    return;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendJson(res, 400, errorPayload(400, '请求体必须是 JSON 对象', 'invalid_request_error', 'invalid_body'));
    return;
  }
  if (!Array.isArray(body.messages)) {
    sendJson(res, 400, errorPayload(400, 'messages 必须是数组', 'invalid_request_error', 'invalid_messages'));
    return;
  }

  const stream = body.stream === true;
  const model = typeof body.model === 'string' ? body.model : '';
  const messages = body.messages;
  /* I2：客户端可回显句柄（响应头 x-quiz-qid/x-quiz-nonce 原样带回即可）。 */
  const requestHandle = extractRequestHandle(req, body);
  /* DSH 会在工具结果之后追加 runtime-context 用户消息（<system-reminder> 等），
   * 所以「最后一条」不能直接取 messages[末尾]：跳过这些注入再看。 */
  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  const endsWithTool = endsWithToolResult(messages);
  const quizModel = isQuizModel(model);
  const cardsMode = app.cardsMode;
  const learnToolDeclared = cardsMode === 'learn' && hasLearnCardTool(body.tools);
  const askToolDeclared = cardsMode === 'ask' && hasAskUserQuestionTool(body.tools);
  // ① learn_card 的执行回显（纯展示工具）：按 tool_call_id 认领，回空 assistant + stop
  const learnCardEcho =
    quizModel && endsWithTool && cardsMode === 'learn' && isLearnCardToolResult(messages);
  // ② legacy ask 卡片结果（quiz- 前缀 id）→ 本地判卷 + 下一张卡片
  const cardAnswer =
    quizModel && endsWithTool && cardsMode === 'ask' ? lastQuizCardAnswer(messages) : null;
  // ③ 卡片模式：请求 tools 里声明了对应卡片工具（learn_card / ask_user_question）
  const cardMode =
    app.cardsEnabled &&
    quizModel &&
    !endsWithTool &&
    (learnToolDeclared || askToolDeclared) &&
    cardCallsAllowed(body, cardsMode === 'learn' ? LEARN_CARD_TOOL_NAME : ASK_TOOL_NAME);
  const conversation = extractConversation(messages);
  /* #357 A：服务侧也按同一份引擎状态做状态感知路由（与 Host decideFast 共用
   * `proof-intent.mjs`）；state 读不到时 facts 为空，等价于旧行为。 */
  let fast = null;
  if (!endsWithTool && (!model || model === QUIZ_MODEL)) {
    const classifyFingerprint = fingerprintOf(messages);
    const classifyFacts = factsOfState(readStateJson(stateFileOf(app, classifyFingerprint)));
    fast = classifyFast(model, conversation.lastUserText, classifyFacts);
  } else if (!endsWithTool) {
    fast = classifyFast(model, conversation.lastUserText);
  }
  /* #299：证明题翻译要走到 Host 的辅助模型调用 —— 路由由 Host 随请求带过来，
   * 这里只转交给 proof flow（proof flow 自己不知道 LLM 从哪来）。 */
  if (fast !== null && PROOF_ACTION_TYPES.includes(fast.type)) {
    if (body.proofRoute !== null && typeof body.proofRoute === 'object') fast.proofRoute = body.proofRoute;
    if (typeof body.proofSessionId === 'string') fast.proofSessionId = body.proofSessionId;
  }
  const includeUsage = Boolean(body.stream_options && body.stream_options.include_usage);
  const preview = String(conversation.lastUserText || '').replace(/\s+/g, ' ').slice(0, 60);
  const route = learnCardEcho
    ? 'card:echo'
    : cardAnswer
      ? 'card:answer'
      : fast
        ? (cardMode ? 'card:' : 'fast:') + fast.type
        : 'slow';
  const toolCount = Array.isArray(body.tools) ? body.tools.length : 0;
  app.log(
    `route=${route} model=${model || '?'} tools=${toolCount} cards=${cardsMode} learn=${learnToolDeclared ? 1 : 0} ask=${askToolDeclared ? 1 : 0} lastUser="${preview}"`,
  );

  const sendFastReply = async (fingerprint, reply, kindTag, handleBefore = null) => {
    const stateKey = stateKeyOf(app, fingerprint);
    const currentHandle = app.questionHandles.get(stateKey) || null;
    /* 这一轮发过新题（issueId 变了）才带句柄头；没发题（map/explain/纯反馈）不带，避免误导。 */
    const handle =
      reply.handle ||
      (currentHandle && (!handleBefore || currentHandle.issueId !== handleBefore.issueId)
        ? currentHandle
        : null);
    /* 一次性升级提醒：拼在这条回复最前面 */
    if (app.announcePending === undefined) {
      app.announcePending = takeAnnouncement(app.runDir, { rev: app.buildRev || '', mode: app.cardsMode });
    }
    if (typeof app.announcePending === 'string' && app.announcePending !== '') {
      reply.text = app.announcePending + '\n\n' + reply.text;
      app.announcePending = '';
    }
    app.stats.fastturns += 1;
    app.log(
      `${kindTag} fp=${fingerprint.slice(0, 8)} kind=${reply.kind} chars=${reply.text.length}${reply.toolCall ? ' card=1' : ''}${handle ? ' qid=' + handle.qid : ''}${reply.stale ? ' stale=1' : ''} ${Date.now() - startedAt}ms`,
    );
    emitFastReply(res, app, reply, {
      stream,
      includeUsage,
      promptChars: conversation.charCount,
      handle,
    });
  };

  if (learnCardEcho) {
    /* learn_card 是纯展示工具：DSH 执行完会再请求一次模型。这里必须直接回
     * {content:'', tool_calls:[], finish_reason:'stop'}，**绝不能**转发慢路径
     * （否则每张卡后面都会多一条慢模型回复，还会耗 key）。 */
    app.stats.fastturns += 1;
    const echoToolMessage = lastNonRuntimeMessage(messages);
    const callId = String((echoToolMessage && echoToolMessage.tool_call_id) || '');
    const echoed = (app.echoedCalls ||= new Set()).has(callId) ? 'again' : 'first';
    app.echoedCalls.add(callId);
    if (app.echoedCalls.size > 200) {
      app.echoedCalls.delete(app.echoedCalls.values().next().value);
    }
    app.log(`card echo call=${callId.slice(0, 16)} ${echoed} ${Date.now() - startedAt}ms`);
    /* content 必须非空（见 ECHO_SILENT_CONTENT 注释）：否则 DSH 不记录 assistant
     * 消息、带同一条 tool 结果重试，界面变成「卡片渲染失败」。 */
    const silence = ECHO_SILENT_CONTENT;
    if (stream) {
      writeFastStream(res, silence, includeUsage, conversation.charCount, null);
    } else {
      sendJson(res, 200, fastCompletionJson(silence, conversation.charCount, null, true), {
        'x-quiz-proxy-path': 'fast',
      });
    }
    return;
  }

  if (cardAnswer) {
    const fingerprint = fingerprintOf(messages);
    const stateKey = stateKeyOf(app, fingerprint);
    const handleBefore = app.questionHandles.get(stateKey) || null;
    try {
      const reply = await withStateLock(app, stateKey, () =>
        cardAnswerFromToolFlow(app, stateKey, stateFileOf(app, fingerprint), cardAnswer),
      );
      await sendFastReply(fingerprint, reply, 'card', handleBefore);
    } catch (error) {
      app.log(`card error fp=${fingerprint.slice(0, 8)} ${String((error && error.message) || error)}`);
      sendJson(
        res,
        502,
        errorPayload(
          502,
          '本地题库引擎出错：' + String((error && error.message) || error),
          'server_error',
          'engine_error',
        ),
      );
    }
    return;
  }

  /* C9.4 代码题提交：当前 issued_code + 围栏代码 ⇒ 真内核判卷。
   * 判卷基础设施失败（超时/缺工具/输出坏）返回 null ⇒ 503，让 Host 回落 next()；
   * 用户代码本身写错是 diagnostic，照常显示，不回落。 */
  if (fast === null && quizModel && !endsWithTool) {
    const codeText = String(conversation.lastUserText || '');
    const codeFence = extractFencedCode(codeText);
    const stateSnapshot = readStateJson(stateFileOf(app, fingerprintOf(messages)));
    const issuedCode = stateSnapshot && typeof stateSnapshot.issued_code === 'string'
      ? stateSnapshot.issued_code : '';
    if (codeFence !== null && issuedCode !== '') {
      const fingerprint = fingerprintOf(messages);
      const stateKey = stateKeyOf(app, fingerprint);
      const handleBefore = app.questionHandles.get(stateKey) || null;
      try {
        const reply = await withStateLock(app, stateKey, () =>
          codeSubmitFlow(app, stateKey, stateFileOf(app, fingerprint), codeText),
        );
        if (reply !== null) {
          app.log(`route=fast:code-submit fp=${fingerprint.slice(0, 8)} id=${issuedCode} bytes=${Buffer.byteLength(codeFence, 'utf8')}`);
          await sendFastReply(fingerprint, reply, 'fast', handleBefore);
          return;
        }
      } catch (error) {
        app.log(`code-submit error fp=${fingerprint.slice(0, 8)} ${String((error && error.message) || error)}`);
      }
      app.log(`code-submit fallback fp=${fingerprintOf(messages).slice(0, 8)} id=${issuedCode}`);
      sendJson(res, 503, errorPayload(503, '代码判卷暂时不可用', 'server_error', 'code_grade_unavailable'));
      return;
    }
  }

  /* 非命令、非字母：如果当前 issued 题是开放题，这段文字就是它的回答 —— 本地判分，
   * 不交给慢模型（否则模型会自己编下一题，displayed ≠ issued）。
   * #297：消息带题目 tag、tag 后面还有正文时，正文是对**那道题**的提问，不是当前
   * issued 题的作答 ⇒ 不本地判分，交给模型（tag 只做 anchor）。 */
  const taggedBody = endsWithTool ? null : parseQuestionTag(conversation.lastUserText);
  const taggedQuestion = taggedBody !== null && taggedBody.rest !== '';
  if (fast === null && quizModel && !endsWithTool && !taggedQuestion) {
    const fingerprint = fingerprintOf(messages);
    const stateKey = stateKeyOf(app, fingerprint);
    const handleBefore = app.questionHandles.get(stateKey) || null;
    try {
      const openReply = await withStateLock(app, stateKey, () =>
        cardMode
          ? cardOpenAnswerFlow(app, stateKey, stateFileOf(app, fingerprint), String(conversation.lastUserText || ''))
          : openAnswerFlow(app, fingerprint, stateFileOf(app, fingerprint), String(conversation.lastUserText || '')),
      );
      if (openReply !== null) {
        app.log(`route=fast:open model=${model} tools=${Array.isArray(body.tools) ? body.tools.length : 0} cards=${app.cardsMode} lastUser="${String(conversation.lastUserText || '').replace(/\s+/g, ' ').slice(0, 60)}"`);
        await sendFastReply(fingerprint, openReply, 'fast', handleBefore);
        return;
      }
    } catch (error) {
      app.log(`open error fp=${fingerprint.slice(0, 8)} ${String((error && error.message) || error)}`);
    }
  }

  if (fast !== null) {
    const fingerprint = fingerprintOf(messages);
    const stateKey = stateKeyOf(app, fingerprint);
    const handleBefore = app.questionHandles.get(stateKey) || null;
    try {
      const reply = await withStateLock(app, stateKey, () =>
        cardMode
          ? cardFastReply(app, fingerprint, fast, requestHandle)
          : fastReply(app, fingerprint, fast, conversation.lastUserText, requestHandle),
      );
      await sendFastReply(fingerprint, reply, cardMode ? 'card' : 'fast', handleBefore);
    } catch (error) {
      app.log(`fast error fp=${fingerprint.slice(0, 8)} ${String((error && error.message) || error)}`);
      sendJson(
        res,
        502,
        errorPayload(
          502,
          '本地题库引擎出错：' + String((error && error.message) || error),
          'server_error',
          'engine_error',
        ),
      );
    }
    return;
  }

  app.stats.slowturns += 1;
  /* I4：慢路径转发前记下「当前是否有未答选择题」；有则对上游回复做「模型自作题」守卫。
   * 只在 state 里确实有 issued 题时才 resume（否则会顺手让引擎发新题 = 副作用）。 */
  let modelQuestionGuard = null;
  if (quizModel) {
    const fingerprint = fingerprintOf(messages);
    const stateFile = stateFileOf(app, fingerprint);
    const stateSnapshot = readStateJson(stateFile);
    if (stateSnapshot && stateSnapshot.issued_qid) {
      try {
        const current = await currentIssuedQuestion(app, stateFile);
        if (current && isChoiceQuestion(current.question)) {
          modelQuestionGuard = {
            stateKey: stateKeyOf(app, fingerprint),
            stateFile,
            question: current.question,
            position: current.position,
            cardMode,
          };
        }
      } catch {
        modelQuestionGuard = null;
      }
    }
  }
  await forwardSlow(res, app, body, stream, startedAt, req.headers, modelQuestionGuard);
}

async function handleRequest(req, res, app) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  if (req.method === 'GET' && (pathname === '/health' || pathname === '/v1/health')) {
    sendJson(res, 200, {
      ok: true,
      fastturns: app.stats.fastturns,
      slowturns: app.stats.slowturns,
      cards: app.cardsEnabled,
      cardsMode: app.cardsMode,
    });
    return;
  }
  if (req.method === 'GET' && (pathname === '/v1/models' || pathname === '/models')) {
    sendJson(res, 200, modelsPayload());
    return;
  }
  if (req.method === 'POST' && (pathname === '/v1/chat/completions' || pathname === '/chat/completions')) {
    await handleChat(req, res, app);
    return;
  }
  sendJson(
    res,
    404,
    errorPayload(404, `没有这个接口：${req.method} ${url.pathname}`, 'not_found', 'not_found'),
  );
}

// ───────────────────────── per-state-key 串行锁（I3：单一写者） ─────────────────────────
/** 锁键 = state key（不是 fingerprint）：同一状态文件同一时刻只有一个写者。 */
function withStateLock(app, stateKey, fn) {
  const key = stateKey;
  const previous = app.locks.get(key) || Promise.resolve();
  const run = previous.then(fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  app.locks.set(key, tail);
  tail.then(() => {
    if (app.locks.get(key) === tail) app.locks.delete(key);
  });
  return run;
}

/** 兼容旧名（内部调用一律走 withStateLock）。 */
function withFingerprintLock(app, fingerprint, fn) {
  return withStateLock(app, stateKeyOf(app, fingerprint), fn);
}

// ───────────────────────── 组装 ─────────────────────────
/**
 * 创建（但不监听）代理服务器。
 * @param {object} options
 *  - repoRoot             仓库根（默认自动解析）
 *  - stateDir             状态目录（默认 <repo>/.cache/quiz-proxy/state）
 *  - upstream             慢路径上游 URL
 *  - upstreamModel        quiz-auto 映射到的上游模型名
 *  - apiKey               慢路径 key（默认读 env / ~/.dsh/.credentials.yaml）
 *  - credentialsPath      credentials.yaml 路径
 *  - maxBodyBytes         请求体上限（默认 8MB）
 *  - upstreamTimeoutMs    上游超时（默认 0 = 不限时）
 *  - engineTimeoutMs      引擎子进程超时（默认 0 = 不限时）
 *  - preflight            出题前会话预检（默认开；false 关闭）
 *  - preflightScript      预检脚本路径（默认 <repo>/scripts/lesson-preflight.py）
 *  - preflightRunner      注入预检 runner（测试用；({stateFile,qid}) => 预检结果）
 *  - preflightTimeoutMs   预检子进程超时（默认 0 = 不限时）
 *  - log                  (line:string)=>void 日志函数（默认写 stderr）
 */
/**
 * backend 模式配置（`startQuizService({backend})` → `app.backend`）。
 * 空/非法值 = legacy（插件自己 spawn `engine.py`、写 `quiz/*.json`）。
 */
function normalizeBackendOption(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.url !== 'string' || value.url.trim() === '') return null;
  return {
    url: value.url.trim().replace(/\/$/, ''),
    token: typeof value.token === 'string' ? value.token : '',
    tokenFile: typeof value.tokenFile === 'string' ? value.tokenFile : '',
    stateFile: typeof value.stateFile === 'string' ? value.stateFile : '',
    learner: typeof value.learner === 'string' && value.learner !== '' ? value.learner : 'me',
  };
}

export function createQuizProxy(options = {}) {
  const repoRoot = resolveRepoRoot(options.repoRoot);
  const enginePath = path.join(repoRoot, ENGINE_REL);
  if (!fs.existsSync(enginePath)) {
    throw new Error('找不到题库引擎：' + enginePath);
  }
  const stateDir = path.resolve(
    options.stateDir ||
      process.env.QUIZ_PROXY_STATE_DIR ||
      path.join(repoRoot, '.cache', 'quiz-proxy', 'state'),
  );
  fs.mkdirSync(stateDir, { recursive: true });
  const credentialsPath =
    options.credentialsPath ||
    process.env.QUIZ_PROXY_CREDENTIALS ||
    defaultCredentialsPath();
  const cardsMode = resolveCardsMode(options);
  const app = {
    repoRoot,
    runDir: options.runDir || path.join(repoRoot, '.cache', 'quiz-proxy', 'run'),
    buildRev: buildRev(__filename),
    enginePath,
    /* backend 模式：engine 命令转给 learn/server.py 的 /engine；null = legacy。 */
    backend: normalizeBackendOption(options.backend),
    stateDir,
    upstream:
      options.upstream || process.env.QUIZ_PROXY_UPSTREAM || DEFAULT_UPSTREAM,
    upstreamModel:
      options.upstreamModel || process.env.QUIZ_PROXY_UPSTREAM_MODEL || SLOW_MODEL,
    opencodeSession:
      options.opencodeSession !== undefined
        ? String(options.opencodeSession)
        : String(process.env.QUIZ_PROXY_OPENCODE_SESSION || 'quiz-proxy'),
    apiKey: options.apiKey !== undefined ? String(options.apiKey) : loadApiKey({ credentialsPath }),
    credentialsPath,
    maxBodyBytes: Number.isFinite(options.maxBodyBytes)
      ? options.maxBodyBytes
      : Number(process.env.QUIZ_PROXY_MAX_BODY_BYTES || DEFAULT_MAX_BODY_BYTES),
    upstreamTimeoutMs: Number.isFinite(options.upstreamTimeoutMs)
      ? options.upstreamTimeoutMs
      : Number(process.env.QUIZ_PROXY_UPSTREAM_TIMEOUT_MS || DEFAULT_UPSTREAM_TIMEOUT_MS),
    engineTimeoutMs: Number.isFinite(options.engineTimeoutMs)
      ? options.engineTimeoutMs
      : Number(process.env.QUIZ_PROXY_ENGINE_TIMEOUT_MS || DEFAULT_ENGINE_TIMEOUT_MS),
    /* issue #151 会话预检：出题前跑 scripts/lesson-preflight.py；失败 fail-open（只警告）。 */
    preflightEnabled:
      options.preflight !== false && process.env.QUIZ_PROXY_PREFLIGHT !== '0',
    preflightScript: path.resolve(
      options.preflightScript || path.join(repoRoot, PREFLIGHT_REL),
    ),
    preflightTimeoutMs: Number.isFinite(options.preflightTimeoutMs)
      ? options.preflightTimeoutMs
      : Number(
          process.env.QUIZ_PROXY_PREFLIGHT_TIMEOUT_MS || DEFAULT_PREFLIGHT_TIMEOUT_MS,
        ),
    preflightRunner:
      typeof options.preflightRunner === 'function' ? options.preflightRunner : null,
    preflightCache: new Map(),
    /* C9.4 真内核判卷：compose + soko grade 的超时（默认 0 = 不限时；显式正数才限时）。 */
    codeGradeTimeoutMs: Number.isFinite(options.codeGradeTimeoutMs)
      ? options.codeGradeTimeoutMs
      : Number(process.env.QUIZ_PROXY_CODE_GRADE_TIMEOUT_MS || 0),
    codeComposeTimeoutMs: Number.isFinite(options.codeComposeTimeoutMs)
      ? options.codeComposeTimeoutMs
      : Number(process.env.QUIZ_PROXY_CODE_COMPOSE_TIMEOUT_MS || 0),
    stats: { fastturns: 0, slowturns: 0 },
    // 卡片模式：learn = 真卡片插件 learn_card（QUIZ_PROXY_CARDS=learn 才开）；
    // ask = 旧的点选卡片 ask_user_question（QUIZ_PROXY_CARDS=1，legacy）；
    // off = 纯文本快路径（**默认**，DSH 不认 tool_call 时的安全档）。
    cardsMode,
    cardsEnabled: cardsMode !== 'off',
    orderMode: resolveOrderMode(options),
    /* I2/I3：默认单学习流（stateKey='default'）；perConversation 供隔离/调试用。 */
    perConversation: options.perConversation === true,
    questionHandles: new Map(), // stateKey → { qid, nonce, issueId, at }（屏幕上的题）
    issuedCode: new Map(), // stateKey → 当前代码练习（提交时对齐 issued_code）
    gradeResults: new Map(), // stateKey+\u0001+qid+\u0001+nonce → 第一次判分结果（I3 幂等）
    pendingCards: new Map(),
    cardReplies: new Map(),
    cardSeqs: new Map(),
    locks: new Map(),
    issuedKinds: new Map(),
    /* stateKey → 最近发出的题目对象（回看用；引擎状态里的 last_decision 在
     * calibration 阶段没有 continuity.prevQid）。 */
    recentQuestions: new Map(),
    log: typeof options.log === 'function' ? options.log : defaultLogger,
  };
  /* #299：证明题轨道的唯一入口。证明题状态全在引擎 state；host 只注入翻译器
   * （LLM 只能在 host 侧），不再有第二套状态机/阶段/分类。 */
  app.proofTranslator = typeof options.proofTranslator === 'function' ? options.proofTranslator : null;
  app.proofFlow = createProofFlow({
    repoRoot,
    cardMode: cardsMode === 'learn',
    /* backend 模式：/engine 忽略 --state ⇒ #324 的只读题面查询改读题库，不跑 proof-next。 */
    backend: app.backend,
    runEngine: (args) => runEngine(app, args),
    readState: readStateJson,
    cardToolCall: buildLearnCardToolCall,
    getTranslator: () => app.proofTranslator,
    log: (line) => app.log(line),
  });

  const server = http.createServer((req, res) => {
    handleRequest(req, res, app).catch((error) => {
      app.log('unhandled ' + String((error && error.stack) || error));
      if (!res.headersSent) {
        sendJson(res, 500, errorPayload(500, '代理内部错误', 'server_error', 'proxy_internal_error'));
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });
  return { server, app };
}

// ───────────────────────── CLI 入口 ─────────────────────────
function main() {
  const host = process.env.QUIZ_PROXY_HOST || DEFAULT_HOST;
  const port = Number(process.env.QUIZ_PROXY_PORT || DEFAULT_PORT);
  const { server, app } = createQuizProxy();
  server.on('error', (error) => {
    process.stderr.write(
      `[quiz-proxy] 启动失败：${String((error && error.message) || error)}\n`,
    );
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = address && typeof address === 'object' ? address.port : port;
    /* 记录这次构建；指纹变了 ⇒ 下一条回复带「服务已更新」提醒 */
    const announced = recordBuild(app.runDir, { rev: app.buildRev, mode: app.cardsMode, pid: process.pid });
    if (announced) app.log(`build changed → announce pending (rev=${app.buildRev})`);
    process.stdout.write(
      JSON.stringify({
        ok: true,
        listening: `http://${host}:${actualPort}`,
        repo: app.repoRoot,
        stateDir: app.stateDir,
        upstream: app.upstream,
        keyLoaded: Boolean(app.apiKey),
      }) + '\n',
    );
    app.log(
      `quiz-proxy 已启动 http://${host}:${actualPort}（repo=${app.repoRoot} state=${app.stateDir} upstream=${app.upstream} cards=${app.cardsMode} key=${app.apiKey ? 'loaded' : 'MISSING'}）`,
    );
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}


/**
 * Start the quiz fast-path service inside the current process on a loopback
 * ephemeral port. The unified plugin uses this instead of a separate
 * `quiz-proxy` process / `quiz-auto` model provider: the same engine, state
 * machine and I2/I3/I4 invariants run inside the DSH Host.
 *
 * @param options - forwarded to {@link createQuizProxy}; `repoRoot`,
 *   `stateDir`, `runDir` and `cardsMode` are the ones the plugin sets.
 * @returns `{ port, url, close }` once the server is accepting connections.
 */
export async function startQuizService(options = {}) {
  const { server, app } = createQuizProxy(options);
  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('error', onError);
      reject(error);
    };
    server.once('error', onError);
    server.listen(
      Number.isInteger(options.port) ? options.port : 0,
      options.host || '127.0.0.1',
      () => {
        server.off('error', onError);
        resolve();
      },
    );
  });
  const address = server.address();
  const port = address !== null && typeof address === 'object' ? address.port : null;
  if (!Number.isInteger(port)) {
    await new Promise((resolve) => server.close(() => resolve()));
    throw new Error('quiz fast-path service failed to bind a loopback port');
  }
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    app,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
