## 当前快照（2026-12-02 · 题库 C9.2 B5：I.4 首波 40 题）

B5 落 I.4 首波 40 题（choice 40；L1 2 / L2 17 / L3 21；45 个 kps 引用、综合 5），覆盖
u11–u57 的 10 个 KP：I.4 红 17→7、绿 0→10、缺口 67→28；另加 3 张知识卡，同步 5 个
lesson 的 `questionTotal`。判据：`verify_batch --no-coverage` rc=0；`validate` rc=0；
`coverage` 余 7 红（B6 收口）；`text_lint` 0 errors/45 warnings（新增 0）；
`card-lint` 0 违例；`lesson-preflight --all` 0 blocker；`engine selftest`/`simulate`、
`notation-lint` rc=0。不动课程画布、解答与内核。下一批：B6 或 B13。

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
