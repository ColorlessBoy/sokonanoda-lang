## 当前快照（2026-12-03 · 卷 II 章 II.6 首批：11 个知识点 / 44 题 · #101）

卷 II 章 II.6 的第一批落在单元55–61：有理数加法逆元、两次减法相加、`close`
与 `realRel` 的传递性、实数取负、加法下降义务与三元关系 `addRel`。题库新增
44 道选择题与 11 个知识点，全库 453 题 / 444 可服务、206 个知识点中
107 绿 99 红；II.6 本批 11 绿 0 红、综合题 9 道。`validate.py`、
`verify_batch.py`、`text_lint.py`、`card-lint.py`、`lesson-preflight.py`、
`engine.py selftest` 与`simulate`均 rc=0；`coverage.py` 仍 exit 1，
只因卷 I 的 I.4–I.13 尚待补题。下一批 II.6 B2。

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
