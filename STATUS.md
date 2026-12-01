## 当前快照（2026-12-01 · 分析课 M7 起步：A1 实数层基础 + A2 接近性与全化 · #186）

#186 落 M7 第一、二批：A1 单元 178–184（卷 IV / 章 IV.1：Good 与杂点、收编
`Real.neg`/`cauchy_bounded`、`mulSeq`/`cauchy_mul`/`realRel_mul`/`mulRel`、`subRel`、
`realLt`、Good 乘/减封闭，含 `realLe_total_of_good`）；A2 单元 185–186（章 IV.2：接近性
`closeR` 的对称/单调/自反，`Good` 上 `Exists.choose` 局部全化
`realMulTotal`/`realSubTotal`/`realAbsTotal` + 绝对值序律）。引擎 `lib.RealOrderTotal` /
`RealLeAdd` / `RealCloseR` / `RealTotal` / `RealLimAt`（`RealAddLaws` 的 `close_of_ratRel` 与 `Limit` 去重）；
A2 续落单元187/188：ℝ 上函数极限 `RealTendsToAt`（常数/恒等）与 `RealAgreeNear` 局部性。
判据：逐单元 `grade` 0 open/0 rejected、`check.py --json` 0 判负、`notation-lint` rc=0、
`exercise-dataset` clean；CI 复跑。剩余：极限唯一性/序列判据（A2）、连续/导数（A3）；
不新增公理、不碰 kernel/front。

## 当前快照（2026-11-30 · 分析课 M5c：完整区间可加性 + 面积函数连续性 · #189）

#189 补 #97 余下两条 `ratRep` 层缺口：完整区间可加性（`hasIntegral_cat`）与面积函数连续性
（`integral_continuous`）。分析课 175→177 单元（III.9 的 176/177）。判据：`check.py --only` 0 判负、
`notation-lint` rc=0、dataset clean；全量门禁交由 CI。Rolle/MVT 仍是 `ratRep` 层边界，走 M7。

## 当前快照（2026-11-29 · 做题/知识卡编号恢复 · #161）

#161 恢复卡片首行编号：`buildLearnQuestionCard` 的 payload 首项加 `code`（= 引擎题号 =
`state.issued_qid`），client `questionCard` 渲染题号、`knowledgeCard` 渲染「知识卡 <id>」
（手工 `learn-card` 围栏的 `payload.code` / `payload.id` 同样生效）；等宽 12px tertiary
token、长编号换行不撑破卡片。host 53 · client smoke 52 全绿（含反向验证有两层）；证据
（真 DSH Web + CDP，Before/After light/dark/mobile）见
`reports/2026-11-29-card-id-display/README.md`。

