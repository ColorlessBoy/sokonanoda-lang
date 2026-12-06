# CONTENT-PLAN —— 知识点 × 题目覆盖计划（卷 I 集合论）

> 一句话：**知识点是知识点，题目是题目；题目饱和性覆盖知识点。**
> 本计划的数字全部来自 `coverage.py` 的实测输出（2026-11-22），
> 不是拍脑袋估计；开发一批 → 跑一次覆盖率 → 红转绿后才算完成。

## 0. 现在在哪儿（2026-11-22 实测）

| 指标 | 实测 | 说明 |
|---|---|---|
| 知识点（`data/knowledge-points.json`） | **54** 个 | I.1 17 / I.2 20 / I.3 15 / I.6 1 / I.7 1（prep） |
| 题库（`data/questions.json`） | **78** 题 | choice 72 / short 4 / explain 2；level L1=22 L2=41 L3=15 |
| 已挂 `kps` | **98** 引用 / 综合题 **18** 道 | 一题可挂多个 KP，≥2 个算综合题 |
| 覆盖状态 | **绿 5 / 黄 2 / 红 47**（饱和率 **9.3%**） | 红 = 某个 L1/L2/L3 档低于 `saturation.min` |
| 章节综合题 | **18 / 29**（目标 ≈ KP 数 × 0.5） | I.1 6/9 · I.2 7/10 · I.3 5/8 · I.6 0/1 · I.7 0/1 |
| 硬缺口（min 不足） | **88 题** | I.1 27 / I.2 32 / I.3 29（L1 缺 22 / L2 缺 34 / L3 缺 32） |
| 到 target 的缺口 | **99 题** | I.1 28 / I.2 36 / I.3 34 / I.7 1（补完 min 后仍欠的 buffer） |

### B1 已合入实测（2026-11-22 11:32）

B1 的 40 题（I.1）已由 Lead 合入主库：题库 **78 → 118 题**（I.1 28→68 / I.2 28 / I.3 22），
kps 引用 **98 → 145**，综合题 **18 → 25**；`validate.py` OK、`engine.py selftest` 全绿、
`build_quiz.py` 重生成 118 题。覆盖变化：

| 指标 | B1 前 | B1 后 |
|---|---|---|
| 全库 绿/黄/红 | 5 / 2 / 47 | **21 / 1 / 32** |
| 饱和率 | 9.3% | **38.9%** |
| I.1 绿/黄/红 | 1 / 1 / 15 | **17 / 0 / 0** ✅ |
| I.1 缺口 | 28 | **0** |
| I.1 综合题 | 6/9 | 13/9（超额，可回填 I.2/I.3 综合题） |

下一步：B2（I.2，48 题）按 `data/_staging-b2.json` 暂存 → `verify_batch.py --chapter I.2`
（目标 I.2 红点清零）→ 合入后同口径复验。

### B2 已合入实测（2026-11-22 11:41）

B2 的 48 题（I.2）已由 Lead 合入主库：题库 **118 → 166 题**（I.1 68 / I.2 28→76 / I.3 22），
kps 引用 **145 → 196**，综合题 **25 → 28**；`validate.py` OK、`engine.py selftest` 全绿、
`build_quiz.py` 166 题。覆盖变化：

| 指标 | B2 前 | B2 后 |
|---|---|---|
| 全库 绿/黄/红 | 21 / 1 / 32 | **39 / 1 / 14** |
| 饱和率 | 38.9% | **72.2%** |
| I.2 绿/黄/红 | 2 / 0 / 18 | **20 / 0 / 0** ✅ |
| I.2 缺口 | 36 | **0** |
| I.2 综合题 | 7/10 | 10/10 ✅ |
| 剩余红 | I.2 18 + I.3 12 + prep 2 | **I.3 12 + prep 2（缺口 34）** |

下一步：B3（I.3，48 题）→ `data/_staging-b3.json` → `verify_batch.py --chapter I.3`
（目标 I.3 红点清零；另需把 I.6/I.7 prep 的 L1/L2 补上）。

### B3 已合入实测（2026-11-22 11:52）

B3 的 48 题（I.3）已由 Lead 合入主库：题库 **166 → 214 题**（I.1 68 / I.2 76 / I.3 22→70），
kps 引用 **196 → 247**，综合题 **28 → 31**；`validate.py` OK、`engine.py selftest` 全绿、
`build_quiz.py` 214 题。覆盖变化：

| 指标 | B3 前 | B3 后 |
|---|---|---|
| 全库 绿/黄/红 | 39 / 1 / 14 | **52 / 0 / 2** |
| 饱和率 | 72.2% | **96.3%** |
| I.3 绿/黄/红 | 2 / 1 / 12 | **15 / 0 / 0** ✅ |
| I.3 缺口 | 34 | **0** |
| I.3 综合题 | 5/8 | 8/8 ✅ |
| 剩余红 | I.3 12 + prep 2 | **仅 I.6/I.7 两个 prep KP** |

**B4 收口计划**（content-author 执行，product-manager 复核）：
- `_staging-b4-choice.json`：4 道 prep choice（kp.prep.ordinal 补 L1；kp.prep.choice 补 L1/L2）
  → `verify_batch.py` 目标 **红 2→0**；
- `_staging-b4-open.json`：3 道 open 题（short/explain，rubric 自判）→ Lead 按 validate + rubric 复核；
- 合入后全库应 **54 绿 / 0 黄 / 0 红**（饱和率 100%）。

### B4 已合入实测（2026-11-22 12:03）— **阶段 1 完成**

B4（4 choice prep + 3 open）由 Lead 合入：题库 **214 → 221 题**（I.1 69 / I.2 77 / I.3 75；
choice 212 + short 6 + explain 3），kps 引用 **257**、综合题 **34**。post-merge 复核：

| 指标 | 最终 |
|---|---|
| 知识点 | **54 / 54 绿、0 黄、0 红（饱和率 100.0%，内容门禁 GREEN）** |
| I.1 / I.2 / I.3 | 17/17、20/20、15/15 全绿；I.6/I.7 prep 也转绿 |
| 综合题 | 34（目标 29，超额 5） |
| open 题 | 9 道（short 6 + explain 3） |
| validate / selftest / build_quiz | OK / 全绿 / 221 题 |

**阶段 1（I.1–I.3）✅ 完成**：题库从 78 → 221 题，覆盖从 5 绿/47 红（9.3%）
到 **54 绿 / 0 红（100%）**；B1–B4 每批均经 `verify_batch.py` 结构+source 逐行+覆盖预测验收。
后续阶段（I.4–I.13）已由 **C9.1（2026-11-25）注册 KP**：107 个新 KP + 2 个既有 prep，
区间合计 109；bank 目标按 `KP × 4.5` = 493 题（`×1.2` 只作排期返工，不重复计入 bank）。
逐章 KP × 目标题量 × 批次见 §2.1。

阶段 1 的 54 个 KP 按 kind 看（历史读数，2026-11-22）：

| kind | KP 数 | 绿 | 红 | 说明 |
|---|---|---|---|---|
| definition | 27 | 4 | 23 | 定义型最缺 L1（回忆/展开）与 L3（辨析） |
| technique | 13 | 0 | 11 | 技巧型最缺 L2（动手用一次） |
| concept | 9 | 1 | 8 | 概念对比/边界 |
| boundary | 3 | 0 | 3 | 反例/不可证边界（排中、选择公理） |
| prep | 2 | 0 | 2 | I.6/I.7 预备（当前题库 0 题挂载） |

阶段 1 的 47 条红名单见当时的 `reports/coverage-<时间>.json`（`kps` 数组，`status:"red"`）。

### 0.1 C9.1 注册实测（2026-11-25）

I.4–I.13 的 KP 已注册（`data/knowledge-points.json` v4）：**新增 107 / 区间 109
（含 2 个既有 prep）**，课程 KP 总数 **161**。逐章实测：

| 章 | 单元 | KP（含 prep） | 新增 | bank 目标 ⌈KP×4.5⌉ | min L1/L2/L3 | 综合题目标 | 批次（题数） |
|---|---|---|---|---|---|---|---|
| I.4 | 12 | 17 | 17 | 77 | 6/26/17 | 9 | B5 40 + B6 37 |
| I.5 | 4 | 7 | 7 | 32 | 5/8/7 | 4 | B7 32 |
| I.6 | 13 | 17 | 16（+1 prep） | 77 | 12/21/16 | 9 | B8 40 + B9 37 |
| I.7 | 7 | 11 | 10（+1 prep） | 50 | 7/13/11 | 6 | B10 50 |
| I.8 | 4 | 4 | 4 | 18 | 2/4/4 | 2 | B11 18 |
| I.9 | 3 | 4 | 4 | 18 | 3/4/4 | 2 | B12 18 |
| I.10 | 12 | 16 | 16 | 72 | 11/17/16 | 8 | B13 40 + B14 32 |
| I.11 | 7 | 11 | 11 | 50 | 7/14/11 | 6 | B15 50 |
| I.12 | 7 | 8 | 8 | 36 | 5/9/8 | 4 | B16 36 |
| I.13 | 8 | 14 | 14 | 63 | 11/15/14 | 7 | B17 40 + B18 23 |
| **合计** | **77** | **109** | **107 + 2 prep** | **493** | **69/131/108** | **57** | **14 批** |

new KP 的 kind 分布（107 个）：definition 35 · concept 31 · technique 32 ·
boundary 8 · integration 1。区间 109 个里另含 2 个既有 prep。

> **为什么是 109 而不是草稿的 115**：115 是「1.49 KP/单元 × 77」的外推；逐单元
> 审计合并了 6 个与既有 KP 重复的条目（I.8 u19/u54 复述 I.3 的 `≼`/`≈`；I.9 u22
> 复述 I.3 的像/原像分配律；I.10 u78 的往返已由 `kp.i10.partition.equiv` 承载；
> I.6 u16 的 `≤` 没有单元支撑；I.6 u83 的无环性并入 `kp.i6.antisymm`），并补了
> 3 个审计发现的缺项（`kp.i7.union`、`kp.i13.kernel`、`kp.i13.wf.boundary`）。
> 实测 1.42 KP/单元，仍在原计划的 1.42–1.75 区间；**没有为凑 115 保留重复 KP**
> （重复 KP 会让 coverage 的「题挂 KP」变成同题重复记账）。

**当前覆盖（`coverage.py`，2026-11-25）**：161 KP → **绿 54 / 黄 0 / 红 107**
（饱和率 33.5%），exit 1；I.4–I.13 的 107 个新 KP 均无题，**这是 C9.1 的预期红**，
报告逐条点名（`reports/coverage-<时间>.json` 的 `kps[status=red]`）。C9.2/C9.3 按
§2.1 的批次补题后转绿；**不许**用降低 `min`、虚增 `target` 或删 KP 伪造绿色。
**2026-11-26 起这条读数已过时**：C9.2 先修了门禁口径并补完 B11/B12，见 §0.2。

### 0.2 C9.2 门禁修正 + B11/B12 已合入实测（2026-11-26）

**门禁修正（2026-11-24 审计的输入，扩题前先修）**

- `coverage.py` 现在**只统计可服务题**：遵守 `params.selection.exclude`（与
  `engine.py:257` 同口径）。旧口径把 9 道被排除题也算进覆盖，审计实测
  **218 题 / 51 绿 / 3 红**；修正后如实为 3 红（`kp.i1.classical` 缺 L3、
  `kp.i1.compl` 缺 L1、`kp.i2.order.partial` 缺 L1），已用 3 道新题补齐
  （`I.1.classical-4` / `I.1.compl-4` / `I.2.partial-5`），**存量 54 个 KP 已全绿**。
- 全库 **6 道题**的 `source` 不合规（`prelude` 路径 / 空行 / 无 `文件:行号`）已修成
  课程内可核验的行；`source` 检查现在同时进 `validate.py`（全库）与
  `verify_batch.py`（当批），共用 `source_check.py`；CI 的 `gates-course`
  在重活之前跑 `validate.py`（2026-11-26 接线）。
- `verify_batch.py` 新批判红：含中文选项 8–60 字、正确项不超最长干扰项 15 字
  （长度泄漏答案）、`why` ≥2 句；`text_audit.py` 对全库给同一口径的报告。
  **存量欠账**（本批未清洗）：`why.short` 216 道、`option.length-leak` 98 道、
  `option.length` 71 道——留给后续批次按章清洗，不阻塞覆盖。

**B11（I.8）+ B12（I.9）已合入实测（2026-11-26）**

| 指标 | 合入前 | 合入后 |
|---|---|---|
| 题库（全库 / 可服务） | 230 / 221 | **266 / 257** |
| 知识点 绿/黄/红 | 54 / 0 / 107 | **62 / 0 / 99** |
| 饱和率 | 33.5% | **38.5%** |
| I.8 | 0 绿 / 4 红，0 题 | **4 绿 / 0 红，18 题（综合 3/2）** |
| I.9 | 0 绿 / 4 红，0 题 | **4 绿 / 0 红，18 题（综合 2/2）** |
| 新增（本批） | — | 36 题（choice 36；L1 5 / L2 18 / L3 13）、21 + 20 个 kps 引用 |
| 知识卡 | 12 张 | **16 张**（I.8 / I.9 各 2 张） |

- 两批均过 `verify_batch.py --chapter`（收口批 0 红）、`validate.py`、`coverage.py`
  （I.8/I.9 0 红）、`engine.py selftest` / `simulate`。
- 每题 `source` 都逐条打开核过（36/36），4 道 `ch` 题、2 道 `product.ac` 题、
  1 道 `family.mono` 空族题的措辞已按课程原文的边界收紧。
- 剩余红 99：I.4 17 · I.5 7 · I.6 16 · I.7 10 · I.10 16 · I.11 11 · I.12 8 · I.13 14。
  下一批按 §2.1 的 B5（I.4 首波）或 B7（I.5 收口，32 题可一次清零）。

### 0.3 B5（I.4 首波）已落盘实测（2026-12-02）

| 指标 | 合入前 | 合入后 |
|---|---|---|
| 题库（全库 / 可服务） | 409 / 400 | **449 / 440** |
| 知识点 绿/黄/红 | 96 / 0 / 99 | **106 / 0 / 89** |
| I.4 | 0 绿 / 17 红，0 题 | **10 绿 / 7 红，40 题（综合 5/9）** |
| 新增（本批） | — | 40 题（choice 40；L1 2 / L2 17 / L3 21）、45 个 kps 引用 |
| 知识卡 | 35 张 | **38 张**（I.4 三张：`i4-universe-russell` / `i4-refutation` / `i4-synthesis-proofread`） |

- 40 道题覆盖 u11–u57 的 10 个 KP，全部达到 `target`：univ 5 · russell 3 · synthesis 6 ·
  proofread 5 · forall 4 · subset 4 · exists 4 · eq 5 · sdiff 5 · nonempty 4。
- `verify_batch --no-coverage` rc=0；`coverage.py` 实测 I.4 红 17→7、绿 0→10、
  缺口 67→28、综合 5/9（余下 4 道综合题归 B6）。
- 下一批：B6（I.4 收口，37 题，7 KP）或 B13（I.10 首波，40 题）。

### 0.3 C9.3 II.3 已落盘实测（2026-12-03）—— **有理数的性质收口**

范围：II.3 全部 6 个单元（序、严格序、负元、减法、绝对值、幂）。新增 **9 KP / 36 题**
（choice 36；L1 6 / L2 19 / L3 11；45 个 kps 引用、综合题 9），6 个 lesson、6 张知识卡、
9 条 glossary 术语。source 落在 `unit29…`–`unit34…`，逐条打开核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 409 / 400 | **445 / 436** |
| 知识点 绿/黄/红 | 96 / 0 / 99 | **105 / 0 / 99** |
| II.3 覆盖 | 0 KP（未注册） | **9 绿 / 0 黄 / 0 红**，缺口 0 |
| II.3 综合题 | — | **9 / 目标 5** |
| 全库红 | 99（C9.2 待做章） | **99（未变；II.3 已全绿）** |

- 门禁：`verify_batch.py --chapter II.3` 通过；`validate.py` 0 错；`coverage.py` 的
  II.3 红 0、绿 9；`text_lint.py` 0 errors（基线外新增 0）；`card-lint.py` 0 违例；
  `lesson-preflight.py --all` 0 blocker；`engine.py selftest` / `simulate` 通过。
- 下一批按 §2.2 接 II.4（有理 Cauchy 序列与实数载体，2 批）。

### 0.4 B6（I.4 收口）已落盘实测（2026-12-06）

范围：I.4 单元87–95 的 7 个 KP（复合单射/满射/双射、复合层等式、逆映射、Cantor 对角线与
其一般形态）。新增 **37 道 choice**（L1 8 / L2 17 / L3 12；42 个 `kps` 引用、综合题 5），
7 个 lesson 的 `questionTotal` 同步为 6/5/5/6/5/5/5。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1522 / 1513 | **1559 / 1550** |
| 知识点 绿/黄/红 | 369 / 0 / 74 | **376 / 0 / 67** |
| I.4 覆盖 | 10 绿 / 7 红，40 题 | **17 绿 / 0 红，77 题** |
| I.4 综合题 | 5 / 目标 9 | **10 / 目标 9** |
| 本批 KP 覆盖 | 0/4 七条 | **comp.inj 6 · comp.surj 6 · comp.bij 6 · comp.eq 6 · inverse 6 · diag 6 · diag.general 6** |

- 门禁：`verify_batch.py --chapter I.4` rc=0（结构、source、覆盖预测全过）；`validate.py`
  0 问题；`coverage.py` 的 I.4 红 0、绿 17；`text_lint.py`
  0 errors / 45 warnings（基线外新增 0）；`card-lint.py` 0 违例；`lesson-preflight --all`
  0 blocker；`engine.py selftest` 与 `simulate --questions 50` rc=0；dataset clean。
- source 抽检：按 level 分层打开 8 条，行号与答案均可由单元声明核验。
- 下一批：B9（I.6 收口，8 KP / 37 题）。

## 1. 估算：需要开发多少题

**口径（2026-11-25 修正）**：**bank 目标 = KP 数 × 4.5**
（`4` = 每 KP 平均题数；`0.5` = 章级综合题，一题挂 ≥2 KP）。
`×1.2` 只是**排期返工系数**（写题→核验→改 rubric），**不重复计入 bank 规模**。

| 范围 | 唯一 KP | bank 目标 | 已写题 | 覆盖状态 |
|---|---|---|---|---|
| I.1–I.3 + prep | 54 | 243 | 227 | 54/54 绿（阶段 1，2026-11-22） |
| I.4–I.13（含同一批 2 个 prep） | 109 | 493 | 0 | 0/109 绿（C9.1 预期红） |
| 全课程去重 | 161 | ≈ 725（逐章取整 728） | 227 | 54 绿 / 107 红 |

> 阶段 1 的 227 题已满足其 saturation 口径（54 绿）；bank 口径的 243 只是规划上限，
> 不是硬缺口。全课程 bank 目标按 161×4.5 ≈ 725；逐章取整合计 728（2 个 prep 在
> 区间表里各计一次）。`×1.2` 后的排期工作量约 870 题当量，不改变 bank 规模。

## 2. 分阶段计划（每批 ≤50 题，一批一次验收）

| 批次 | 范围 | 目标题量 | 重点 | 验收判据（全过才算完成） |
|---|---|---|---|---|
| **B1 ✅** | **I.1 饱和** | **40**（本文件 §3 已列清单） | 27 个 min 缺口 + 3 综合题 + 10 强化 | ✅ 已合入：I.1 17 绿/0 黄/0 红；抽检通过 |
| **B2 ✅** | I.2 饱和 | 48 | 32 min 缺口 + 3 综合题 + 13 强化 | ✅ 已合入：I.2 20 绿/0 黄/0 红、综合 10/10 |
| **B3 ✅** | I.3 饱和 | 48 | 29 min 缺口 + 3 综合题 + 16 强化 | ✅ 已合入：I.3 15 绿/0 黄/0 红、综合 8/8 |
| B4 | I.1–I.3 收口 | 43 | 黄转绿、prep（I.6/I.7）补 L1/L2、综合题补到 27/29 | 三章全绿或黄 ≤2 且有记账；综合 27+ |
| **B4** | 收口（prep + open） | 7 | 4 prep choice（补 I.6/I.7 的 L1/L2）+ 3 open（short/explain，rubric） | 全库 54 绿 / 0 黄 / 0 红 |
| **阶段 1 ✅ 小计** | I.1–I.3 | **179** | ✅ 完成：221 题、54/54 绿、0 红、饱和率 100% | |
| **阶段 2（C9.1 已注册 KP）** | I.4–I.13 | **493**（bank 口径） | 论域/悖论/序数/AC-ZF/基数/集族/闭包/集合代数/幂集/关系代数 | 每批 `verify_batch` + 收口批目标章 0 红（首波例外见 §2.1）；逐章表见 §2.1 |

### 2.1 阶段 2 批次表（C9.1 实测；C9.2/C9.3 的出题输入）

**批次边界**：常规批 **40–50 题**，任何批 **≤50**；单章目标 <40（I.8 18 · I.9 18 ·
I.12 36）整章一批；多批章的**收口批**可 <40（I.4 37 · I.6 37 · I.10 32 · I.13 23）。
**不跨章拼批**：`verify_batch.py --chapter` 按单章预测红/绿，跨章拼批会互相拖红。
KP 波次是**出题顺序**（注册已在 C9.1 一次完成）：同一波次的 KP 与该批题一起把
该章推到 0 红；不是「先注册、后出题」的两步。

**多批章的首波**（B5/B8/B13/B17）该章还有后续波，`verify_batch.py` 的「目标章
0 红」**不可能**满足 ⇒ 首波用 `--no-coverage`（结构/source/kps 引用仍逐条判），
**收口批**（B6/B9/B14/B18）必须跑完整 `--chapter` 并 0 红。这是 C9.1 一次性注册
全部 KP 的直接后果（`coverage.py` 对 0 题 KP 判红）；若改按波次注册 KP，首波也能
0 红，但注册表就只覆盖部分 KP，违背本 ticket「为 I.4–I.13 注册」的验收。

| 批次 | 章 | 题数 | KP 波次（出题顺序） | 该批验收（全过才算完成） |
|---|---|---|---|---|
| **B5 ✅** | I.4 | 40 | u11–u57（10 KP） | ✅ 已落盘（2026-12-02）：I.4 红 17→7、绿 0→10；详见 §0.3 |
| **B6 ✅** | I.4 | 37 | u87–u95（7 KP） | ✅ 已落盘（2026-12-06）：I.4 红 7→0、绿 10→17；详见 §0.4 |
| B7 | I.5 | 32 | 全章 7 KP | `--chapter I.5`；合入后 **I.5 0 红** |
| **B8 ✅** | I.6 | 40 | u15–u80（8 新 + 1 prep） | ✅ 首波已落盘（2026-12-03）：I.6 9 绿 / 8 红、40 题；详见 §2.1.1 |
| B9 | I.6 | 37 | u81–u111（8 KP） | 同上；合入后 **I.6 0 红** |
| B10 | I.7 | 50 | 全章 10 新 + 1 prep | `--chapter I.7`；合入后 **I.7 0 红** |
| **B11 ✅** | I.8 | 18 | 全章 4 KP | ✅ 已合入（2026-11-26）：I.8 4 绿 / 0 红、综合 3/2；详见 §0.2 |
| **B12 ✅** | I.9 | 18 | 全章 4 KP | ✅ 已合入（2026-11-26）：I.9 4 绿 / 0 红、综合 2/2；详见 §0.2 |
| B13 | I.10 | 40 | u24–u27（10 KP） | `--chapter I.10 --sample 8 --no-coverage`（首波）+ `coverage.py`；该波 10 KP 转绿，I.10 红 16→6（B14 收口） |
| B14 | I.10 | 32 | u43–u86（6 KP） | 同上；合入后 **I.10 0 红** |
| B15 | I.11 | 50 | 全章 11 KP | `--chapter I.11`；合入后 **I.11 0 红** |
| B16 | I.12 | 36 | 全章 8 KP | `--chapter I.12`；合入后 **I.12 0 红** |
| B17 | I.13 | 40 | u36–u40（10 KP） | `--chapter I.13 --sample 8 --no-coverage`（首波）+ `coverage.py`；该波 10 KP 转绿，I.13 红 14→4（B18 收口） |
| B18 | I.13 | 23 | u41–u52（4 KP） | 同上；合入后 **I.13 0 红** |

#### 2.1.1 B8 已落盘实测（2026-12-03，待审）—— I.6 首波

范围：I.6 的单元⑮⑯㊷80，新增 40 题（choice 40；L1 9 / L2 19 / L3 12；41 个
kps 引用、综合题 1），4 张知识卡，4 个 lesson 的 `questionTotal` 同步。
`verify_batch.py --batch data/_staging-b8.json --chapter I.6 --sample 12 --no-coverage`
rc=0（首波，按 §2.1 的例外不加覆盖判据）。

| 指标 | 前 | 后 |
|---|---|---|
| 题库（全库 / I.6） | 409 / 0 | **449 / 40** |
| I.6 绿/黄/红 | 1 / 0 / 16 | **9 / 0 / 8** |
| 全库红 | 99 | **91** |
| 知识卡 | 35 | **39** |

I.6 余下 8 个红是 B9 的范围：`succ.spec` · `succ` · `acc` · `ind` · `trichotomy` ·
`rec` · `choice` · `nat`。综合题目标 9 道，本批只有 1 道，余下 8 道归 B9。

**每章单条验收命令**（把 `I.4` / `b5` 换成实际章/批）：

```bash
cd courses/set-theory/knowledge
# 多批章首波（B5/B8/B13/B17）加 --no-coverage；收口批（B6/B9/B14/B18）全跑
python3 verify_batch.py --batch data/_staging-b5.json --chapter I.4 --sample 8
python3 coverage.py --json | python3 -c 'import json,sys; c=json.load(sys.stdin)["chapters"]["I.4"]; print(c["red"],c["yellow"],c["green"]); sys.exit(0 if c["red"]==0 else 1)'
```

**source 可复查规则**（每题落笔即定，不允许事后补假行号）：`source` 写
`courses/set-theory` 相对路径 + `:行号`（如 `units/I.4/unit11-universe-russell.sokonanoda:83`）；
行号必须是打开文件核过的**非空真实行**，答案/`why` 能由该行（含紧邻上下文）核验；
`verify_batch.py` 只查文件/行号存在，**语义核验靠人**：每批按 level 分层抽 ≥10%
（`--sample 8` 给出样本），逐条打开核答案；写不出来源的题进 §4「暂缓题记账」，
不许编假 source 混过 validate。细则见 `SCHEMA.md` §2.5。

**lessons 同步**：每批合入时把该单元 `questionTotal` 与 `knowledgePoints` 更新到
`data/lessons.json`；`validate.py` 已把「KP title/kind 与 lessons 一致 / questionTotal
等于真实题数 / 每个 KP 至少出现在一个 lesson」钉成判据（C9.1 新增）。


**每批固定动作**（写进批次 checklist）：

1. 按清单写题（open 题同时写 `rubric` + `reference`，keywords 必须来自 `reference` 原词）；
2. 每题 `kps` 至少 1 个（综合题 ≥2），`source` 落**可打开核验的文件:行号**（新行号写题时同步补）；
3. `python3 validate.py`（kps 引用/章节归属/综合题结构）；
4. `python3 coverage.py`（**收口批**本章零红；首波见 §2.1 的 `--no-coverage` 例外；红则回到第 1 步）；
5. 抽检 ≥10% 题目的 `source` 行号真实存在且答案能由该处核验（禁止凭印象改答案）；
6. `python3 engine.py selftest`（引擎自检）+ 若有新 open 题：同一批用 `engine.py answer --text <rubric 关键词>` 自测判分。

**写不进库的先记账**：如果某题必须等新引理/新单元行号（例如 I.3 的 Cantor–Bernstein
需要 `lib/Choice` 的现成结论），在 §4「暂缓题记账」表登记（题号/KP/level/source 候选/
阻塞原因），**不许先编一个假 source 混过 validate**。

### 2.2 阶段 3：卷 II/III 分析课（C9.3，2026-11-26 起）

**题库是一份、课是多门**：卷 II/III 的 KP、题目、lesson、卡片与术语直接进本目录的
`data/`，用同一套 `validate.py` / `coverage.py` / `verify_batch.py` / `engine.py`，
**不复制第二套工具**。跨课程题目的 `source` 写仓库根相对路径
（`courses/analysis/units/…:行号`），`verify_batch.py` 会回退到仓库根解析。

**换算口径**：分析课 177 单元（卷 II 72、卷 III 105；含 2026-11-30 的单元176/177）；按
**1.5 KP/单元**估算 **266 个 KP**（区间 240–290），bank 目标按 **KP × 4.0**
（技术课每 KP 题量略低于卷 I 的 4.5）估算 **≈ 1064 题**（区间 900–1300），按
40–50 题/批约 **30 批**（区间 20–30）。最终以注册表实测为准，**不锁计数**。

| 章 | 单元 | KP 估算 | bank 目标 | 批次 | 状态 |
|---|---:|---:|---:|---:|---|
| II.1 整数：从 ℕ 到 ℤ | 19 | 29 | 116 | 3 | **B1–B5 完成（143 题 / 34 KP / 单元①–⑲）** |
| II.2 有理数：从 ℤ 到 ℚ | 9 | 14 | 56 | 2 | **B1–B2 完成（56 题 / 14 KP / 单元⑳–㉘）** |
| II.3 有理数的性质 | 6 | 9 | 36 | 1 | **B1 完成（36 题 / 9 KP / 单元㉙–㉞）** |
| II.4 有理 Cauchy 序列与实数载体 | 10 | 15 | 60 | 2 | **B1–B2 完成（68 题 / 15 KP / 单元㉟–㊹）** |
| II.5 ℝ 的商、代数与序 | 10 | 15 | 60 | 2 | **完成（60 题 / 15 KP / 单元㊺–54）** |
| II.6 实数的商与完备性 | 14 | 21 | 84 | 2 | **B2 完成（单元62–68 / 11 KP / 44 题；B1 见 #218）** |
| II.7 数系综合与读证明 | 4 | 6 | 24 | 1 | **完成（6 KP / 24 题）** |
| III.1 序列与极限 | 11 | 17 | 68 | 2 | **B1–B2 完成（单元73–83 / 17 KP / 68 题）** |
| III.2 扩展实数、上下确界与单调收敛 | 7 | 11 | 44 | 1 | **B1 完成（44 题 / 11 KP / 单元84–90）** |
| III.3 子序列、极限点与上下极限 | 9 | 14 | 56 | 2 | **B1–B2 完成（单元91–99 / 14 KP / 56 题）** |
| III.4 Cauchy 序列与完备性 | 10 | 15 | 60 | 2 | **B1–B2 完成（单元100–109 / 15 KP / 60 题）** |
| III.5 级数 | 14 | 21 | 84 | 2 | **B1–B2 完成（单元110–123 / 21 KP / 84 题）** |
| III.6 连续函数 | 16 | 24 | 96 | 2 | **B1–B2 完成（单元124–139 / 24 KP / 96 题）** |
| III.7 微分 | 11 | 17 | 68 | 2 | **B1–B2 完成（单元140–150 / 17 KP / 69 题）** |
| III.8 Riemann 积分 | 16 | 24 | 96 | 2 | **B1–B2 完成（单元151–166 / 24 KP / 96 题）** |
| III.9 综合、读证明、小项目 | 11 | 14 | 56 | 2 | **B1–B2 完成（单元167–177 / 24 KP / 96 题）** |
| **合计** | **177** | **266** | **1064** | **30** | |

**C9.3 的落盘约定**（与 C9.1 的「一次注册全部 KP」不同）：

1. **KP 与题同波落盘**：每一波只注册本波要出题的 KP，并在同一改动里补 lesson
   与 `questionTotal`。这样分析课的每一章在落盘后**立即 0 红**，不会长期挂着
   预期红；C9.1 的一次性注册是它为「注册全部 I.4–I.13」这一验收目标做的选择，
   C9.3 不必复制。
2. **id 与 unit**：`II.1.<slug>-<n>`（题）、`kp.ii1.<slug>`（KP）；`unit` 取
   `course.json` 的单元标题去掉「单元」前缀（如 `① 整数与商构造`），lesson 必须
   用同一个字符串。
3. **source**：`courses/analysis/units/<章>/<文件>.sokonanoda:行号`，行号必须是
   落笔时打开文件核过的非空行；优先引用定义行 / 定理行 / 练习行 / 单元头部边界
   注释。每批按 level 分层抽 ≥10% 逐条打开核答案。
4. **边界**：不改 `courses/analysis` 的画布/解答/lib，不改 `engine.py`/kernel；
   发现课程内容缺口记 `courses/analysis` 的 gaps，不在题库里改课程事实。

#### B1–B5 已落盘实测（2026-11-26，待审）—— **II.1 章收口**

范围：II.1 全部 19 个单元（商构造、ℕ 算术、整数运算代表元与良定义性、
乘法单位元/良定义性/交换律、整数序代表元/良定义性/序公理、ℕ 序与消去、
取负下降）。新增 **34 KP / 143 题**（choice 143；L1 21 / L2 79 / L3 43；
179 个 kps 引用、综合题 31），19 个 lesson、3 张知识卡、19 条 glossary 术语。
source 落在 `unit01…`–`unit19…`，逐条打开核过。

| 指标 | B1 前 | B1 后 |
|---|---|---|
| 题库 | 227 题 / 3 章 | **370 题 / 4 章** |
| II.1 覆盖 | 0 KP（未注册） | **34 绿 / 0 黄 / 0 红**，缺口 0 |
| II.1 综合题 | — | **31 / 目标 17** |
| 全库红 | 107（C9.2 预期） | **107（C9.2 的 I.4–I.13 仍无题）** |

#### II.7 已落盘实测（2026-12-04）—— **数系综合与读证明**

范围：II.7 全部 4 个单元（数系链的嵌入与保序、加法迁移、商的代价、
完备性盘点）。新增 **6 KP / 24 题**（choice 24；L1 5 / L2 12 / L3 7；
27 个 kps 引用、综合题 3），4 个 lesson、4 张知识卡、6 条 glossary 术语。
source 落在 `unit69…`–`unit72…`，逐条打开核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库 | 409 题 / 6 章 | **433 题 / 7 章** |
| II.7 覆盖 | 0 KP（未注册） | **6 绿 / 0 黄 / 0 红**，缺口 0 |
| II.7 综合题 | — | **3 / 目标 3** |
| 全库红 | 99（C9.2 预期） | **99（I.4–I.13 的预期欠账）** |

#### III.1 B1 已落盘实测（2026-12-04）—— 序列与极限首波

范围：III.1 单元73–79（ε-N 定义、极限唯一、极限与序、加法群、有界性、夹逼、保号性）。
新增 **10 KP / 40 题**（choice 40；L1 10 / L2 18 / L3 12；49 个 kps 引用、综合题 9），
7 个 lesson、8 张知识卡、10 条 glossary 术语。source 落在
`courses/analysis/units/III.1/unit73…`–`unit79…`，逐条打开核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 853 / 844 | **893 / 884** |
| 知识点 绿/黄/红 | 202 / 0 / 74 | **212 / 0 / 74** |
| III.1 覆盖 | 0 KP（未注册） | **10 绿 / 0 黄 / 0 红**，缺口 0 |
| III.1 综合题 | — | **9 / 目标 5** |
| 全库红 | 74（C9.2 欠账） | **74（未变；III.1 已全绿）** |

下一批：III.1 B2（单元80–83：平移、尾部等价、单调序列与 LUB、收敛 ⇒ Cauchy），
见下节实测。

#### III.1 B2 已落盘实测（2026-12-04）—— 序列与极限收口

范围：III.1 单元80–83（平移、尾部等价、单调序列与上确界、收敛 ⇒ Cauchy）。
新增 **7 KP / 28 题**（choice 28；L1 6 / L2 13 / L3 9；33 个 kps 引用、综合题 5），
4 个 lesson、4 张知识卡、7 条 glossary 术语。source 落在
`courses/analysis/units/III.1/unit80…`–`unit83…` 的声明行或单元边界注释，
逐条打开核过；按 level 分层抽检 8 题。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 893 / 884 | **921 / 912** |
| 知识点 绿/黄/红 | 212 / 0 / 74 | **219 / 0 / 74** |
| III.1 覆盖 | 10 绿 / 0 黄 / 0 红 | **17 绿 / 0 黄 / 0 红**，缺口 0 |
| III.1 综合题 | 9 / 目标 5 | **14 / 目标 9** |
| 全库红 | 74（C9.2 欠账） | **74（未变；III.1 已全绿）** |

下一批：III.2 扩展实数、上下确界与单调收敛（11 KP / 44 题，单批收口）。

#### III.2 B1 已落盘实测（2026-12-04）—— 扩展实数与上下确界

范围：III.2 全部 7 个单元（单元84–90：上确界唯一、下确界唯一、扩展实数序、
扩展上确界与下确界、两套界的桥）。新增 **11 KP / 44 题**（choice 44；L1 7 / L2 26 /
L3 11；53 个 kps 引用、综合题 9），7 个 lesson、11 张知识卡、11 条 glossary 术语。
source 落在 `courses/analysis/units/III.2/unit84…`–`unit90…` 的声明行、hint 行与
`courses/analysis/lib/{Order,ExtReal,ExtRealOrder}.sokonanoda`；按 level 分层抽检 9 题逐条打开核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 921 / 912 | **965 / 956** |
| 知识点 绿/黄/红 | 219 / 0 / 74 | **230 / 0 / 74** |
| III.2 覆盖 | 0 KP（未注册） | **11 绿 / 0 黄 / 0 红**，缺口 0 |
| III.2 综合题 | — | **9 / 目标 6** |
| 全库红 | 74（C9.2 欠账） | **74（未变；III.2 已全绿）** |

下一批：III.3 子序列、极限点与上下极限（14 KP / 56 题，分两批）。

#### III.3 B1 已落盘实测（2026-12-04）—— 子序列、极限点与上下极限首波

范围：III.3 单元91–95（子序列轨道、极限点、上极限、下极限、子序列的极限点与上下极限）。
新增 **9 KP / 36 题**（choice 36；L1 9 / L2 18 / L3 9；43 个 `kps` 引用、综合题 7），
5 个 lesson、9 张知识卡、8 条 glossary 术语。source 落在
`courses/analysis/units/III.3/unit91…`–`unit95…` 的声明行、hint 行与单元边界注释；
按 level 分层抽检 9 题逐条打开核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 965 / 956 | **1001 / 992** |
| 知识点 绿/黄/红 | 230 / 0 / 74 | **239 / 0 / 74** |
| III.3 覆盖 | 0 KP（未注册） | **9 绿 / 0 黄 / 0 红**，缺口 0 |
| III.3 综合题 | — | **7 / 目标 5** |
| 全库红 | 74（C9.2 欠账） | **74（未变；III.3 已全绿）** |

下一批：III.3 B2（单元96–99：常数界、尾部等价、上下极限与收敛、Cauchy 序列的极限点），
见下节实测。

#### III.3 B2 已落盘实测（2026-12-04）—— 子序列与上下极限收口

范围：III.3 单元96–99（上下极限与常数界、尾部等价、上下极限与收敛、Cauchy 序列的极限点）。
新增 **5 KP / 20 题**（choice 20；L1 5 / L2 10 / L3 5；27 个 `kps` 引用、综合题 6），
4 个 lesson、5 张知识卡、7 条 glossary 术语。source 落在
`courses/analysis/units/III.3/unit96…`–`unit99…` 的声明行与边界注释，以及
`courses/analysis/lib/{Limsup,Liminf,Tail,Subseq}.sokonanoda` 的引理行；
按 level 分层抽检 6 题逐条打开核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1001 / 992 | **1021 / 1012** |
| 知识点 绿/黄/红 | 239 / 0 / 74 | **244 / 0 / 74** |
| III.3 覆盖 | 9 绿 / 0 黄 / 0 红 | **14 绿 / 0 黄 / 0 红**，缺口 0 |
| III.3 综合题 | 7 / 目标 5 | **13 / 目标 7** |
| 全库红 | 74（C9.2 欠账） | **74（III.3 已全绿）** |

下一批：III.4 B1（单元100–104：Cauchy 的尾部参照形式、有界性、定向与跳跃形式、
实数相等与差趋于零、极限类的定义与唯一性），见下节实测。

#### III.4 B1 已落盘实测（2026-12-05）—— Cauchy 序列的尾部与有界性

范围：III.4 单元100–104（Cauchy 的尾部参照形式、Cauchy 序列有界、
平移与加常数保持有界、定向形式、尾部跳跃形式、实数相等与差趋于零、
极限类的定义与唯一性）。新增 **8 KP / 32 题**（choice 32；L1 5 / L2 16 / L3 11；
36 个 `kps` 引用、综合题 4），5 个 lesson、8 张知识卡、8 条 glossary 术语。
source 落在 `courses/analysis/units/III.4/unit100…`–`unit104…` 的声明行、
hint 行与单元边界注释；按 level 分层抽检 10 题逐条打开核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1021 / 1012 | **1053 / 1044** |
| 知识点 绿/黄/红 | 244 / 0 / 74 | **252 / 0 / 74** |
| III.4 覆盖 | 0 KP（未注册） | **8 绿 / 0 黄 / 0 红**，缺口 0 |
| III.4 综合题 | — | **4 / 目标 4** |
| 全库红 | 74（C9.2 欠账） | **74（III.4 已全绿）** |

下一批：III.4 B2（单元105–109：极限加法的估计、极限类的加 / 取负 / 减、
完备性收口），预期 7 KP / 28 题。

#### III.4 B2 已落盘实测（2026-12-05）—— 极限类的运算与完备性收口

范围：III.4 单元105–109（两条差界相加与误差对齐、和的收敛、极限类对加法封闭、
取负翻转序、极限类的减法、有极限的序列是 Cauchy、Cauchy 序列存在唯一的极限类）。
新增 **7 KP / 28 题**（choice 28；L1 7 / L2 14 / L3 7；32 个 `kps` 引用、综合题 4），
5 个 lesson、7 张知识卡、7 条 glossary 术语。source 落在
`courses/analysis/units/III.4/unit105…`–`unit109…` 的声明行与 `soko:hint` 行；
28 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1053 / 1044 | **1081 / 1072** |
| 知识点 绿/黄/红 | 252 / 0 / 74 | **259 / 0 / 74** |
| III.4 覆盖 | 8 绿 / 0 黄 / 0 红 | **15 绿 / 0 黄 / 0 红**，缺口 0 |
| III.4 综合题 | 4 / 目标 8 | **8 / 目标 8** |
| 全库红 | 74（C9.2 欠账） | **74（III.4 已全绿）** |

随后落盘：III.5 B1（单元110–114：有限和、拆分与级数首波；按 §2.3 的批次表）。

#### III.5 B1 已落盘实测（2026-12-05）—— 有限和与级数首波

范围：III.5 单元110–114（前 n 项和的递归与计算规则、归纳证明、取负与逐项相加、
拆分与望远镜、逐项比较、部分和序列与可和/和类、通项趋于零、尾块与 Cauchy 判别）。
新增 **10 KP / 40 题**（choice 40；L1 6 / L2 21 / L3 13；45 个 `kps` 引用、综合题 5），
5 个 lesson、10 张知识卡、10 条 glossary 术语。source 落在
`courses/analysis/units/III.5/unit110…`–`unit114…` 的声明行与 `soko:hint` 行；
40 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1081 / 1072 | **1121 / 1112** |
| 知识点 绿/黄/红 | 259 / 0 / 74 | **269 / 0 / 74** |
| III.5 覆盖 | 0 KP（未注册） | **10 绿 / 0 黄 / 0 红**，缺口 0 |
| III.5 综合题 | — | **5 / 目标 5** |
| 全库红 | 74（C9.2 欠账） | **74（III.5 已全绿）** |

#### III.5 B2 已落盘实测（2026-12-05）—— 级数的线性、判别与尾块收口

范围：III.5 单元115–123（可和级数的加法、取负与减法、非负项部分和单调、有限和
绝对值界、比较判别法、绝对收敛、望远镜级数、级数尾块、尾块判别反方向、交换前两项）。
新增 **11 KP / 44 题**（choice 44；L1 11 / L2 22 / L3 11；51 个 `kps` 引用、综合题 7），
9 个 lesson、11 张知识卡、11 条 glossary 术语。source 落在
`courses/analysis/units/III.5/unit115…`–`unit123…` 的声明行；
44 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1121 / 1112 | **1165 / 1156** |
| 知识点 绿/黄/红 | 269 / 0 / 74 | **280 / 0 / 74** |
| III.5 覆盖 | 10 绿 / 0 黄 / 0 红 | **21 绿 / 0 黄 / 0 红**，缺口 0 |
| III.5 综合题 | 5 / 目标 5 | **12 / 目标 11** |
| 全库红 | 74（C9.2 欠账） | **74（III.5 已全绿）** |

#### III.6 B1 已落盘实测（2026-12-05）—— 连续函数首波

范围：III.6 单元124–131（函数极限的 ε-δ 定义、连续与复合、序列判据、
函数极限与连续函数的和差取负、单侧极限、一致连续、一致连续与 Cauchy 序列）。
新增 **12 KP / 48 题**（choice 48；L1 12 / L2 24 / L3 12；56 个 `kps` 引用、
综合题 8），8 个 lesson、12 张知识卡、12 条 glossary 术语。source 落在
`courses/analysis/units/III.6/unit124…`–`unit131…` 的声明行与 `soko:hint` 行；
48 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1165 / 1156 | **1213 / 1204** |
| 知识点 绿/黄/红 | 280 / 0 / 74 | **292 / 0 / 74** |
| III.6 覆盖 | 0 KP（未注册） | **12 绿 / 0 黄 / 0 红**，缺口 0 |
| III.6 综合题 | — | **8 / 目标 6** |
| 全库红 | 74（C9.2 欠账） | **74（III.6 B1 已全绿）** |

下一批：III.6 B2（单元132–139：局部有界、局部保号、闭区间最值、介值定理、
无穷远极限、单调函数与介值性），预期 12 KP / 48 题。

#### III.6 B2 已落盘实测（2026-12-05）—— 局部有界、保号与介值收口

范围：III.6 单元132–139（局部有界与去心版本、从连续或极限得到盒子、
局部保号与严格不等式稳定性、闭区间最值与像的上确界、严格负点没有最大元、
条件版介值定理与 ℚ 上的边界、无穷远处的极限及其代数与序列判据、
单调加介值性推出连续）。新增 **12 KP / 48 题**（choice 48；L1 12 / L2 24 /
L3 12；57 个 `kps` 引用、综合题 9），8 个 lesson、12 张知识卡、
12 条 glossary 术语。source 落在 `courses/analysis/units/III.6/unit132…`–
`unit139…` 的声明行、`soko:hint` 行与单元边界注释；48 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1213 / 1204 | **1261 / 1252** |
| 知识点 绿/黄/红 | 292 / 0 / 74 | **304 / 0 / 74** |
| III.6 覆盖 | 12 绿 / 0 黄 / 0 红 | **24 绿 / 0 黄 / 0 红**，缺口 0 |
| III.6 综合题 | 8 / 目标 6 | **17 / 目标 12** |
| 全库红 | 74（C9.2 欠账） | **74（III.6 已全绿）** |

#### III.7 B1 已落盘实测（2026-12-05）—— 微分首波

范围：III.7 单元140–145（斜率函数与乘积等式、导数的两层存在量词、常函数与
恒等函数的导数、垂直平移与取负、函数极限唯一、极限只读邻域、非零因子消去、
导数值唯一、导数的和与差）。新增 **9 KP / 37 题**（choice 37；L1 9 / L2 18 /
L3 10；47 个 `kps` 引用、综合题 10），6 个 lesson、9 张知识卡、9 条 glossary 术语。
source 落在 `courses/analysis/units/III.7/unit140…`–`unit145…` 的声明行；
37 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1261 / 1252 | **1298 / 1289** |
| 知识点 绿/黄/红 | 304 / 0 / 74 | **313 / 0 / 74** |
| III.7 覆盖 | 0 KP（未注册） | **9 绿 / 0 黄 / 0 红**，缺口 0 |
| III.7 综合题 | — | **10 / 目标 5** |
| 全库红 | 74（C9.2 欠账） | **74（III.7 B1 已全绿）** |

下一批：III.7 B2（已完成，见下）。

#### III.7 B2 已落盘实测（2026-12-05）—— 微分收口

范围：III.7 单元146–150（乘法保序、乘法符号、导数符号与单侧抬高、局部极值、
极值点导数为零、局部单调与导数符号）。新增 **8 KP / 32 题**（choice 32；
L1 8 / L2 16 / L3 8；43 个 `kps` 引用、综合题 8），5 个 lesson、8 张知识卡、
8 条 glossary 术语。source 落在 `courses/analysis/units/III.7/unit146…`–
`unit150…` 的声明行、`soko:hint` 行与单元边界注释；32 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1298 / 1289 | **1330 / 1321** |
| 知识点 绿/黄/红 | 313 / 0 / 74 | **321 / 0 / 74** |
| III.7 覆盖 | 9 绿 / 0 黄 / 0 红 | **17 绿 / 0 黄 / 0 红**，缺口 0 |
| III.7 综合题 | 10 / 目标 5 | **18 / 目标 9** |
| 全库红 | 74（C9.2 欠账） | **74（III.7 已全绿）** |

III.7 章收口。下一批：III.8 B1（Riemann 积分首波，单元151–158）。

#### III.8 B1 已落盘实测（2026-12-05）—— Riemann 积分首波

范围：III.8 单元151–158（分割的部件、合格分割、两切点分割、切点弱序、
左闭右开段与阶梯函数、阶梯函数的加法与取负、段长与矩形和、有限和保序）。
新增 **12 KP / 48 题**（choice 48；L1 12 / L2 24 / L3 12；59 个 `kps` 引用、
综合题 10），8 个 lesson、12 张知识卡、12 条 glossary 术语。source 落在
`courses/analysis/units/III.8/unit151…`–`unit158…` 的声明行与定义行；
行号与上下文逐条核过，另按 level 抽检 12 条。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1330 / 1321 | **1378 / 1369** |
| 知识点 绿/黄/红 | 321 / 0 / 74 | **333 / 0 / 74** |
| III.8 覆盖 | 0 KP（未注册） | **12 绿 / 0 黄 / 0 红**，缺口 0 |
| III.8 综合题 | — | **10 / 目标 6** |
| 全库红 | 74（C9.2 欠账） | **74（III.8 已全绿）** |

下一批：III.8 B2（已完成，见下）。

#### III.8 B2 已落盘实测（2026-12-06）—— Riemann 积分收口

范围：III.8 单元159–166（可积性的台阶判据、逐点等价、取负、同一分割上的加法、
垂直平移、交叉相乘与阿基米德性质、网格与窄带估计、等分分割、量词顺序与
一致连续可积）。新增 **12 KP / 48 题**（choice 48；L1 12 / L2 24 / L3 12；
60 个 `kps` 引用、综合题 12），8 个 lesson、12 张知识卡、12 条 glossary 术语。
source 落在 `courses/analysis/units/III.8/unit159…`–`unit166…` 的声明行、
`soko:hint` 行与单元边界注释；48 道题逐条打开 source 核过，另按 level 抽检 12 条。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1378 / 1369 | **1426 / 1417** |
| 知识点 绿/黄/红 | 333 / 0 / 74 | **345 / 0 / 74** |
| III.8 覆盖 | 12 绿 / 0 黄 / 0 红 | **24 绿 / 0 黄 / 0 红**，缺口 0 |
| III.8 综合题 | 10 / 目标 6 | **22 / 目标 12** |
| 全库红 | 74（C9.2 欠账） | **74（III.8 已全绿）** |

III.8 章收口。下一批：III.9 B1（综合、读证明、小项目首波）。

#### III.9 B1 已落盘实测（2026-12-06）—— 面积值与区间拼接首波

范围：III.9 单元167–172（面积值定义与投影、唯一性、常值读数、取负交换上下界、
面积值取负、符号、候选值替换、面积值比较、常数界、逐点相等、整条曲线平移、
分割拼接）。新增 **12 KP / 48 题**（choice 48；L1 12 / L2 24 / L3 12；
77 个 `kps` 引用、综合题 29），6 个 lesson、12 张知识卡、12 条 glossary 术语。
source 落在 `courses/analysis/units/III.9/unit167…`–`unit172…` 的声明行与 hint 行；
48 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1426 / 1417 | **1474 / 1465** |
| 知识点 绿/黄/红 | 345 / 0 / 74 | **357 / 0 / 74** |
| III.9 覆盖 | 0 KP（未注册） | **12 绿 / 0 黄 / 0 红**，缺口 0 |
| III.9 综合题 | — | **29 / 目标 6** |
| 全库红 | 74（C9.2 欠账） | **74（III.9 已 12 绿）** |

下一批：III.9 B2（已完成，见下）。

#### III.9 B2 已落盘实测（2026-12-06）—— FTC、完整可加性与面积函数连续

范围：III.9 单元173–177（FTC 第一部分的无除法差界与斜率极限、插入切点与
矩形和切开、非负曲线沿右端点不下降、可积性沿切点相加、面积函数画像、
切点定位与端点替换、完整区间可加性、面积函数连续）。新增 **12 KP / 48 题**
（choice 48；L1 12 / L2 24 / L3 12；61 个 `kps` 引用、综合题 12），5 个 lesson、
12 张知识卡、12 条 glossary 术语。source 落在 `courses/analysis/units/III.9/unit173…`–
`unit177…` 的定理行、定义行与 `soko:hint` 行；48 道题逐条打开 source 核过。

| 指标 | 本批前 | 本批后 |
|---|---|---|
| 题库（全库 / 可服务） | 1474 / 1465 | **1522 / 1513** |
| 知识点 绿/黄/红 | 357 / 0 / 74 | **369 / 0 / 74** |
| III.9 覆盖 | 12 绿 / 0 黄 / 0 红 | **24 绿 / 0 黄 / 0 红**，缺口 0 |
| III.9 综合题 | 29 / 目标 6 | **41 / 目标 12** |
| 全库红 | 74（C9.2 欠账） | **74（III.9 已全绿）** |

III.9 章收口，C9.3 的卷 II/III 选择题至此全部落盘（16 章 0 红）。下一批：
C9.2 的 I.4/I.6/I.7/I.10–I.13 欠账（#100，74 红）。

#### II.2 B1 已落盘实测（2026-12-01）—— 有理数基础

范围：II.2 单元⑳–㉔（有理数商构造、整数相等传递、ℕ 乘法分配与结合、ℤ 乘法结合
的代表元证明、ℕ 正因子消去）。新增 **7 KP / 28 题**（choice 28；L1 6 / L2 15 /
L3 7；32 个 kps 引用、综合题 4），5 个 lesson、3 张知识卡、7 条 glossary 术语。
source 落在 `courses/analysis/units/II.2/unit20…`–`unit24…`，逐条打开核过。

| 指标 | B1 前 | B1 后 |
|---|---|---|
| 题库 | 409 题 / 6 章 | **437 题 / 7 章** |
| II.2 覆盖 | 0 KP（未注册） | **7 绿 / 0 黄 / 0 红**，缺口 0 |
| II.2 综合题 | — | **4 / 目标 4** |
| 全库红 | 106（C9.2 预期） | **99（II.2 的 7 个转绿，余下 99 属 C9.2 待做章）** |

下一批：II.2 单元㉕–㉘（`ratRel_trans`、有理数加法与乘法的代表元公式及良定义性），
预期 7 KP / 28 题。

#### II.2 B2 已落盘实测（2026-12-02）—— 有理数章收口

范围：II.2 单元㉕–㉘（`ratRel` 传递性、加法公分母字段与代表元公式、加法两条良定义义务、
乘法代表元公式与两条良定义义务）。新增 **7 KP / 28 题**（choice 28；L1 3 / L2 18 /
L3 7；28 个 kps 引用、综合题 0），4 个 lesson、3 张知识卡、7 条 glossary 术语。
source 落在 `courses/analysis/units/II.2/unit25…`–`unit28…`，逐条打开核过。

| 指标 | B2 前 | B2 后 |
|---|---|---|
| 题库 | 437 题 / 7 章 | **465 题 / 7 章** |
| II.2 覆盖 | 7 绿 / 0 黄 / 0 红 | **14 绿 / 0 黄 / 0 红**，缺口 0 |
| II.2 综合题 | 4 / 目标 4 | **4 / 目标 4**（本批 0 道，目标已满） |
| 全库红 | 99（C9.2 预期） | **99（未变；II.2 已全绿）** |

下一批：II.3 有理数的性质（C9.3 按章落 KP 与题），或回到 C9.2 的 I.4 首波
（B5，40 题）。两批互不依赖，按 ticket 顺序取 II.3 先做。
#### II.4 B1 已落盘实测（2026-12-03，待审）

范围：II.4 单元㉟–㊴（close 与 Cauchy 定义、实数载体、正分母引擎、序的传递性、
序与代表元相容）。新增 **9 KP / 40 题**（choice 40；L1 8 / L2 21 / L3 11；
45 个 kps 引用、综合题 5），5 个 lesson、5 张知识卡、6 条 glossary 术语。
source 落在 `unit35…`–`unit39…` 的声明行或证明 hint 行，逐条打开核过；
按 level 分层抽检 9 题。

| 指标 | B1 前 | B1 后 |
|---|---|---|
| 题库 | 409 题 / 14 章 | **449 题 / 15 章** |
| 知识点 | 195 个（96 绿 / 99 红） | **204 个（105 绿 / 99 红）** |
| II.4 覆盖 | 0 KP（未注册） | **9 绿 / 0 黄 / 0 红**，缺口 0 |
| II.4 综合题 | — | **5 / 目标 5** |
| 全库 kps 引用 | 486 | **531** |

#### II.4 B2 已落盘实测（2026-12-03）—— **II.4 章收口**

范围：II.4 单元㊵–㊹（自反性、取负反转序、绝对值对取负不变、`close` 对称、
有理加法交换律与零元、序与右加相容）。新增 **6 KP / 28 题**（choice 28；
L1 6 / L2 16 / L3 6；32 个 kps 引用、综合题 4），5 个 lesson、5 张知识卡、
6 条 glossary 术语。source 落在 `unit40…`–`unit44…` 的声明行或证明 hint 行，
逐条打开核过；按 level 分层抽检 12 题。

| 指标 | B2 前（B1 已落盘） | B2 后 |
|---|---|---|
| 题库 | 449 题 / 15 章 | **477 题 / 15 章** |
| 知识点 | 204 个（105 绿 / 99 红） | **210 个（111 绿 / 99 红）** |
| II.4 覆盖 | 9 绿 / 0 黄 / 0 红 | **15 绿 / 0 黄 / 0 红**，缺口 0 |
| II.4 综合题 | 5 / 目标 8 | **9 / 目标 8** |
| 全库 kps 引用 | 531 | **563** |
| 全库综合题 | 75 | **79** |

下一批：II.5（ℝ 的商、代数与序；2 批），先做 B1。
#### II.5 B1 已落盘实测（2026-12-03，待审）

范围：II.5 单元㊺–㊾（序的全性、反对称性、绝对值唯一性、三角不等式、
严格序与 `close` 对 `ε` 的单调性）。新增 **8 KP / 32 题**（choice 32；
L1 8 / L2 16 / L3 8；38 个 kps 引用、综合题 5），5 个 lesson、4 张知识卡、
6 条 glossary 术语。source 落在 `unit45…`–`unit49…` 的声明行或证明 hint 行，
逐条打开核过；按 level 分层抽检 9 题。

| 指标 | B1 前 | B1 后 |
|---|---|---|
| 题库 | 409 题 / 14 章 | **441 题 / 15 章** |
| 知识点 | 195 个（96 绿 / 99 红） | **203 个（104 绿 / 99 红）** |
| II.5 覆盖 | 0 KP（未注册） | **8 绿 / 0 黄 / 0 红**，缺口 0 |
| II.5 综合题 | — | **5 / 目标 4** |
| 全库 kps 引用 | 486 | **524** |
| 全库综合题 | 70 | **75** |

II.5 B1 的 KP 只引已存在的 II.1 与本章前置，`kp.ii4.close` 仍留在未合的
II.4 分支；II.4 合入后把 `kp.ii5.lt.close` 的 `prereq` 补上这条即可，不改题。

#### II.5 B2 已落盘实测（2026-12-03，待审）—— **II.5 章收口**

范围：II.5 单元㊿–54（加法消去、严格序与加法的相容、混合传递、两个严格序相加、
半数与加倍、半数的正性、加法结合律）。新增 **7 KP / 28 题**（choice 28；
L1 7 / L2 14 / L3 7；32 个 kps 引用、综合题 4），5 个 lesson、3 张知识卡、
7 条 glossary 术语。source 落在 `unit50…`–`unit54…` 的声明行或证明 hint 行，
逐条打开核过；按 level 分层抽检 6 题。

| 指标 | B1 后 | B2 后 |
|---|---|---|
| 题库 | 441 题 / 15 章 | **469 题 / 15 章** |
| 知识点 | 203 个（104 绿 / 99 红） | **210 个（111 绿 / 99 红）** |
| II.5 覆盖 | 8 绿 / 0 黄 / 0 红 | **15 绿 / 0 黄 / 0 红**，缺口 0 |
| II.5 综合题 | 5 / 目标 4 | **9 / 目标 8** |
| 全库 kps 引用 | 524 | **556** |
| 全库综合题 | 75 | **79** |

下一批：C9.3 II.6 B1（实数的商与完备性，单元55–61）。
#### II.6 B1 已落盘实测（2026-12-03）

范围：II.6 单元55–61（有理数加法逆元、两次减法相加、`close` 传递性、
实数相等传递性、实数取负、加法下降前的两条义务、加法三元关系）。新增
**11 KP / 44 题**（choice 44；L1 10 / L2 23 / L3 11；53 个 kps 引用、
综合题 9），7 个 lesson、6 张知识卡、10 条 glossary 术语。source 逐条
打开核过，抽检按 level 分层。

| 指标 | B1 前 | B1 后 |
|---|---|---|
| 题库（全库 / 可服务） | 409 / 400 | **453 / 444** |
| 知识点 绿/黄/红 | 96 / 0 / 99 | **107 / 0 / 99** |
| II.6 覆盖 | 0 KP（未注册） | **11 绿 / 0 黄 / 0 红**，缺口 0 |
| II.6 综合题 | — | **9 / 目标 6** |
| 全库 kps 引用 | 486 | **539** |

全库红 99 是卷 I 的 I.4–I.13 待做章，不是本批引入。下一批：
II.6 B2（单元62–68，加法交换/零元、序与完备性）。
#### B2 已落盘实测（2026-12-04，待审）—— **II.6 章收口**

范围：II.6 的单元62–68（加法交换/零元/结合，代表元序，传递，两次 `Quot.lift`
下降，偏序与反对称，完备性边界）。新增 **11 KP / 44 题**（choice 44；L1 10 /
L2 22 / L3 12；54 个 kps 引用、综合题 10），7 个 lesson、6 张知识卡、11 条
glossary 术语。source 落在 unit62…68，逐条打开核过。

| 指标 | B2 前 | B2 后 |
|---|---|---|
| 题库 | 409 题 / 6 章 | **453 题 / 7 章** |
| II.6 覆盖 | 0 KP（未注册） | **11 绿 / 0 黄 / 0 红**，缺口 0 |
| II.6 综合题 | — | **10 / 目标 6** |
| 全库红 | 99（卷 I 待做） | **99（卷 I 的 I.4–I.13 仍无题）** |

## 3. 第一批（B1）题目清单 —— I.1 饱和，40 题

生成规则：每个 I.1 红 KP 先补齐 `saturation.min` 的三档缺口，再补到 `target`；
不足 40 题的部分用「综合缺口（2 KP/题，补到 9 道）」与 L2/L3 强化填满。
`预期 source` 是**落笔时要打开核验的文件**（新行号落笔时补；表中先给文件+锚点）。

| # | 题号（预留） | KP | level | 用途 | 预期 source |
|---|---|---|---|---|---|
| 1 | `I.1.mem-3` | kp.i1.mem | L2 | min 缺口 | units/I.1/unit01-sets-membership.sokonanoda（`Set.mem` 记法） |
| 2 | `I.1.subset-5` | kp.i1.subset | L3 | min 缺口 | units/I.1/unit02-subsets-empty.sokonanoda（`Set.subset_def`） |
| 3 | `I.1.subset-apply-1` | kp.i1.subset.apply | L2 | min 缺口 | units/I.1/unit02-subsets-empty.sokonanoda + lib/Set.sokonanoda |
| 4 | `I.1.subset-apply-2` | kp.i1.subset.apply | L2 | min 缺口 | units/I.1/unit02-subsets-empty.sokonanoda + lib/Set.sokonanoda |
| 5 | `I.1.subset-apply-3` | kp.i1.subset.apply | L3 | min 缺口 | units/I.1/unit02-subsets-empty.sokonanoda + lib/Set.sokonanoda |
| 6 | `I.1.inter-2` | kp.i1.inter | L2 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda |
| 7 | `I.1.inter-3` | kp.i1.inter | L3 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda |
| 8 | `I.1.union-4` | kp.i1.union | L2 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda |
| 9 | `I.1.union-5` | kp.i1.union | L3 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda |
| 10 | `I.1.sdiff-3` | kp.i1.sdiff | L1 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda + unit58-sdiff-algebra.sokonanoda |
| 11 | `I.1.sdiff-4` | kp.i1.sdiff | L3 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda + unit58-sdiff-algebra.sokonanoda |
| 12 | `I.1.compl-2` | kp.i1.compl | L1 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda + unit60-compl-algebra.sokonanoda |
| 13 | `I.1.compl-3` | kp.i1.compl | L3 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda + unit60-compl-algebra.sokonanoda |
| 14 | `I.1.powerset-3` | kp.i1.powerset | L1 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda |
| 15 | `I.1.singleton-4` | kp.i1.singleton | L1 | min 缺口 | units/I.1/unit01-sets-membership.sokonanoda（`Set.mem_singleton_iff`） |
| 16 | `I.1.singleton-5` | kp.i1.singleton | L3 | min 缺口 | units/I.1/unit01-sets-membership.sokonanoda（`Set.mem_singleton_iff`） |
| 17 | `I.1.univ-1` | kp.i1.univ | L1 | min 缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda（`Set.univ`） |
| 18 | `I.1.univ-2` | kp.i1.univ | L3 | 补到 target | units/I.1/unit03-union-inter-powerset.sokonanoda（`Set.univ`） |
| 19 | `I.1.ext-5` | kp.i1.ext | L1 | min 缺口 | units/I.1/unit04-extensionality-identities.sokonanoda |
| 20 | `I.1.ext-use-1` | kp.i1.ext.use | L2 | 补到 target | units/I.1/unit04-extensionality-identities.sokonanoda + unit61-ext-packing.sokonanoda |
| 21 | `I.1.subset-algebra-1` | kp.i1.subset.algebra | L2 | min 缺口 | units/I.1/unit66-subset-algebra.sokonanoda |
| 22 | `I.1.subset-algebra-2` | kp.i1.subset.algebra | L3 | min 缺口 | units/I.1/unit66-subset-algebra.sokonanoda |
| 23 | `I.1.subset-algebra-3` | kp.i1.subset.algebra | L3 | 补到 target | units/I.1/unit66-subset-algebra.sokonanoda |
| 24 | `I.1.sdiff-algebra-1` | kp.i1.sdiff.algebra | L2 | min 缺口 | units/I.1/unit58-sdiff-algebra.sokonanoda / unit59 / unit63 / unit64 / unit65 |
| 25 | `I.1.sdiff-algebra-2` | kp.i1.sdiff.algebra | L2 | min 缺口 | units/I.1/unit58-sdiff-algebra.sokonanoda / unit59 / unit63 / unit64 / unit65 |
| 26 | `I.1.sdiff-algebra-3` | kp.i1.sdiff.algebra | L3 | min 缺口 | units/I.1/unit58-sdiff-algebra.sokonanoda / unit59 / unit63 / unit64 / unit65 |
| 27 | `I.1.sdiff-algebra-4` | kp.i1.sdiff.algebra | L3 | min 缺口 | units/I.1/unit58-sdiff-algebra.sokonanoda / unit59 / unit63 / unit64 / unit65 |
| 28 | `I.1.sdiff-algebra-5` | kp.i1.sdiff.algebra | L2 | 补到 target | units/I.1/unit58-sdiff-algebra.sokonanoda / unit59 / unit63 / unit64 / unit65 |
| 29 | `I.1.classical-1` | kp.i1.classical | L2 | min 缺口 | units/I.1/unit104-classical.sokonanoda / unit105-classical-laws.sokonanoda |
| 30 | `I.1.classical-2` | kp.i1.classical | L3 | min 缺口 | units/I.1/unit104-classical.sokonanoda / unit105-classical-laws.sokonanoda |
| 31 | `I.1.classical-3` | kp.i1.classical | L2 | 补到 target | units/I.1/unit104-classical.sokonanoda / unit105-classical-laws.sokonanoda |
| 32 | `I.1.logic-1` | kp.i1.logic | L3 | min 缺口 | lib/Logic.sokonanoda（And/Or 消去与构造） |
| 33 | `I.1.logic-2` | kp.i1.logic | L3 | 补到 target | lib/Logic.sokonanoda（And/Or 消去与构造） |
| 34 | `I.1.mix-1` | kp.i1.ext.use, kp.i1.sdiff.algebra | L2 | 综合缺口 | units/I.1/unit04-extensionality-identities.sokonanoda + unit61-ext-packing.sokonanoda + units/I.1/unit58-sdiff-algebra.sokonanoda / unit59 / unit63 / unit64 / unit65 |
| 35 | `I.1.mix-2` | kp.i1.powerset, kp.i1.inter | L3 | 综合缺口 | units/I.1/unit03-union-inter-powerset.sokonanoda |
| 36 | `I.1.mix-3` | kp.i1.classical, kp.i1.logic | L2 | 综合缺口 | units/I.1/unit104-classical.sokonanoda / unit105-classical-laws.sokonanoda + lib/Logic.sokonanoda（And/Or 消去与构造） |
| 37 | `I.1.mix-4` | kp.i1.union, kp.i1.sdiff | L3 | 强化 | units/I.1/unit03-union-inter-powerset.sokonanoda + units/I.1/unit03-union-inter-powerset.sokonanoda + unit58-sdiff-algebra.sokonanoda |
| 38 | `I.1.mix-5` | kp.i1.subset.apply, kp.i1.ext.use | L2 | 强化 | units/I.1/unit02-subsets-empty.sokonanoda + lib/Set.sokonanoda + units/I.1/unit04-extensionality-identities.sokonanoda + unit61-ext-packing.sokonanoda |
| 39 | `I.1.mix-6` | kp.i1.singleton, kp.i1.empty | L3 | 强化 | units/I.1/unit01-sets-membership.sokonanoda（`Set.mem_singleton_iff`） + units/I.1/unit02-subsets-empty.sokonanoda（`Set.notMem_empty`） |
| 40 | `I.1.mix-7` | kp.i1.compl, kp.i1.sdiff.algebra | L2 | 强化 | units/I.1/unit03-union-inter-powerset.sokonanoda + unit60-compl-algebra.sokonanoda + units/I.1/unit58-sdiff-algebra.sokonanoda / unit59 / unit63 / unit64 / unit65 |
> 题号规则：`I.1.<kp 短名>-<序号>` 接现有最大序号；综合题用 `I.1.mix-<n>`（`kps` 挂 2 个）。
> B1 完成后这 40 题应让 I.1 从 15 红 / 1 绿 → 0 红（黄可有，B4 收口）；
> 验收命令：`python3 coverage.py | grep -E "^  I\.1|内容门禁"`。

### 3.1 B2 期望缺口表（I.2，合入 B1 后实测）

B2 目标：**48 题**（32 个 min 缺口 + 3 综合题缺口 + 4 题到 target + 9 题 L2/L3 强化），
合入后 I.2 应 **0 红**。content-author 的覆盖表请对照本表（数字来自 `coverage.py`，
生成时间：B1 合入后）：

| KP | kind | 现有 L1/L2/L3 | 总数/target | min | 需补（按 level） |
|---|---|---|---|---|---|
| `kp.i2.fun` | definition | 0/0/0 | 0/4 | 1/1/1 | L1×1，L2×1，L3×1，补target×1 |
| `kp.i2.fun.inverse` | technique | 0/1/0 | 1/4 | 0/2/1 | L2×1，L3×1，补target×1 |
| `kp.i2.logic` | technique | 0/1/0 | 1/4 | 0/2/1 | L2×1，L3×1，补target×1 |
| `kp.i2.rel.antisymm` | definition | 0/1/1 | 2/5 | 1/2/1 | L1×1，L2×1，补target×1 |
| `kp.i2.rel.comp` | definition | 0/0/0 | 0/3 | 1/1/1 | L1×1，L2×1，L3×1 |
| `kp.i2.fun.boundary` | boundary | 0/0/1 | 1/3 | 0/1/1 | L2×1，补target×1 |
| `kp.i2.fun.comp` | technique | 1/1/0 | 2/4 | 0/2/1 | L2×1，L3×1 |
| `kp.i2.order.linear` | concept | 0/1/0 | 1/3 | 1/1/1 | L1×1，L3×1 |
| `kp.i2.order.partial` | concept | 0/2/1 | 3/5 | 1/2/1 | L1×1，补target×1 |
| `kp.i2.order.strict` | concept | 0/2/0 | 2/4 | 1/2/1 | L1×1，L3×1 |
| `kp.i2.pair` | definition | 0/1/0 | 1/3 | 1/1/1 | L1×1，L3×1 |
| `kp.i2.prod` | definition | 0/2/0 | 2/4 | 1/2/1 | L1×1，L3×1 |
| `kp.i2.rel.inv` | definition | 0/0/0 | 0/2 | 1/1/0 | L1×1，L2×1 |
| `kp.i2.fun.bij` | concept | 0/2/0 | 2/3 | 1/1/1 | L1×1，L3×1 |
| `kp.i2.fun.inj` | concept | 1/1/2 | 4/5 | 1/2/1 | L2×1 |
| `kp.i2.rel` | definition | 2/1/0 | 3/4 | 1/1/1 | L3×1 |
| `kp.i2.rel.trans` | definition | 1/0/0 | 1/2 | 1/1/0 | L2×1 |
| `kp.i2.rel.symm` | definition | 1/0/1 | 2/2 | 1/1/0 | L2×1 |
| `kp.i2.fun.surj` | concept | 1/2/2 | 5/5 | 1/2/1 | — |
| `kp.i2.rel.refl` | definition | 2/1/0 | 3/2 | 1/1/0 | — |

> 合计：min 缺口 **32**，到 target 缺口 **36**（另综合题 7/10 → 需补 3）。
> 若某 KP 的 `需补` 列与 content-author 报的不一致，以本表为准复核。

## 4. 暂缓题记账（暂无，落笔时填）

| 题号 | KP | level | 阻塞原因 | 需要谁/什么 | 状态 |
|---|---|---|---|---|---|
| — | — | — | — | — | — |

## 5. 工具与门禁

规格与可执行 checklist 见 **`SCHEMA.md`**（字段/约束/source 规则/批次流程；改数据前先读）。
`validate.py` 现在除结构/交叉引用外，还钉：**每个 KP 有 `keyPoint`**、**prereq 无环**、
**lessons 的 KP title/kind 与 `questionTotal` 同步**。

```bash
cd courses/set-theory/knowledge

# 1) 草稿验收（content-author 交 data/_staging-b5.json，裸 JSON 数组；不改仓库）
python3 verify_batch.py --batch data/_staging-b5.json --chapter I.4 --sample 8
#    → 结构/15 字段/id 撞号/kps 引用/source 行号逐条核验 + 内存注入预测目标章红黄绿

# 2) 合入后（由 Lead/指定人把数组 extend 进 data/questions.json）
python3 validate.py        # 结构 + kps 引用 + keyPoint/prereq 无环/lessons 同步
python3 coverage.py        # 覆盖门禁：任一 KP 红 → exit 1，并写 reports/coverage-<时间>.json
python3 coverage.py --no-report   # 只看汇总
python3 coverage.py --json        # 机器可读（CI/agent 消费）
python3 engine.py selftest        # 引擎自检（改题库后必跑）
python3 engine.py simulate --questions 50
python3 text_audit.py             # 题库样式报告；新文本不应新增问题
python3 text_lint.py              # 文本公理门禁（errors 即红；改完内容后 --update-baseline 收紧）
python3 ../../../scripts/card-lint.py   # 知识卡覆盖门禁（选项点名引理必须出现在推送卡里；补卡后 --update-baseline 收紧）
python3 ../../../scripts/lesson-preflight.py --all   # 会话预检：出题前 0 blocker（文本 X11 + 卡覆盖 + 兜底）
python3 ../../../scripts/notation-lint.py   # 改了课程单元/画布才需要
```

- **批次协作约定（B1 起，B5 起沿用）**：content-author 只写 `data/_staging-b5.json`
  （裸数组；choice 字段 `id/kind/chapter/unit/level/tags/difficulty/variants/prereq/
  prompt/options/answer/why/source/kps`，开放题把 `options/answer` 换成
  `rubric/reference`）；product-manager 用 `verify_batch.py` 复核并出覆盖预测；
  合入 `data/questions.json` 后重跑 `validate.py` + `coverage.py` + `engine.py selftest`。

- `coverage.py` 的「红」只严格卡 `saturation.min`；`--fail-on-yellow` 可把黄也当红（更严）。
- 生成的报告 `reports/coverage-<时间>.json` 是**可回溯的覆盖账**：每次合入一批就留一份。
- `kps` 的章节归属规则：KP 的 `chapter` 必须等于题目的 `chapter`；例外是 `kind:"prep"`
  （I.6/I.7 预备知识点允许挂在 I.3 等前置章节的题上）——`validate.py` 已按此校验。
