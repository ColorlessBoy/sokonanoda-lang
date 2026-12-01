## 当前快照（2026-12-01 · M6 收口：站点入口回 main + 文档现状对齐）

站点分析课入口从 `agent/real-analysis-integration` 改回 `main`，单元数
171→177（中英文与 `llms.txt` 同步）。文档改为当前事实：`ROADMAP.md` §10.2
的 M6 标为完成，`README.md`、`courses/analysis/README.md` 与 `docs/RELEASE.md` 清掉
「发版被 LKA 挡住」的旧结论（0.99.0/0.100.0 已通过并发版）；`courses/analysis/ROUTE.md`
的单元表重算为 177。零 cargo 路径复验：`scripts/soko doctor --json`
ready，`scripts/soko grade playground.sokonanoda --json` rc=0（23 checked / 2 example /
4 open / 1 warning）。判据：`check-site.py` 10/10（`--browser` 12/12）、`docs-lint` rc=0、`status-lint` rc=0、
`notation-lint --root courses/analysis` rc=0（497 文件）、分析课全量门禁 rc=0（483 目标 /
4944 checked / 0 rejected / 0 solutions_open / 0 lib_open）。

## 当前快照（2026-11-30 · 分析课 M5c：完整区间可加性 + 面积函数连续性 · #189）

#189 补齐 #97 余下的两条 `ratRep` 层内容缺口：**完整区间可加性**（切点定位
`exists_segment` + 端点替换 `replaceLast` + 弱接缝 `cutTail_*_rel` + `hasIntegral_cat`）
与**面积函数连续性**（任意小正数、`close` 搬运、两个方向的差界、端点替换 +
`integral_continuous`）。分析课 175→**177** 单元（III.9 新增 176/177），新增
`IntegralCatLocate` / `IntegralCatReplace` / `IntegralCatTailRel` / `IntegralCatFull` /
`IntegralAreaCont`。判据：`check.py --only`（新单元与
解答）0 判负、`notation-lint` rc=0、`exercise-dataset build --check` clean；全量门禁交由 CI 复跑。Rolle / 中值定理 / 通用 Newton–Leibniz 仍是 `ratRep` 层数学边界，走 M7。
## 当前快照（2026-11-29 · 做题/知识卡编号恢复 · #161）

#161 恢复卡片首行编号：`buildLearnQuestionCard` 的 payload 首项加 `code`（= 引擎题号 =
`state.issued_qid`），client `questionCard` 渲染题号、`knowledgeCard` 渲染「知识卡 <id>」
（手工 `learn-card` 围栏的 `payload.code` / `payload.id` 同样生效）；等宽 12px tertiary
token、长编号换行不撑破卡片。host 53 · client smoke 52 全绿（含反向验证有两层）；证据
（真 DSH Web + CDP，Before/After light/dark/mobile）见
`reports/2026-11-29-card-id-display/README.md`。

