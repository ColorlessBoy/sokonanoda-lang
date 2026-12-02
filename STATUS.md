## 当前快照（2026-12-02 · II.1 商单元旧表述收口 · #202）

#202 把 II.1 unit② 与 I.10 unit㉗ 的三条边界改成事实：`Quot.exact` 有
sound 版本（`r` 是等价关系时交三条证明）；函数见证可用 `Exists.intro` 加
`Quot.lift` 构造，限制是 `Exists` 的大消去只到 `Prop`；`congrArg` 在 G-30
修好后可用于大类型，本单元走 `rel_subst_right` 是教学路线。两个 keyPoint、
相关 lesson 与题目行号同步。判据：分析课 197 / 552 / 5541 / 0，集合论
112 / 258 / 2191 / 0；validate、text_lint、card-lint、lesson-preflight、
notation-lint、docs-lint、check-site 与 dataset check 全 rc=0。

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
