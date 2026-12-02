## 当前快照（2026-12-02 · 题库 C9.2 B5：I.4 首波 40 题）

B5 落 I.4 首波 40 题（choice 40；L1 2 / L2 17 / L3 21；45 个 kps 引用、综合 5），覆盖
u11–u57 的 10 个 KP：I.4 红 17→7、绿 0→10、缺口 67→28；另加 3 张知识卡，同步 5 个
lesson 的 `questionTotal`。判据：`verify_batch --no-coverage` rc=0；`validate` rc=0；
`coverage` 余 7 红（B6 收口）；`text_lint` 0 errors/45 warnings（新增 0）；
`card-lint` 0 违例；`lesson-preflight --all` 0 blocker；`engine selftest`/`simulate`、
`notation-lint` rc=0。不动课程画布、解答与内核。下一批：B6 或 B13。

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
