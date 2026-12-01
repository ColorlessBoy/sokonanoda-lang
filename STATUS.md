## 当前快照（2026-12-02 · C9.2 B7：I.5 序关系与良序 · #100）

B7 补齐 I.5 章：32 道选择题（L1 8 / L2 11 / L3 13；4 道综合），7 个 KP 全绿，
I.5 红 7→0；新增 3 张知识卡（`order-basics` / `well-founded-order` /
`order-embedding-subset`）。全库 441 题 / 432 可服务，红 99→92（余下 92 是
C9.2 的 I.4–I.13 预期欠账）。门禁：`validate.py` rc=0、`coverage.py` I.5 0 红、
`engine.py selftest` / `simulate` rc=0、`text_lint.py` 0 errors / 45 warnings、
`card-lint.py` 0 违例、`lesson-preflight.py --all` 0 blocker。下一批 B5（I.4 首波）。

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

