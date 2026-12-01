## 当前快照（2026-12-01 · II.1 商单元旧表述修正 · #202）

#202 修正三条过时边界：`Quot.exact` 已有 sound 版本（要求 `r` 是等价关系）、
函数见证可用 `Exists.intro` 加 `Quot.lift` 构造（限制是 `Exists` 大消去只到 `Prop`）、
`congrArg` 已能用于大类型。分析 II.1 unit②、集合论 I.10 unit㉗、两个 keyPoint、
I.10 ㉗ 与 I.12 ㉞/㉟、I.13 ㊺ 的 lesson 与 I.12/I.13 三个画布同步改写。判据：
分析课 483/4944/1063/0；集合论 258/2191/914/0；validate、text_lint、card-lint、
lesson-preflight 与 notation-lint 全 rc=0；docs-lint 与 check-site rc=0。

## 当前快照（2026-11-30 · 分析课 M5c：完整区间可加性 + 面积函数连续性 · #189）

#189 补齐 #97 余下的两条 `ratRep` 层内容缺口：**完整区间可加性**（切点定位
`exists_segment` + 端点替换 `replaceLast` + 弱接缝 `cutTail_*_rel` + `hasIntegral_cat`）
与**面积函数连续性**（任意小正数、`close` 搬运、两个方向的差界、端点替换 +
`integral_continuous`）。分析课 175→**177** 单元（III.9 新增 176/177），新增
`IntegralCatLocate` / `IntegralCatReplace` / `IntegralCatTailRel` / `IntegralCatFull` /
`IntegralAreaCont`。判据：`check.py --only`（新单元与
解答）0 判负、`notation-lint` rc=0、`exercise-dataset build --check` clean；全量门禁交由 CI 复跑。Rolle / 中值定理 / 通用 Newton–Leibniz 仍是 `ratRep` 层数学边界，走 M7。
## 当前快照（2026-11-29 · 做题/知识卡编号恢复 · #161）

#161 恢复卡片首行编号：`buildLearnQuestionCard` 的 payload 首项加 `code`（= 引擎题号 =
`state.issued_qid`），client `questionCard` 渲染题号、`knowledgeCard` 渲染「知识卡 <id>」
（手工 `learn-card` 围栏的 `payload.code` / `payload.id` 同样生效）；等宽 12px tertiary
token、长编号换行不撑破卡片。host 53 · client smoke 52 全绿（含反向验证有两层）；证据
（真 DSH Web + CDP，Before/After light/dark/mobile）见
`reports/2026-11-29-card-id-display/README.md`。
