## 当前快照（2026-12-04 · 卷 I/II 题库 11 批一次合入：I.4–I.6 + II.2–II.7 · C9.2/C9.3）

自动线积压的 11 个草稿 PR（#207–#209、#211–#214、#216、#218–#220）按分支合 main、
按条目三方合并后一次合入：题目/知识卡/lesson 按 id（lesson 按章+单元）并集，
生成物 `courses/exercise-dataset` 用 `build.py` 重建，统计数字按实测重算。
题库 **853 题 / 844 可服务**（choice 845 / short 5 / explain 3），**276 个 KP**
（202 绿 / 74 红；红 = I.4 余量、I.6、I.7、I.10–I.13 的预期欠账）；I.1–I.3、I.5、
I.8、I.9、II.1–II.7 全绿。判据：`validate.py` 0 问题、`exercise-dataset` clean、
`status-lint`/`docs-lint`/`budgets` 见 CI。下一批：I.7 与 I.10–I.13 补齐。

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
