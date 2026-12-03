## 当前快照（2026-12-03 · C9.3 II.4 收口：Cauchy 序列、实数载体与序 · #101）

C9.3（#101）II.4 收口：单元㉟–㊹ 共 15 KP / 68 题（L1 14 / L2 37 / L3 17；综合题 9），
10 个 lesson、10 张卡。B1 首波 ㉟–㊴（9 KP / 40 题），B2 收口 ㊵–㊹（6 KP / 28 题）。
题库 409→477、KP 195→210；II.4 15 绿 / 0 红；全库红 99 仍是 C9.2 未落盘章。
门禁全绿：validate、verify_batch、text/card lint、preflight、engine、两门课程 check、
dataset、docs/status/site/budgets；coverage 全库 rc=1 仅因 C9.2。
下一批：II.5 B1（ℝ 的商、代数与序）。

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
