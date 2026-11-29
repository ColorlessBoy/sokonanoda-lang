## 当前快照（2026-11-29 · 做题/知识卡编号恢复 · #161）

#161 恢复卡片首行编号：`buildLearnQuestionCard` 的 payload 首项加 `code`（= 引擎题号 =
`state.issued_qid`），client `questionCard` 渲染题号、`knowledgeCard` 渲染「知识卡 <id>」
（手工 `learn-card` 围栏的 `payload.code` / `payload.id` 同样生效）；等宽 12px tertiary
token、长编号换行不撑破卡片。host 53 · client smoke 52 全绿（含反向验证有两层）；证据
（真 DSH Web + CDP，Before/After light/dark/mobile）见
`reports/2026-11-29-card-id-display/README.md`。

## 当前快照（2026-11-29 · 课堂笔记结构化导航（方案 A）· #159）

#159：owner 分支 `plw/solution` @ `bc505ab5` 收敛进 main：右栏笔记页顶部 sticky 导航
（章节 chips / 搜索 / 只看有错题 / 今天更新 / 目录抽屉 / 显示 N/M）、按章分组折叠、
「上次复习」小字、Markdown 导出两级目录。评审补修：`未分章` 的 `data-chapter` 与分组
同源、「今天更新」改本地日、目录跳转避开 sticky 条；过滤判据导出后由 `toString()`
嵌进 page script（host 49 · client smoke 47 全绿）。证据见
`reports/2026-11-29-class-notes-nav/README.md`。

## 当前快照（2026-11-29 · 做题内容质量门禁 · 总任务 #147）

#147 把做题内容质量做成可执行门禁：`text_lint.py` 的 options 进扫描（X11 自造术语
error 23→0；X12/X13 按基线冻结）；`card-lint.py` 新增内容规则（覆盖的引理必须给结论/
签名）；新增 `scripts/lesson-preflight.py` + fast path 出题前预检（22 题 / 409 题
0 blocker）；`dsh-images` 支持 `darkPath`；X5-splice 26→0、文本 warnings 200→173
（基线只收紧）。判据：三个 lint 的 `--selftest` + `node test/run.mjs`；均已接
`soko gate`/CI/`ci-local.sh`。Before/After 见
`reports/2026-11-28-quality-gates-umbrella/README.md`。
