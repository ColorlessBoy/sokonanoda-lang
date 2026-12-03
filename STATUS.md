## 当前快照（2026-12-04 · #202 残留的 `Quot.exact` 旧说法）

#202 主体已由 `d2810b28b` 修正；本轮补齐题库、卡片与讲义的残留。`Quot.exact` 可用，卡住的是 `realRel` 只在 Cauchy 序列上自反，非 Cauchy 的杂点交不出整个 `Seq` 上的自反性。改动覆盖 II.4/II.6 的题库、知识卡与单元抬头，答案序号不变。

验证：`text_lint` 0 errors · `validate` 0 问题 · `card-lint` 0 违例 · `lesson-preflight` 0 blocker · `notation-lint` rc=0 · 分析课门禁 197 单元 / 5541 checked / 0 rejected · exercise-dataset clean。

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
