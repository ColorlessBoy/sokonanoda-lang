## 当前快照（2026-12-02 · C9.2 B7：I.5 序关系与良序 · #100）

B7 补齐 I.5 章：32 道选择题（L1 8 / L2 11 / L3 13；4 道综合），7 个 KP 全绿，
I.5 红 7→0；新增 3 张知识卡（`order-basics` / `well-founded-order` /
`order-embedding-subset`）。全库 441 题 / 432 可服务，红 99→92（余下 92 是
C9.2 的 I.4–I.13 预期欠账）。门禁：`validate.py` rc=0、`coverage.py` I.5 0 红、
`engine.py selftest` / `simulate` rc=0、`text_lint.py` 0 errors / 45 warnings、
`card-lint.py` 0 违例、`lesson-preflight.py --all` 0 blocker。下一批 B5（I.4 首波）。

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
