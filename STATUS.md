## 当前快照（2026-12-04 · C9.3 III.1 B2：序列与极限收口 7 KP / 28 题）

卷 III.1 单元80–83 落 7 个 KP、28 道 choice（L1 6 / L2 13 / L3 9；33 个 `kps` 引用、综合题 5），4 个 lesson、4 张知识卡、7 条术语。`source` 指向 `courses/analysis/units/III.1/unit80…83` 的声明行或单元边界注释，III.1 覆盖 17 绿 / 0 红，全库红 74（C9.2 欠账）。

验证：`validate.py` 0 问题 · `coverage.py` III.1 0 红 / 17 绿 · `text_lint` 0 errors / 45 warnings（基线外新增 0）· `card-lint` 0 违例 · `lesson-preflight --all` 0 blocker · `engine.py selftest` / `simulate` rc=0 · 分析课门禁 197 单元 / 5541 checked / 0 rejected · 集合论门禁 112 单元 / 2191 checked / 0 rejected · `notation-lint` rc=0 · `docs-lint` / `status-lint` / `budgets` / `check-site` rc=0 · exercise-dataset clean。

## 当前快照（2026-12-04 · C9.3 III.1 B1：序列与极限首波 10 KP / 40 题）

卷 III.1 单元73–79 落 10 个 KP、40 道 choice（L1 10 / L2 18 / L3 12；49 个 `kps` 引用、综合题 9），7 个 lesson、8 张知识卡、10 条术语。`source` 指向 `courses/analysis/units/III.1/unit73…79` 的声明行或 hint 行，III.1 覆盖 0 红 / 10 绿，全库红保持 74（新增 10 个 KP 全部转绿）。

验证：`validate.py` 0 问题 · `text_lint` 0 errors / 45 warnings（基线外新增 0）· `card-lint` 0 违例 · `lesson-preflight --all` 0 blocker · `engine.py selftest` / `simulate` rc=0 · 分析课门禁 197 单元 / 5541 checked / 0 rejected · `notation-lint` rc=0。

## 当前快照（2026-12-04 · #202 残留的 `Quot.exact` 旧说法）

#202 主体已由 `d2810b28b` 修正；本轮补齐题库、卡片与讲义的残留。`Quot.exact` 可用，卡住的是 `realRel` 只在 Cauchy 序列上自反，非 Cauchy 的杂点交不出整个 `Seq` 上的自反性。改动覆盖 II.4/II.6 的题库、知识卡与单元抬头，答案序号不变。

验证：`text_lint` 0 errors · `validate` 0 问题 · `card-lint` 0 违例 · `lesson-preflight` 0 blocker · `notation-lint` rc=0 · 分析课门禁 197 单元 / 5541 checked / 0 rejected · exercise-dataset clean。
