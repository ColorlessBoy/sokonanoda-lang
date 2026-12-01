## 当前快照（2026-12-01 · 分析课 M7-A1：实数层基础 · #186）

#186 落 M7 第一批（A1）：单元 178–184（卷 IV / 章 IV.1）——Good 与杂点、收编 `Real.neg`
与 `cauchy_bounded`、实数乘法 `mulSeq`/`cauchy_mul`/`realRel_mul` 与乘法关系 `mulRel`、
减法关系 `subRel`、严格序 `realLt`、Good 的乘/减封闭。引擎见 `lib/RealMul*` / `RealSubRel` /
`RealLt` / `RealGood*`。判据：`check.py --json` 0 判负、`notation-lint` rc=0、
`exercise-dataset` clean；CI 复跑。M7-A2/A3 待续（`realLe_total_of_good` 留补），
B/C 由 #187/#188 推进；不新增公理、不碰 kernel/front。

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

