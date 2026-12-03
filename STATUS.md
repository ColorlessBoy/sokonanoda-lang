## 当前快照（2026-12-02 · II.1 商单元旧表述收口 · #202）

#202 把 II.1 unit② 与 I.10 unit㉗ 的三条边界改成事实：`Quot.exact` 有
sound 版本（`r` 是等价关系时交三条证明）；函数见证可用 `Exists.intro` 加
`Quot.lift` 构造，限制是 `Exists` 的大消去只到 `Prop`；`congrArg` 在 G-30
修好后可用于大类型，本单元走 `rel_subst_right` 是教学路线。两个 keyPoint、
相关 lesson 与题目行号同步。判据：分析课 197 / 552 / 5541 / 0，集合论
112 / 258 / 2191 / 0；validate、text_lint、card-lint、lesson-preflight、
notation-lint、docs-lint、check-site 与 dataset check 全 rc=0。

## 当前快照（2026-12-02 · M6 文档与站点现状对齐 · #206）

分析课已在 `main` 并扩到 3 卷 18 章 / 197 个单元（卷 II 72、卷 III 105、卷 IV 20）。
站点分析课入口从 `agent/real-analysis-integration` 改回 `main`，单元数从 171 改到 197；
README、ROADMAP §10.2、`courses/analysis/README.md`、`ROUTE.md`、`docs/RELEASE.md`、
`docs/design/arena-gate.md`、教师技能与 exercise-dataset 基数同步到当前事实，清掉
「LKA 挡住发版」与集成分支的旧结论。
判据：分析课门禁 rc=0（197 单元 / 552 目标 / 5541 checked / 0 rejected / 0 solutions_open /
0 lib_open）；`notation-lint` rc=0（566 文件）；`docs-lint` rc=0（248 文档 / 4.46 MB）；
`check-site` 10/10；`doctor` ready 且 `grade playground` rc=0；exercise-dataset clean。

## 当前快照（2026-12-01 · 分析课 M7 起步：A1 实数层基础 + A2 接近性与全化 · #186）
#186 落 M7 A1–A3：A1 单元 178–184（Good 与杂点、`cauchy_bounded`、乘减关系）、A2 单元 185–190（`closeR` 对称/单调/自反、局部全化、ℝ 上函数极限）、A3 单元 191–197（连续、导数、可导⇒连续、费马定理）。引擎 `lib.RealOrderTotal`/`RealCloseR`/`RealTot`/`RealLimAt`。判据：逐单元 `grade` 0 open/0 rejected、`check.py --json` 0 判负、`notation-lint` rc=0、`exercise-dataset` clean。
