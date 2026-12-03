## 当前快照（2026-12-03 · 卷 I 序数题 B8 · C9.2 #100）

C9.2 B8 落 I.6 序数第一批：单元⑮⑯㊷80 的 9 个知识点，新增 40 道 choice
（L1 9 / L2 19 / L3 12；41 个 kps 引用、1 道综合题），4 张知识卡，
`lessons` 的 `questionTotal` 同步成 12 / 12 / 11 / 5。
判据：`validate.py` rc=0（449 题 / 195 KP / 111 lesson）；`coverage.py` 的 I.6
红 16→8（9 绿 / 8 红），全库红 99→91；`text_lint.py` 与 `card-lint.py` 0 违例；
`lesson-preflight.py --all` 0 blocker；`engine.py selftest` 与 `simulate` rc=0。
边界：不改课程画布/解答/lib，不碰 engine/kernel/front；B9 收 I.6 余下 8 个 KP。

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
