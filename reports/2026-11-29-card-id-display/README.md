# 做题/知识卡编号显示恢复（#161）：Before / After 证据

## 结论

同一台真 DSH Web（`0.2.3-alpha.2`）、两个**互不影响真机 profile** 的隔离实例
（各自 `DSH_HOME` / `SOKO_DSH_DATA`）、同一 1280×900 视口、浅色主题、同一份公开题库、
同一学习者动作序列（`/sokonanoda-fast-think on` → `开始做题` → `不懂` → `换一题` →
`上一题`），只换插件版本：

| | Before（`origin/main` @ `28ced03c`） | After（本 PR） |
|---|---|---|
| 选择题卡首行 | **无**编号（只有题干） | 等宽小字题号 `I.1.compl-4`（= 引擎 `issued_qid`） |
| 知识卡首行 | **无**卡号 | 「知识卡 explain-I.1.compl-4」 |
| 复习卡（`上一题` 复用） | **无**编号 | 同一题号 `I.1.compl-4` |
| 深色主题 | 无编号 | 编号仍在，颜色走 `--dsw-alias-label-tertiary`（实测 `rgb(173,178,184)`） |
| 390 px 窄屏 | 无编号 | 编号不截断、无横向溢出（`scrollWidth <= innerWidth`） |

两侧跑的是**同一道题**（初始题库确定，题号相同）、同一张知识卡（引擎 fallback 卡
`explain-I.1.compl-4`）与同一道复习题；截图都是真 DSH 聊天界面的 CDP 截屏，不是
mockup。

## 证据

### 1. 选择题卡（浅色、1280×900）

| Before（`question-before-card.png`） | After（`question-after-card.png`） |
|---|---|
| ![before question](question-before-card.png) | ![after question](question-after-card.png) |

### 2. 知识卡（浅色、1280×900）

| Before（`knowledge-before-card.png`） | After（`knowledge-after-card.png`） |
|---|---|
| ![before knowledge](knowledge-before-card.png) | ![after knowledge](knowledge-after-card.png) |

### 3. 复习卡（`上一题`，只读回顾，不计分）

| Before（`review-before-card.png`） | After（`review-after-card.png`） |
|---|---|
| ![before review](review-before-card.png) | ![after review](review-after-card.png) |

### 4. 深色主题（同一张题卡、`prefers-color-scheme: dark`）

| Before（`dark-question-before-card.png`） | After（`dark-question-after-card.png`） |
|---|---|
| ![before dark](dark-question-before-card.png) | ![after dark](dark-question-after-card.png) |

### 5. 390 px 窄屏（同一张题卡）

| Before（`mobile-question-before-card.png`） | After（`mobile-question-after-card.png`） |
|---|---|
| ![before mobile](mobile-question-before-card.png) | ![after mobile](mobile-question-after-card.png) |

## 机器读数

`state-before.json` / `state-after.json` 是上述每一步的 DOM 实测（卡片文本、编号行、
计算样式、卡片矩形、横向溢出、主题、viewport），两侧 `failures: []`。关键字段：

| 状态 | Before | After |
|---|---|---|
| question `codeLine` | `null` | `"I.1.compl-4"` |
| knowledge `codeLine` | `null` | `"知识卡 explain-I.1.compl-4"` |
| nextQuestion `codeLine` | `null` | `"I.1.empty-1"` |
| review `codeLine` | `null` | `"I.1.compl-4"` |
| 编号行计算样式 | — | `font-size: 12px` · `ui-monospace, SFMono-Regular, Menlo, monospace` · `overflow-wrap: anywhere` · 浅色 `rgb(129,133,140)` / 深色 `rgb(173,178,184)` |
| 桌面卡片宽度 | 646 px | 646 px |
| 窄屏卡片宽度 / 横向溢出 | 285 px / `false` | 285 px / `false` |
| 主题背景 | `rgb(21, 21, 23)`（dark）/ `rgb(255,255,255)`（light） | 同左 |

两侧每一步都断言：`开始做题` 出题卡、`不懂` 出知识卡、`换一题` 出下一题卡、
`上一题` 出复习卡；After 额外断言编号行存在且题型/卡型正确，Before 断言**没有**编号行
（基线就是这样）。`failures: []` 表示两侧所有断言通过。

## 环境与流程

- 两个隔离实例（端口 3982 / 3981），`DSH_HOME` 与 `SOKO_DSH_DATA` 各自独立；插件
  分别是 `28ced03c` 的 `dsh/plugins/sokonanoda-dsh`（Before）与本分支工作树（After）。
- 两侧题库/课程指向同一份 `courses/`；quiz state 从空开始，所以首题一致。
- 隔离 profile 只保留一个 chat model 配置（`opencode-go-pool` / `deepseek-v4.1-flash`，
  与 owner 真机同配置）用于会话创建；**做题回合走本地快路径，不调用模型**，
  两侧 `sessions.json` 都记录了同一会话的白名单开启。
- headless Chrome 158 走 CDP：打开 `/?token=…` 建立 owner 信任 →「新建会话」→ 输入
  `/sokonanoda-fast-think on` → 依次发 `开始做题` / `不懂` / `换一题` / `上一题`；每步
  关闭自动弹出的「课堂笔记」右栏、滚到卡片 `scrollIntoView`，再
  `Page.captureScreenshot`（卡片图按 DOM 矩形裁切）。深色用
  `Emulation.setEmulatedMedia(prefers-color-scheme: dark)` + 重新加载（会话历史重放出
  同一张卡），窄屏用 `Emulation.setDeviceMetricsOverride(390×900)`。
- 截图是聊天区里的卡片（含右上角 `⚡ 快思考` 来源标记与会话壳），不含侧栏边框；
  两侧条件完全一致。

## 复跑

```bash
# 1) 插件判据（两侧都跑）
node dsh/plugins/sokonanoda-dsh/test/run.mjs   # host 53 + client smoke 52

# 2) 浏览器证据（需要两个隔离 DSH Web + headless Chrome；脚本未入库，按上面
#    「环境与流程」重建：DSH_HOME / SOKO_DSH_DATA / --port + 不同插件 revision）
#    每侧跑同一串学习者动作并写 state-<side>.json
```

## 局限

- 手工 `learn-card` 围栏的 `payload.code` 渲染由 `client.smoke.cjs` 的
  `fenceProps('question', QUESTION)`（`QUESTION.code`）断言；围栏只作用于 assistant
  Markdown（用户消息不经过该层），所以没有单独截图，同一渲染函数已在题卡/知识卡
  截图里可见。
- 真实引擎题号都较短（`I.1.compl-4` 级别），截图里无法自然造出「超长编号换行」的
  场景；该行为由 client smoke 断言 CSS `overflow-wrap:anywhere` + 文本不截断，
  不伪造数据截图。
- 知识卡编号取的是引擎 fallback 卡 id（首题没有匹配知识卡），它同样是引擎生成的
  `card.id`；匹配到真卡时同一行显示该卡的 `id`（host 测试在 `不懂` 流程里断言
  payload 保留 `cards.json` 里的引擎 card id）。
- `dsh/plugins/sokonanoda-dsh` 的测试仍未接入 GitHub CI（既有基础设施缺口，本单
  不扩范围去加 job），判据靠本地 `node test/run.mjs`。
