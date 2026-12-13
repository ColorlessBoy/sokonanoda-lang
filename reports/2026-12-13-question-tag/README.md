# #297 题卡编号可点：插入题目 tag（`> 题号`）—— Before / After 证据

需求见 Issue #297：点题卡左上角编号 ⇒ 往输入框插入一行题目 tag（**只插入、不发送**）；
只发 tag ⇒ 讲讲**那道题**（anchor = tag 里的题号）；tag + 字母 ⇒ 照常判分；
tag + 其它文字 ⇒ 交给模型。

## 场景与方法

- **隔离实例**：临时 `DSH_HOME` + 独立 DSH profile（插件 `link:` 到本工作树），
  与 owner 日常 `~/.dsh` 完全隔离；只装 `sokonanoda-dsh` 这一个插件。
- **同一场景**：两侧都从**全新 quiz 状态**开始，出同一道 `I.1.subset-1`；
  同一会话流程 `/sokonanoda-fast-think on` → `开始做题` → 题卡 → 点编号
  （After 再回车发送 tag）；视口 **1440×1000**、**浅色**。
- **只换插件修订**：
  - **Before** = `origin/main` 基线提交 `98df5579`（树与 `e7fa64a7` 相同）的
    `dsh/plugins/sokonanoda-dsh/client.js`；
  - **After** = 本 PR。
- 截图是 **DSH Web 的真实整窗画面**（headless Chrome 158 CDP `Page.captureScreenshot`），
  没有 mockup；DOM 读数与截图同一次运行写入 `before-verify.json` / `after-verify.json`。

## Before / After

| Before：编号是纯文本 | After：编号是按钮（外观保持同一套等宽小字/颜色，只加 button 语义与 title） |
|---|---|
| ![before card](before-card.png) | ![after card](after-card.png) |

两张静态图的编号外观刻意保持一致，真正的差异在**点击结果**：

| Before：点编号后（输入框仍空，仍 1 轮 1 步） | After：点编号后（输入框出现题目 tag，**未发送**，仍 1 轮 1 步） |
|---|---|
| ![before click](before-click.png) | ![after click](after-click.png) |

After 里回车把 tag 原样发出去（用户消息是引用行），host 回的是**那道题**的知识卡：

| After：发送 tag 后 —— 引用消息 + 知识卡（不换题、不写 history） |
|---|
| ![after sent message](after-sent-message.png) |

同一次发送的知识卡全文（滚动到卡片）：

![after explain](after-explain.png)

## 机器读数（`before-verify.json` / `after-verify.json`）

| 读数 | Before | After |
|---|---|---|
| `.dslc-code-line` 元素 | `P`（不可点） | `BUTTON.dslc-code-line.dslc-code-tag` |
| 编号 title / aria-label | 无 | 「点一下，把这道题的 tag 插到输入框（只插入，不发送）」 |
| 点编号后 composer 引用块数 | `0` | `1`（`data-composer-quote`，文本 `I.1.subset-1`） |
| 点编号后卡片数（是否偷偷发消息） | `1` | `1` |
| 点编号后会话轮数 | 1 轮 1 步 | 1 轮 1 步（点击不发送） |
| 发送 tag 后 | — | 知识卡 `subset-lemmas`；`issued_qid` 仍 `I.1.subset-1`；`history` 仍 0 条 |

## 说明与限制

- tag 用 DSH composer 的 `insertQuote`（引用块）插入；发送时由 DSH 的
  `formatQuoteText` 加 `> ` 前缀 ⇒ 模型看到的就是 `> I.1.subset-1`。因此客户端
  **只传题号本身**（传 `> ` 会变成 `> > I.1.subset-1`，host 识别不出 tag）。
- 静态截图看不到 `<button>` 的 hover 指针与 title 气泡；按钮语义与提示由
  `after-verify.json` 里的 DOM 读数（tag / class / title / aria-label）钉住。
- 「点击后没有发送」的判据：输入框仍保留引用块，卡片数与会话轮数都不变。
