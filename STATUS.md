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

## 当前快照（2026-11-29 · 课堂笔记结构化导航（方案 A）· #159）

#159：owner 分支 `plw/solution` @ `bc505ab5` 收敛进 main：右栏笔记页顶部 sticky 导航
（章节 chips / 搜索 / 只看有错题 / 今天更新 / 目录抽屉 / 显示 N/M）、按章分组折叠、
「上次复习」小字、Markdown 导出两级目录。评审补修：`未分章` 的 `data-chapter` 与分组
同源、「今天更新」改本地日、目录跳转避开 sticky 条；过滤判据导出后由 `toString()`
嵌进 page script（host 49 · client smoke 47 全绿）。证据见
`reports/2026-11-29-class-notes-nav/README.md`。

