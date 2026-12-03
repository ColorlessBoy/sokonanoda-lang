## 当前快照（2026-12-03 · 卷 II 章 II.6 首批：11 个知识点 / 44 题 · #101）

卷 II 章 II.6 的第一批落在单元55–61：有理数加法逆元、两次减法相加、`close`
与 `realRel` 的传递性、实数取负、加法下降义务与三元关系 `addRel`。题库新增
44 道选择题与 11 个知识点，全库 453 题 / 444 可服务、206 个知识点中
107 绿 99 红；II.6 本批 11 绿 0 红、综合题 9 道。`validate.py`、
`verify_batch.py`、`text_lint.py`、`card-lint.py`、`lesson-preflight.py`、
`engine.py selftest` 与`simulate`均 rc=0；`coverage.py` 仍 exit 1，
只因卷 I 的 I.4–I.13 尚待补题。下一批 II.6 B2。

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

