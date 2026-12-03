## 当前快照（2026-12-02 · C9.3 II.2 有理数章收口：B2 单元㉕–㉘ · #101）

PR #208 续做 II.2：B1 已落单元⑳–㉔（7 KP / 28 题），本批补单元㉕–㉘
（`ratRel_trans`、加法 `ratDenRep`/`ratAddRep`/两条良定义、乘法 `ratMulRep`/两条良定义），
新增 7 KP / 28 题（L1 3 / L2 18 / L3 7）、4 个 lesson、3 张卡、7 条术语。II.2 现
14 绿 / 0 红、综合题 4（目标 4）；全库 465 题 / 209 KP（110 绿 / 99 红，红属 C9.2）。
本地判据全过（validate、verify_batch、text/card/preflight、notation、docs-lint 均 rc=0，
coverage 的 II.2 为 0 红）；不改课程源与 kernel/front。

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
