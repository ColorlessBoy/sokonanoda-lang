## 当前快照（2026-12-02 · C9.2 B7：I.5 序关系与良序 · #100）

B7 补齐 I.5 章：32 道选择题（L1 8 / L2 11 / L3 13；4 道综合），7 个 KP 全绿，
I.5 红 7→0；新增 3 张知识卡（`order-basics` / `well-founded-order` /
`order-embedding-subset`）。全库 441 题 / 432 可服务，红 99→92（余下 92 是
C9.2 的 I.4–I.13 预期欠账）。门禁：`validate.py` rc=0、`coverage.py` I.5 0 红、
`engine.py selftest` / `simulate` rc=0、`text_lint.py` 0 errors / 45 warnings、
`card-lint.py` 0 违例、`lesson-preflight.py --all` 0 blocker。下一批 B5（I.4 首波）。

## 当前快照（2026-12-01 · 分析课 M7 起步：A1 实数层基础 + A2 接近性与全化 · #186）

#186 落 M7 第一、二批：A1 单元 178–184（卷 IV / 章 IV.1：Good 与杂点、收编
`Real.neg`/`cauchy_bounded`、`mulSeq`/`cauchy_mul`/`realRel_mul`/`mulRel`、`subRel`、
`realLt`、Good 乘/减封闭，含 `realLe_total_of_good`）；A2 单元 185–186（章 IV.2：接近性
`closeR` 的对称/单调/自反，`Good` 上 `Exists.choose` 局部全化
`realMulTotal`/`realSubTotal`/`realAbsTotal` + 绝对值序律）。引擎 `lib.RealOrderTotal` /
`RealLeAdd` / `RealCloseR` / `RealTotal` / `RealLimAt`（`RealAddLaws` 的 `close_of_ratRel` 与 `Limit` 去重）；
A2 续落单元187–190：ℝ 上函数极限 `RealTendsToAt`/`RealAgreeNear` 局部性、唯一性（取两次半）、轻量序列判据（单向）；M7-A3 收口：191–197（连续、导数定义/唯一性/代数、可导⇒连续、费马定理）。
判据：逐单元 `grade` 0 open/0 rejected、`check.py --json` 0 判负、`notation-lint` rc=0、
`exercise-dataset` clean；CI 复跑。剩余：极限唯一性/序列判据（A2）、连续/导数（A3）；
不新增公理、不碰 kernel/front。

## 当前快照（2026-11-30 · 分析课 M5c：完整区间可加性 + 面积函数连续性 · #189）

#189 补 #97 余下两条 `ratRep` 层缺口：完整区间可加性（`hasIntegral_cat`）与面积函数连续性；
175→177 单元。
