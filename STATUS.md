## 当前快照（2026-12-04 · C9.3 III.1 B1：序列与极限首波 10 KP / 40 题）

卷 III.1 单元73–79 落 10 个 KP、40 道 choice（L1 10 / L2 18 / L3 12；49 个 `kps` 引用、综合题 9），7 个 lesson、8 张知识卡、10 条术语。`source` 指向 `courses/analysis/units/III.1/unit73…79` 的声明行或 hint 行，III.1 覆盖 0 红 / 10 绿，全库红保持 74（新增 10 个 KP 全部转绿）。

验证：`validate.py` 0 问题 · `text_lint` 0 errors / 45 warnings（基线外新增 0）· `card-lint` 0 违例 · `lesson-preflight --all` 0 blocker · `engine.py selftest` / `simulate` rc=0 · 分析课门禁 197 单元 / 5541 checked / 0 rejected · `notation-lint` rc=0。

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
