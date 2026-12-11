# 设计：从集合论到实分析——路线、M0 探针与 M7 设计（2026-11-07；M7 2026-11-30）

> **状态**：M1–M7 已完成，分析课 **208/208** 单元（M5 的 21 个单元在 2026-11-19 落盘，PR #62 于 2026-11-20 合并；M5b 的 172–175 在 2026-11-24/25 落盘：分割拼接与 FTC 第一部分（#107）、区间切分引擎与卷 III capstone（#97）；M5c 的 176–177 在 2026-11-30 落盘：完整区间可加性与面积函数连续性（#189）；**M7-A1 的 178–184 在 2026-12-01 落盘：实数层基础（乘法、减法关系、严格序与 Good）**（#186，见 §9.10）；M7-A2 的 185–190（接近性 closeR、Good 上全化、RealTendsToAt/局部性、极限唯一性、轻量序列判据）同日落盘，M7-A3 的 191–197（连续性、导数定义/唯一性/代数、可导⇒连续、费马定理）同日落盘，M7-B1 的 198（实数层上确界）在 2026-12-02 落盘，M7-B2 的 199–200（极值定理）在 2026-12-10 落盘，M7-B3 的 201–202（Rolle / 中值定理）同日落盘，M7-C1/C2 的 203–208（实数层积分与 Newton–Leibniz）同日**收口**（#188，见 §9.15））；M6 只做 QA、文档、站点与发布，不新增单元。**M7（实数层微积分）设计与探针已完成**（2026-11-30，#185，见 §9；A1–A3、B1/B2/B3 与 C1/C2 已全部落库）。独立课程根 `courses/analysis/`；提案与追踪见 issue #13。
> **靶子**：Tao《Analysis I》第 4–11 章；208 个课程单元（原估 161，M1 实际 28 比计划多 10，M5b 实际 4 个，M5c 2 个，M7-A1 7 个，M7-A2 6 个，M7-A3 7 个，M7-B1 1 个，M7-B2 2 个，M7-B3 2 个，M7-C1 4 个，M7-C2 2 个）。
> 本文记录探针结论、路线、前置与风险；单元正文在 `units/`，逐单元记录在 `README.md`。

## 1. 决策（D1–D3，2026-11-06 用户「都听你的」）

| 决策 | 结论 |
|---|---|
| D1 终点 | 做到 Riemann 积分（Tao ch4–11），不中途停在连续 |
| D2 ℝ 路线 | Cauchy 序列商；P2 完整探针红且无安全绕法时再评估 Dedekind |
| D3 落点 | 新建独立课程 `courses/analysis/`；先过 scale gate（2026-11-07 用户改口径） |

分支模型（M1–M5 期间）：`main`（发布口，人 merge）← `agent/real-analysis-integration`（集成口，agent 可 push）← 子分支；`main` 只在 milestone 收口接收 integration → main。M6 收口后分析课已在 `main`，不再使用集成分支。

## 2. C0 探针结果（P1–P6）

| 探针 | 文件 | 声明 | 结论 | 边界 |
|---|---|---:|---|---|
| P1 | `probes/p1-int-skeleton.sokonanoda` | 11 | `Int := Quot intRel` 的商类型骨架、`Quot.sound` / `Quot.lift` / iota | `neg_wd` 是 axiom；不含加法/乘法律 |
| P2 | `probes/p2-real-skeleton.sokonanoda` | 25 | 抽象 `Q` 上 `Cauchy` / `realRel`；`Real := Quot realRel`；`Quot.lift` 良定义 + iota + `Quot.exact` | `Q` 与 `realRel_*` 是 axiom；不含 ℚ 构造与完备性 |
| P3 | `probes/p3-sum-rec.sokonanoda` | 3 | `Nat.rec` 写有限和；内置 `Nat.add` 在递归子步骤不归约，课程自定义 `myAdd` 可绕过 | 只是 workaround，不是语言缺口的定论 |
| P4 | `probes/p4-continuity-ivt.sokonanoda` | 12 | 抽象 `R` 上的 `ContinuousAt` / `Continuous` / `Between` / `IVTStatement` | IVT 只陈述，未证明 |
| P5 | `probes/p5-partition-integral.sokonanoda` | 18 | `Partition` / `upperSum` / `lowerSum` / `Integrable` / `FTCStatement` | FTC 只陈述，未证明 |
| P6 | `probes/p6-real-calculus.sokonanoda` | 18 | **在真实 M2 库上**（import `lib.RealOrderLift`/`RealAddRel`/`Order`/`Exists` 等）写 M7 形状：`Good`、`realLt`、`closeR`、`TendsToAt`/`ContinuousAt`、`IsSlope`/`HasDerivAt`、`EVTStatement`、`LUBStatement`、`RolleStatement`/`MVTStatement` | 二元乘法以 axiom `mulRel` 占位、一元取负以 `realNeg` 占位（将收编单元59 的 `Real.neg`）；只测形状，不证明 |

**P1–P5 合计 69 条声明 checked**（0.98.3 本机；0.98.4 CI 复验）；**P6 另 18 条 checked、0 diagnostic、0 open**（0.100.0 本机，`scripts/soko grade` exit 0）；合计 **87 条**。
探针不是课程单元：不进 `course.json`、不进课程门禁、不面向学习者。

复跑：

```bash
for f in courses/analysis/probes/p*.sokonanoda; do
  scripts/soko grade "$PWD/$f" || exit 1
done
```

## 3. 路线与规模

| 卷 | 章 | 内容 | 推荐单元 |
|---|---|---|---:|
| II | II.1–II.2 | ℤ / ℚ 的序对商 | 28 |
| II | II.3–II.6 | 有理数性质、Cauchy、ℝ、完备性 | 40 |
| II | II.7 | 数系综合 | 4 |
| III | III.1–III.3 | 序列、扩展实数、limsup / liminf | 27 |
| III | III.4–III.5 | 子序列、Cauchy、级数 | 24 |
| III | III.6–III.7 | 连续、微分 | 27 |
| III | III.8–III.9 | Riemann 积分、综合 | 27（含 M5c 的 176–177） |
| IV | IV.1–IV.7 | 实数层微积分：基础、接近性、连续与导数、上确界、极值定理、Rolle / 中值定理、ℝ 层积分、Newton–Leibniz | 31（M7-A1–A3 的 178–197、M7-B1 的 198、M7-B2 的 199–200、M7-B3 的 201–202、M7-C1 的 203–206、M7-C2 的 207–208） |

合计 **208 单元**（3 卷 23 章）；按卷 I 密度约 **1,150–1,500 道练习**。

## 4. 前置与增量

- **L2 分析库**（`Int` / `Rat` / `Real` / `Abs` / `Pow` / `Seq` / `Sum` / `Limit` / `Cont` / `Deriv` / `Integral`）随 milestone 增量，不单独占一个长阶段；
- **scale gate**：263 → 273 单元的门禁 / build / LSP / 站点要先量；超预算则拆卷或并行 `check.py`，不抬超时；
- **语言缺口**：探针撞墙先记 `docs/gaps/ledger.jsonl`；小修走独立 WO；不为了让课程变绿改判定语义。

## 5. 里程碑（乐观目标，不是承诺）

| 里程碑 | 内容 | 目标 |
|---|---|---|
| C0 | 探针 + 本文 | 2026-11-07 12:00 |
| M1 | ℤ + ℚ，28 单元 | 2026-11-12 22:00 |
| M2 | 有理数性质 + Cauchy + ℝ + 完备性，44 单元（**已完成：II.3 单元㉙–㉞ + II.4 单元㉟–㊹ + II.5 单元㊺–54 + II.6 单元55–68 + II.7 单元69–72 已落盘，44/44；68 是代表元层 Cauchy 完备性，集合版 LUB 的差额记在 #18；章配额差额随收口报告**） | 2026-11-15 |
| M3 | 序列 + 级数，51 单元（**已完成：III.1 单元73–83 + III.2 单元84–90 + III.3 单元91–99 + III.4 单元100–109 + III.5 单元110–123 已落盘，51/51；122 是尾块判别的反方向，123 只做交换前两项，一般重排与和类不变列为边界**） | 2026-11-18 |
| M4 | 连续 + 微分，27 单元（**已完成：III.6 单元124–139 与 III.7 单元140–150 已落盘，27/27；124 是函数极限的 ε-δ 定义，125 是连续与复合封闭，126 是序列判据，127 是函数极限的加群，128 是连续函数的加群，129 是单侧极限与两侧拼合，130 是一致连续的定义与闭包，131 是一致连续沿序列搬运，132 是连续与有限极限给出的局部有界盒子，133 是连续函数的局部保号与严格不等式的稳定性，134 是闭区间上最值的条件版（上确界被取到）、单调充分条件与开区间反例，135 是严格负点集在区间内部没有最大元（保号性把负点往右推一步），136 是条件版介值定理（非正点集的最大元是内部零点）；137 是无穷远处的极限（ε 给出一条分界线 M）、平移与最终相等，恒等函数没有有限极限；138 是无穷远处极限的代数（和、取负、差、加常数）与序列判据；139 是单调函数与介值性（介值性反过来给出连续，III.6 收口）；140 开启 III.7，把曲线在一点附近最像的直线写成斜率函数（`IsSlope` 的乘积等式、`HasDerivAt` 的极限），常函数与恒等函数给出导数零与导数一，乘零、乘一与乘法交换随差分引擎进库；141 做垂直平移与取负，142 证极限值唯一，143 把极限局部化，144 约掉非零因子、收口导数值的唯一性；145 先补 ℚ 乘法对加法的分配律（两边分母差一个因子，交叉相乘后四个单项式重排），再把它接到斜率函数与导数上，得到导数的和与差；函数取 `ratRep → ratRep`，停在有理代表元层；146 立乘法的保序性（正因子不改变不等号），把 `x ≤ y` 与 `0 < z` 拆到代表元、用 `e = f + t` 把交叉乘积对齐，严格版本接非零因子消去，两个正数的积为正作推论；147 立乘法的符号表（负因子把不等号翻过来：正正得正、正负得负、负负得正），把取负与乘法的交换接起来；148 把导数符号换成单侧抬高——斜率函数在去心邻域里与 L 同号，再沿斜率等式传给函数值之差，`RisesRight` / `RisesLeft` 为极值判别备好一半；149 用它们收口费马定理——局部极值点两侧都不能抬高，故导数既不能正也不能负，`ratLeRep_total` 与 `ratLeRep_eq_or_lt` 把两个「不」收成零，极小值靠把曲线翻过来取负；150 做局部单调与导数符号的容易一半——不减挡左侧抬高、不增挡右侧抬高，于是导数分别不为负、不为正，反向的中值定理留给后面；常数倍的斜率与极限留到后续单元**） | 2026-11-20 |
| M5 | Riemann 积分 + 综合，21 单元（**已完成：III.8 单元151–166 与 III.9 单元167–171 已落盘，21/21**；151 立分割的段数、切点、端点与严格上升，152 证切点沿下标前进：`point_le_add` / `point_mono` / `point_in_closed`，153 立左闭右开的阶梯函数 `StepOn` 与三切点分割 `threePoint`，154 立矩形和 `stepSum` 及它的保号、保序，155 把矩形和对高度的加法/取负接上（`stepSum_add` / `stepSum_neg`），156 证常值函数的面积与分割无关（`sumTo_const_len` / `stepSum_const`），157 立每段上的上界与下界两摞台阶（`UpperStep` / `LowerStep`）及它们的传递、常值与取负，158 把两摞台阶乘宽求和成上和/下和（`UpperSum` / `LowerSum`）、证同一分割上下和有序并以 ε 判据定义可积（`Integrable`），常值函数可积，159 把可积性改写成只谈两摞台阶的 ε 判据（`gap_of_integrable` / `integrable_of_gap` / `integrable_iff_gap`），160 证逐点相等的函数有同一套上下界与同一个可积性（`integrable_congr_fun`），并让取负保持可积（`integrable_neg` / `integrable_neg_iff`）；151–152 的引擎收进 `lib/Integral`，154–155 的矩形和引擎收进 `lib/IntegralRect`，157 的台阶引擎收进 `lib/IntegralStep`，158 的上下和引擎收进 `lib/IntegralSum`，159 的判据引擎收进 `lib/IntegralGap`，160 的点式等价与取负引擎收进 `lib/IntegralNeg`；161 把同一个分割上的两块面积接起来——两个界逐段相加（`upperStep_add` / `lowerStep_add`），宽乘高度和按分配律拆开（`segLen_mul_add`），矩形和按函数分成两摞（`stepSum_add`），上和与下和各自分开（`upperSum_add` / `lowerSum_add`），两个差相加恰好是和的差（`stepGap_add`），故两块各小于 ε/2 时和的那个差小于 ε（`stepGap_add_lt`），同一个分割上就有可加性（`integrable_add_of_gap`）；161 的引擎收进 `lib/IntegralAdd`；162 把整条曲线抬高一个常数——两个界逐段加同一个数（`upperStep_add_const` / `lowerStep_add_const`），一段上的高加常数按分配律拆开（`segLen_mul_add_const`），矩形和与上下和各抬 `k·(b-a)`（`stepSum_add_const` / `upperSum_add_const` / `lowerSum_add_const`），两个和之差不变（`stepGap_add_const`），故可积性在垂直平移下不变（`integrable_add_const` / `integrable_add_const_iff`），常值曲线给出可算读数（`demo_upperSum_shift_const`）；162 的引擎收进 `lib/IntegralShift`；163 立有理数的阿基米德性质——比较化成整数乘法（`ratLeRep_zero_lit` / `ratLtRep_zero_num`），倍数取 n=(r+1)(m+1) 时待超过量不超过 n 倍的正数（`arch_le_lit` / `arch_le`），严格版本由「待超过量加一」收紧（`arch_lt_of_nonneg`），半的两倍给出可算读数（`demo_arch_two`），163 的引擎收进 `lib/RatArch`；164 把一致连续落到分割的每一段上——段里的点到左端点不超过段宽（`close_point_left`），于是 `f(左端点)±η` 是两条界（`upperStep_leftUpper` / `lowerStep_leftLower`），两个矩形和之差是两段 η 乘区间长度（`stepSum_left_gap`），一对台阶夹住曲线（`strip_of_mesh`），常数曲线在两点分割上读出 1（`demo_twoPoint_half`）；164 的引擎收进 `lib/IntegralStrip`；165 用阿基米德性质造等分分割——把正数除以正整数（`ratDiv` / `divDen`），行走函数 `walkPoint` 走完 N-1 步停在 b，得到 `uniformPartition` 的切点、端点与网格（`uniformPartition_isPartition` / `uniformPartition_mesh`），任给正 δ 都有每段短于 δ 的分割（`exists_mesh_partition`），三段的样本给出可算读数，165 的引擎收进 `lib/IntegralMesh`；166 收口一致连续 ⇒ 可积——阿基米德性质取 N 使 2(b−a) < N（`exists_nat_gt_double`），η=ε/N 由除法引擎给出，`strip_of_mesh` 的差 2η(b−a) 由 `div_gap_lt` 压到 ε 以下，`integrable_of_gap` 给出 `uniformlyContinuous_integrable`；边界明说：逐点连续要一致连续（Heine–Cantor）需要紧性或完备性，课程只到代表元层 Cauchy，166 的引擎收进 `lib/IntegralContinuous`；167 开启 III.9，把面积值写成 `HasIntegral`——候选值不低于任何下和、不高于任何上和且函数可积，三条投影给出两侧的界，`sub_le_of_pin` 把同一个分割夹住的两个候选的差压到分割宽度以下，可积性给的那个窄分割于是把两个候选同时夹住，唯一性收成 `ratRel`；常值曲线给出第一个读数 `k·(b-a)`，167 的引擎收进 `lib/IntegralValue`；168 让面积值随曲线取负——一段上 `-f` 的下界取负翻成 `f` 的上界（`upperStep_neg_rev`），上和反向（`lowerStep_neg_rev`），矩形和的负号由 `stepSum_neg` 搬到外面，于是 `-f` 的下和取负是 `f` 的上和（`lowerSum_neg_rev` / `upperSum_neg_rev`），两个方向铺好后 `hasIntegral_neg` 给出 `HasIntegral a b (-f) (-I)`，常值曲线的负数读数是 `-(k·(b-a))`（`hasIntegral_neg_const`），168 的引擎收进 `lib/IntegralValueNeg`；169 立面积值的符号——常值零台阶逐点垫在非负曲线下面（`lowerStep_nonneg`），零乘宽的和为零（`stepSum_zero`），于是零是下和、0 ≤ I（`hasIntegral_nonneg`）；非正曲线翻过来得 I ≤ 0（`hasIntegral_nonpos`）；候选值可沿相等替换（`hasIntegral_congr_value`），零曲线读数落到 0（`hasIntegral_zero`），169 的引擎收进 `lib/IntegralSign`；170 把面积值按逐点序比较——两条不等式相减（`sub_le_sub`），可积性给出的窄分割把 I−J 压到 U−L 以下，`hasIntegral_mono` 用 `ratLeRep_of_sub_le_all` 收成 I ≤ J；常数界 `hasIntegral_le_const` / `hasIntegral_const_le` 与合取的 `hasIntegral_bounds` 是推论，逐点相等的曲线有同一个面积值（`hasIntegral_congr_fun`），170 的引擎收进 `lib/IntegralMono`；171 收口 III.9——把整条曲线抬高 k，两个界整体减 k 又垫回原曲线（`lowerStep_sub_const` / `upperStep_sub_const`），一段上的高加 k 乘宽按分配律拆开，整条和多出 k(b-a)（`stepSum_sub_const`），于是抬高后的下和不超过 I+k(b-a)、上和不低于它（`lowerSum_add_const_le` / `upperSum_add_const_ge`），可积性由 `integrable_add_const` 给，三条并成 `hasIntegral_add_const`，常值曲线的读数是 (c+k)(b-a)（`demo_hasIntegral_shift_const`）；边界明说：面积值的加法仍缺加细引擎，FTC 要中值定理与积分函数，留作后续课程内容）；**M5b（2026-11-24/25，172–175）**：172 分割拼接（`catPartition`，PR #107）、173 FTC 第一部分（`integral_hasDerivAt`）、174 区间切分引擎（`cutStepSum`、前缀/后缀、非负 ⇒ 面积值不下降、可积性相加）、175 卷 III capstone（面积函数的画像：可导 · 值唯一 · 不降）。**M5b 的边界（明说）**：完整的区间可加性还缺「切点只差一个代表元时替换切点」的端点替换引擎；通用原函数版 Newton–Leibniz 与 Rolle / 中值定理在 `ratRep` 层不成立（反例见 `README.md` 单元175 条目），不是待办而是数学边界——要做只能把微积分抬到实数层（新里程碑 M7，不在 M5b）。**M5c（2026-11-30，176–177，#189）**：176 补端点替换引擎与完整区间可加性（切点定位 `exists_segment`、端点替换 `replaceLast`、弱接缝 `cutTail_*_rel`、主定理 `hasIntegral_cat`）；177 补面积函数连续性（任意小正数、`close` 搬运、两个方向的差界、端点替换、主定理 `integral_continuous`）。**M5b 边界第 1、3 条（完整区间可加性 / 面积函数完整连续性）已由 M5c 清账**；Rolle / 中值定理 / 通用 Newton–Leibniz 仍是数学边界，走 M7 | 2026-11-22 |
| M6 | QA / 文档 / 站点 / 发布（**已完成**：全量课程门禁 0 rejected、0 solutions_open、0 lib_open；文档对齐完成；书页媒介与双语范围待用户拍板） | 2026-11-24 |
| M7 | 实数层微积分（**已完成**：2026-11-30 设计 + 探针，#185；A1–A3、B1–B3 与 C1/C2 的 178–208 全部落库，#186–#188 关闭） | 设计 2026-11-30；实现 2026-12-10 |

冲刺目标 2026-11-24。2026-11-07 用户选 A：M1 保持 28 单元（旧记「18 单元」是笔误，已按实际单元数校正），顺延到 11-12；M2–M6 顺延 4 天，总目标 11-24。前提：2–4 个写手并行、主 agent 串行验收、门禁不再出新的红灯；某 milestone 超过目标 1 天，按 #13 §13 橙色升级，不静默拖。

## 6. 风险

| 风险 | 应对 |
|---|---|
| ℝ 的完整构造与完备性（最大） | P2 只是骨架；M2 先做最小定理链，红了就按 D2 评估 Dedekind |
| 递归 / 有限和的摩擦 | P3 的 `myAdd` workaround 固定进 L2；必要时记缺口 |
| 规模（门禁 / build / LSP） | scale gate 实测；拆卷 / 并行；不抬上限 |
| 无 `simp` / `ring` 自动化 | 库引理 + 证明模式 + 每章读证明单元 |
| 估计偏差 | 按卷 I 实测密度；每章回写实际值，滚动修正 |

M7 的风险单独列在 §9.7（`Good` 前提负担、乘法良定义、LUB 长度、ℝ 层积分规模等）。

## 7. 不做什么

- Analysis II / 度量空间 / 拓扑 / 多元微积分 / 测度论 / 复分析；
- 不逐题照搬 Tao；不追 Mathlib 的自动化与类型类；
- 不要求官方 Lean 工具链；
- 第一遍不做英文镜像；
- 不改写卷 I 已交付的 112 个单元。

## 8. 参考

- `courses/analysis/probes/README.md`（探针说明）
- issue #13（提案与追踪）· #14（C0）· #97（FTC 剩余范围与「决定 A」）· #185（M7 设计入口）· #186–#188（M7 子单）
- `docs/design/course-stdlib.md`（L1/L2/L3 分界）
- `docs/design/teaching-project.md`（项目上游设计）

## 9. M7：实数层微积分（设计 + 探针，2026-11-30）

> 入口单 #185；子单 #186（实数层基础）/ #187（EVT + Rolle/MVT）/ #188（通用 FTC）。
> **落地进度（2026-12-02）**：M7-A1–A3 已完成（单元178–197，见 README 记录）；
> **M7-B1（上确界）已完成**：引擎 `lib/RealLUBSeq` + `lib/RealLUB`、单元198，
> 读数 0 open / 0 diagnostic。**M7-B2 地基（2026-12-07）**：`lib.RealBisect`
> （有理端点二分 + 宽度→0 + 左端点上确界）与 `lib.RealIntervalImage`（区间像
> 代数）已进库、0 open；后续 EVT、B3 与 C1/C2 的落地见 §9.13–§9.15（M7 已收口）。
> 本单只交设计与探针，**不写课程单元**。设计文档按 #185 的 fallback 并入本文件：`docs/design/`
> 的 design 类字节预算实测只剩 34 B（`584966/585000`，`scripts/docs-lint.py --json`），
> 新开 `docs/design/real-calculus.md` 会判红，故写进本文件（`courses/` 不在 docs-lint 预算内）。

### 9.1 已核实的层间事实（2026-11-30 在 `main` 的 0.100.0 上核对）

- 载体：`Real := Quot realRel`（`lib/Cauchy`）。`realRel` 的**每个分量都带 `Cauchy` 守卫**
  ⇒ 商类型里有「杂点」：`Real.mk x`（x 非 Cauchy）是孤立类，对它**任何关系型算术/序都没有输出**
  （一元全函数 `Real.neg` 除外，见下）。
- 已交付：加法 `addRel`（三元关系，两次 `Quot.lift` + funext/propext，`lib/RealAddRel`）；
  序 `realLe`（`lib/RealOrderLift`），但**没有全性**（只在 Good 上有）；Cauchy 完备性
  `cauchy_limitClass` / `limitClass_exists_unique`（`lib/LimitClassComplete`）；`lib/Choice` 的
  `Exists.choose`（A0，2026-11-24 用户批准）与 prelude `Classical.em`（B10，2026-10-02 用户批准）。
- **没有**：实数乘法（全库无 `mulSeq`/`mulRel`；二元运算不能像一元那样直接 `Quot.lift`，见 §9.2）、
  减法关系、严格序 `realLt`、`abs`/距离、ℝ 上的 LUB 存在性定理（`lib.Order` 只有一般的
  `UpperBound`/`IsSup` 词汇）。`cauchy_bounded`（Cauchy ⇒ 有界，乘法估计要用）**已在单元101
  判卷**（练习 + 解答），只是**还没进 L2**——A1 按「前序证明进库」收编，不必重证。
- 微积分（极限 / 连续 / 导数 / 积分）全部停在 `ratRep → ratRep`（`lib.LimAt`/`Cont`/`Deriv*`/
  `Integral*`）；`Real` 上已有**一个一元全函数** `Real.neg`（单元59 画布，`Quot.lift` 用
  `realRel_neg` 下降，无公理；尚未进 L2），但**没有二元运算、没有 ℝ 上的 ε-δ**。
- 反例的机制（关键）：ratRep 层的 `F`（√2 两侧取 0/1）**不是「ℝ 上的函数」**——沿从下/从上逼近
  √2 的两条 Cauchy 序列，它的值 0/1 不等价（不满足 `realRel` 同余）；而
  `(x²−2)²−3(x−1)` 是真多项式函数，其导数在 ℝ 上有根（≈1.5743），只是**没有有理根**。
  ⇒ 抬到 ℝ 层后两个反例都消失；代价是先有 ℝ 乘法与 ℝ 上的 ε-δ。

### 9.2 结论一：载体与函数

- **载体不动**：M7 继续用 `Real := Quot realRel`；不换载体、不引入 Dedekind 切割。杂点是商构造的
  技术残留，M7 用谓词 `Good a := ∃ x, Cauchy x ∧ a = Real.mk x` 把分析限制在「真正的实数」上；
  课程实际构造的数（常数、`addRel`/`mulRel` 的输出、`LimitClass` 的极限、LUB）都先证 `Good`。
- **函数 = `Real → Real` 全函数**（不是 `ratRep → ratRep` + 外延）。理由：Rolle/FTC 的反例说明
  `ratRep` 层「逐有理点可导」看不见无理点处的跳变；ℝ 层要求在**每个实数点**可导，跳变函数在跳点
  不可导，反例自动消失。代表元映射（`Seq → Seq` + `realRel` 同余）只是**构造具体函数**的手段，
  不是微积分的载体。
- **函数相等 = 逐点相等**：`f = g ↔ ∀ x, f x = g x`，用 `lib/Extensionality` 的 `funext`
  （**从 prelude 唯一公理 `Quot.sound` 证出的定理**；同文件的 `propext` 是另一条既有公理）。
  极限/连续/导数的替换用 `AgreeNear`（存在正 δ，去心邻域内逐点相等；沿用 `lib/LimLocal` 的
  证明形状，定义域换成 ℝ）。
- **ℝ 乘法先补**：`mulSeq`（逐点乘）→ 收编 `cauchy_bounded`（单元101 已判卷的证明；新开
  `lib/CauchyBounded`，避免与单元101 闭包重名）→ `cauchy_mul`（Cauchy 对乘积封闭）→
  `realRel_mul`（乘积沿 `realRel` 同余）→ `mulRel`（三元关系，两次 `Quot.lift` + funext/propext，
  照 `addRel` 的现成范式）。
- **一元取负是现成的、二元不行**：一元运算沿 `Quot.lift` 就是全函数（单元59 的
  `Real.neg : Real → Real`，良定义性只要 `realRel x x' ⇒ realRel (negSeq x) (negSeq x')`）；
  二元运算的**第二次** lift 要第一个因子取任意代表元（含杂点）都成立，做不到 ⇒ 乘法只能是关系。
  取负按「前序证明进库」收进 `lib/RealNeg`（单元59 不 import 该模块，无重名），
  `subRel a b c := addRel a (Real.neg b) c`（减法直接由加法与取负拼出，**不需要** `negRel`）。
- **二元算术在商上是关系、不是函数**：Cauchy 守卫让杂点上没有输出，所以不能定义全函数 `Real.mul`；
  `mulRel_exists_unique` 只在 `Good` 输入上成立。需要函数的地方（MVT 的辅助函数、`x²` 这类例子）
  用**既有 `Exists.choose` 做局部全化**（单元层定义，不进 L2 通用 API）：在 `Good` 上与关系一致，
  杂点上的取值不进任何定理。
- 备选（否决，留回退）：把 M7 载体换成 Cauchy 子类型商（`Quot` of `{s // Cauchy s}`）能消掉 `Good`
  前提，但等于重做一份 ℝ、与 M2 的 `Real` 并存 ⇒ 只在「`Good` 负担实测过重」时作为回退，
  需在 #186 开工评审时决定。

### 9.3 结论二：ε-δ 口径

- **ε、δ 都用 `Real`**，不用 `ratRep`。严格序 `realLt a b := realLe a b ∧ ¬ realLe b a`（纯定义）。
  接近性用**双边不等式**、不把 `abs`/距离当原语：
  `closeR a b eps := (∃ u, addRel b eps u ∧ realLe a u) ∧ (∃ v, addRel a eps v ∧ realLe b v)`
  （即 a ≤ b+eps 且 b ≤ a+eps）。
- 对应定义（与探针 `p6` 逐字同形）：
  - `TendsToAt f a L := ∀ eps, 0<eps → ∃ δ, 0<δ ∧ ∀ x, Good x → x≠a → closeR x a δ → closeR (f x) L eps`；
  - `ContinuousAt f a`：同上，去掉「x≠a」并把 L 换成 `f a`；`ContinuousOn f a b` 在 `[a,b]` 上逐点；
  - `HasDerivAt f a L := ∃ q : Real → Real, IsSlope f a q ∧ TendsToAt q a L`，`IsSlope` 用**乘积等式**
    `q x · (x−a) = f x − f a`（`mulRel`/`subRel` 关系写法），与 ratRep 层同形、不引入除法。
- **`MapsGood` 是推论、不是假设**：`closeR` 的 `addRel` 带 Cauchy 守卫 ⇒ 在一点连续
  （把 x 取成该点）已经逼出 `Good (f a)`；故 EVT/Rolle/MVT 的陈述不需要额外的
  「f 把 Good 送到 Good」前提（探针里已按此写，没有这条假设）。
- 为什么不用 ratRep 的 `close`：`close` 只在代表元层有意义，ℝ 层 ε-δ 必须对任意 `Real` 的 ε 陈述
  （EVT/LUB 的紧性论证都要）；且商层已有 `realLe`+`addRel`，双边 `closeR` 比先建 `abs`/距离更短。
  `abs`/距离作为**推论**在 A2 补（`closeR ↔ |a−b| < eps`），不作为原语。
- 否决：把 `Real` 的 ε 嵌入 `ratRep`（实数一般不是有理数，做不到）；或全程回代表元层做 ε-δ
  （与「抬到 ℝ 层」的目标相反）。

### 9.4 结论三：完备性路线

- **走 LUB**：`LUBStatement`（见 p6；上确界直接用 `lib.Order` 的 `IsSup Real realLe`，比较律用
  `lib.Sup`）由 **Cauchy 完备性 + Real 阿基米德 + 经典逻辑**证出，**不新增公理**。构造：
  ① 前置：Real 阿基米德（消费 A1 收编的 `cauchy_bounded` + `RatArch`：有界 Real 被整数压住）；
  ② S 非空、有上界 ⇒ 取**有理**端点：u₀ 为上界，l₀ **严格小于** S 的某个元素（故 l₀ **不是上界**；
  由 ① 取整数端点并收紧一步）；③ 二分（`Classical.em` 判定「有理中点仍是上界」，不变量：
  lₙ 非上界、uₙ 上界、uₙ−lₙ = (u₀−l₀)/2ⁿ → 0）⇒ 端点是有理 Cauchy 序列 ⇒ `cauchy_limitClass`
  取极限 M ⇒ 证 M 是上确界：上界用「x ≤ 每个 uₙ 且 uₙ→M」的极限保序；最小性用「lₙ 不是上界
  ⇒ lₙ < 某元素 ≤ 任何上界」——这步要 `realLe_total_of_good`（A1）且任何上界必 Good（`realLe`
  对杂点为假）。二分只用 `Classical.em`（判定 Prop），不需要取数据；`Exists.choose` 在 LUB 本身
  用不上，只在 MVT 辅助函数这类「从存在命题取函数」处用到。
- **EVT = LUB + 嵌套区间**：像取 **Good 点**在 [a,b] 上的像（杂点值无 `realLe` 输出，不能进像）。
  ① 有界性：若像无界，二分出「像无界」的嵌套区间（两半之并的界 ⇒ 至少一半无界），交点的连续性
  给出局部有界 ⇒ 矛盾；② M = sup 像（LUB），再二分出「sup 仍为 M」的嵌套区间——由
  `sup(A∪B) = max(sup A, sup B)`（需 sup 唯一 + `realLe` 全性）至少一半仍是 M；③ 长度减半 → 0
  （Real 阿基米德），交点 c 由 LUB 给出，连续性 + sup 最小性把 f(c) 逼到 M（极限保序 + 反对称）。
- **不用 Bolzano–Weierstrass + 序列紧性**：现有 `LimitClass` 只吃 `Seq = Nat → ratRep`，Real 值序列的
  子序列/有界/极限（含对角化）要整套重建，面比 LUB 大；LUB 只吃已有代表元层完备性与有理阿基米德，
  且 Tao 的路线就是 sup，后续单调收敛 / Heine–Borel 都能复用。EVT 的交点用 LUB 而不是 Real 值
  Cauchy 完备性，正是为了不引入 Real 值序列完备性这一层。
- **不用 Dedekind 切割**：要换载体，违反「不重写 M2 已交付的 ℝ」。
- **信任面（明确）**：**不改信任基、不新增 axiom / Choice**。既有信任面 = prelude `Quot.sound`（唯一
  商公理）+ prelude `Classical.em`（B10，2026-10-02）+ L2 `propext`（`lib/Extensionality`）+
  `lib/Choice` 的 `Exists.choose`（A0，2026-11-24）；`addRel`/`mulRel` 的两次 lift 用的是前两条与
  `funext` 定理，不是新信任。若评审不接受在 M7 复用 Choice，则 LUB 只能改成显式 `Real.sup` 公理
  ⇒ 那时需用户拍板（本单可停在此，不算失败）。探针里的 `mulRel`/`realNeg` 是 probe-local 形状占位，
  不进 lib/prelude/课程门禁（与 P1–P5 的抽象 R 同口径）。

### 9.5 结论四：里程碑切片

| 切片 | 子单 | 内容 | 依赖 | 预估单元 |
|---|---|---|---|---|
| M7-A1 乘法与序 | #186 | 收编 `Real.neg`（单元59）与 `cauchy_bounded`（单元101）；`mulSeq`/`cauchy_mul`/`realRel_mul`/`mulRel`（+存在唯一）、`subRel`（= addRel + `Real.neg`）、`realLt`、`realLe_total_of_good`、`Good` 封闭律 | M5 | 7–9 |
| M7-A2 ε-δ 代数 | #186 | `closeR` 代数（对称/单调/传递/加法相容）、`Good` 上的全化 `mul/sub/abs`（单元层）、`TendsToAt` 定义 + 常/恒等/局部性/唯一性 + 轻量序列判据（`Nat → Real`，不建子序列/BW） | A1 | 6–8 |
| M7-A3 连续与导数 | #186 | `ContinuousAt`/`ContinuousOn` + 复合/代数；`HasDerivAt` + 唯一性/平移/取负/和/积；Fermat（ℝ 版） | A2 | 8–10 |
| M7-B1 LUB | #187 | Real 阿基米德（消费 A1 的 `cauchy_bounded` 收编 + `RatArch`）+ 有理端点二分（l₀ 非上界、u₀ 上界）+ 上确界性质（消费 A1 的 `realLe_total_of_good`；上界必 Good）+ 极限保序 | A3 | 6–8 |
| M7-B2 EVT | #187 | 像取 **Good 点**在 [a,b] 上的像；有界性（无界像 ⇒ 至少一半无界的嵌套区间 + 连续性矛盾）+ `sup(A∪B)=max` + 最值（交点用 LUB + 极限保序） | B1 | 5–6 |
| M7-B3 Rolle / MVT | #187 | Fermat + Rolle；MVT 用辅助函数（choice 全化） | B2 | 5–6 |
| M7-C1 ℝ 层积分 | #188 | 分割/上下和/可积性（Real 值版本，照 `Integral*` 的证明蓝本重做算术） | A2 | 7–9 |
| M7-C2 面积函数与 FTC | #188 | 连续⇒可积；面积函数可导且 F′=f；通用 Newton–Leibniz | C1, B3 | 6–8 |

合计 **48–62 单元**（乐观 48；含「读证明」单元则偏上）。M7-A 先落（#186），B/C 各自阻塞于前序；
不锁单元数（与卷 I 门禁「只判形状、不锁计数」同口径）。

### 9.6 结论五：与 ratRep 层的关系

- **保留两套，不重写**：ratRep 层 = III.6/III.7 已交付的 124–150 与 M5 的积分引擎（`Integral*`），
  继续作为第一遍微积分与证明技术来源；ℝ 层 = M7 的新单元（176 起）。课程里明说「两套：先有理代表元层，
  再实数层；后者修好前者看不见的无理点」。
- **直接复用**（import 即可）：`lib.Cauchy`（Seq/Cauchy/realRel/Real）、`lib.RealEq/Neg/Diff`、
  `lib.RealAdd*`、`lib.RealOrder*`、`lib.RealComplete`、`lib.LimitClassComplete`（`cauchy_limitClass`
  等 LUB 的完备性引擎）、`lib.LimitClass`/`lib.LimitOrder`、`lib.Order`（`UpperBound`/`IsSup` 一般框架）、
  `lib.Sup`（上确界比较律）、`lib.Bounded`、`lib.RatArch`、`lib.Choice`、`lib.Extensionality`（funext）、
  `lib.Exists`。另：单元59 的 `Real.neg` 与单元101 的 `cauchy_bounded` 按「前序证明进库」收编。
- **要重写**（定义域/ε 换了，证明形状可搬）：`LimAt`、`Cont`、`Deriv*`、`Integral*` 的 ℝ 版本；
  `lib.LimLocal` 的 `AgreeNear` 与 `lib.LocalBounded`/`lib.MaxOn`/`lib.Monotone` 的证明模式是蓝本，
  但引理不能直接引用。**不重写 M5/M5b 已交付内容，不改 124–175**。

### 9.7 风险

| 风险 | 影响 | 应对 |
|---|---|---|
| `Good` 前提贯穿每条定理，书写负担 | 中 | A2 先证一批封闭律（常数/加法/乘法/极限/导数输出都 Good），把前提在单元里就地消掉；若实测过重 ⇒ 回退 Cauchy 子类型商（§9.2 备选），在 #186 开工时评审 |
| 乘法良定义：两 Cauchy 序列乘积的估计 | 中 | `cauchy_bounded` 已有单元101 的判卷证明（收编进 L2 时新开模块避免重名）；乘法良定义照 `addRel` 两次 lift 的现成范式 |
| LUB 证明长度（二分 + 端点 Cauchy + 最小性 + 极限保序） | 中 | 单列 B1；若卡住 ⇒ 显式 `Real.sup` 公理需用户拍板（不自行加） |
| ℝ 层缺 `abs`/三角不等式/距离引擎 | 中 | ε-δ 用双边 `closeR` 绕开；A2 再把 `abs` 作为推论补上 |
| M7-C 的 Real 值积分比 B 长（上下和要重做 Real 算术） | 高 | C 独立里程碑、独立子单；C1 只做可积性与面积函数，FTC 留 C2 |
| 双微积分层混淆 | 低 | 课程/ROUTE/README 明写分层与反例动机（§9.1） |
| 文档预算：新开 `docs/design/real-calculus.md` 撞 design 类上限 | 低 | 已按 #185 的 fallback 并入本文件（`courses/` 不在 docs-lint 预算内） |

### 9.8 探针

`probes/p6-real-calculus.sokonanoda`：**18 条声明 checked、0 diagnostic、0 open**
（0.100.0 本机，`scripts/soko grade` exit 0）。与 P1–P5 不同，它 **import 真实的 M2 库**
（`lib.RealOrderLift`/`RealAddRel`/`Order`/`Exists`），在**已交付的 `Real` 载体**上
写 M7 的形状（`Good`、`realLt`、`closeR`、`TendsToAt`/`ContinuousAt`/`ContinuousOn`、
`IsSlope`/`HasDerivAt`、`IsMaxOn`/`EVTStatement`、`LUBStatement`（复用 `lib.Order` 的
`UpperBound`/`IsSup`）、`RolleStatement`/`MVTStatement`；二元乘法以 axiom `mulRel` 占位、
一元取负以 axiom `realNeg` 占位（将收编单元59 的 `Real.neg`）——都是 probe-local 形状占位，
与 P4/P5 用抽象 R 同口径，不进 lib/prelude/课程门禁。

### 9.9 边界（本单不做）

- 不写课程单元、不改 124–175、不碰 kernel/front、不重写 M5/M5b；
- 不实现 M7 的乘法/ε-δ/LUB/积分（子单 #186–#188 做）；探针里的 axiom 是**形状占位**，不是新公理；
- 不做 Analysis II / 多元 / 测度。

### 9.10 落库状态：M7-A1（2026-12-01，#186）

- **单元 178–184（卷 IV / 章 IV.1）**：178 Good 与杂点（`good_mk/good_zero/good_one/good_neg/good_add`、Good 点上的
  `realLe_refl_of_good` 与 `realLe_total_of_good`）；179 开场读数（收编 `Real.neg` 的 ι 规则、`cauchy_neg`、
  `cauchy_bounded` 与平移/常序列读数）；180 实数乘法（`mulSeq`、`cauchy_mul`、`realRel_mul` + 估计引擎的三条读数）；
  181 乘法关系 `mulRel`（两次 lift、ι、引入/声音/唯一/存在唯一）；182 减法关系 `subRel`（= `addRel` + `Real.neg`，
  不需要另证良定义）；183 严格序 `realLt := realLe a b ∧ ¬ realLe b a` 与传递/反对称/改写；184 Good 的乘法与减法
  封闭律（`good_mul` / `good_sub`）与零乘零读数。正文合计 37 题；解答 0 open、0 rejected（逐单元复验）。
- **引擎进库**：`lib.RealMulBound`（非负因子保序、`ratAbsRel_mul_bound`、`ratSubRep_mul_sub_rearrange`、
  `ratQuot_pos`、`exists_delta_double_mul_lt`）、`lib.RealMul`（`mulSeq`/`cauchy_mul`/`realRel_mul`）、
  `lib.RealMulRel`（`mulRel` 及五条义务）、`lib.RealSubRel`（`subRel` 及五条义务）、`lib.RealLt`（`realLt` 与
  基本律）、`lib.RealGoodBasic`（`Good`、常数/取负/加法封闭、Good 点上的序）、`lib.RealGoodClosure`
  （`good_mul`/`good_sub`）；`lib.RealNeg` 补 `Real.neg`/`Real.neg_mk`，`lib.CauchyBounded` 收编单元101 的
  有界性，`lib.Demo` 补 import 与自检。
- **边界**：M7-A2 已收口（185–190）；M7-A3 已收口（191–197）；本节不新增 axiom / Choice，不碰 kernel/front，不改 124–175。

### 9.11 M7-B1 落地记录（2026-12-02，#187）

- **交付**：`lib.RealLUBSeq`（取半迭代 `ratHalfIter` 与 `ratHalfIter_lt`；
  直径界 `(n+1)·d(n) ≤ d(0)`；极限保序 `realLeRep_tendsTo_le_const` /
  `realLeRep_const_le_tendsTo`）、`lib.RealLUB`（有理端点、中点二分的
  (左端点, 直径) 迭代、端点 Cauchy、Cauchy 完备性取极限、上界与最小性、
  命题 `RealLUBStatement`）、单元198 与解答、`lib.Demo` 自检；
  课程 `README.md` / `ROUTE.md` 同步。
- **口径**：上确界存在性由 Cauchy 完备性 + ℝ 的阿基米德性质 + `Classical.em`
  （二分判定）与既有 `lib.Choice` 见证提取得到；不新增公理、不构造
  `Real.sup` 全函数、不做 Dedekind 切割。
- **剩余**：M7-B2（EVT：闭区间上连续函数取到最值）与 M7-B3（Rolle / 中值定理）
  仍待实现；本片的极限保序与取半定理即它们的地基。

### 9.12 M7-B2 地基落地记录（2026-12-07，#187）

- **交付**：`lib.RealBisect`（49 decls checked）：`realLt_zero_exists_rat`；
  `bisectStep`/`bisectPair`/`bisectL`/`bisectD`/`bisectU`；`bisectD_iter`
  （宽度 = `ratHalfIter n d0`）、`bisectD_lt`（宽度 → 0）；`bisectL_mono`、
  `bisectU_anti`、`bisectL_le_U_gen`；`bisectLeftSup_exists` 与两条界。
  `lib.RealIntervalImage`（27 decls checked）：`EvtImageOn` 及像代数
  （`evtImage_good`、`evtImage_bound_good`、`evtImage_empty_bounded`、
  `evtImage_mono`、`evtImage_union_mem`/`evtImage_union_back`、
  `evtImage_split`、端点相等时的像不变）。`lib.Demo` 同步三条自检。
- **口径**：不新增公理；EVT 的证明路线仍是「有界性（无界像二分 + 连续性矛盾）→
  上确界（`realLUB`）→ 取到（上确界不变的二分 + 连续性）」。
- **剩余**：EVT 主证明（有界性、取到最值）与 `EVTStatement`；随后 B3（Rolle /
  MVT，Fermat + EVT + 辅助函数）；对应课程单元与单元组、全量门禁与 CI。

### 9.13 M7-B2 完成记录（2026-12-10，#187）

- **交付**：`lib.RealEVT`（105 declarations checked）：二分谓词 `EvtUnbPred`/`EvtSupPred`、
  并的上确界拆分、二分一步与 Nat.rec 不变量（全参数辅助对象避免部分应用）、
  `evtBounded`（像有界）、`evtMax_attained`（取到最大值）、`RealIsMaxOn` 与
  `RealEVTStatement` / `realEVT`。课程单元 199（像与有界）、200（取到最大值）
  及其解答（章 IV.4），`lib.Demo` 三条自检。
- **口径**：不新增公理；EVT 与探针 `probes/p6-real-calculus.sokonanoda` 的
  `EVTStatement` 同形。
- **剩余**：M7-B3 Rolle / MVT（Fermat + EVT + 辅助函数）、对应单元与全量门禁。

### 9.14 M7-B3 完成记录（2026-12-10，#187）

- **交付**：`lib/RealMVT`（约 1100 行）：`RealDifferentiableOn`、`RealIsMinOn`、
  `RealRolleStatement` / `RealMVTStatement` 与两条主定理：
  - `realRolle`：EVT 取极值点 + Fermat；内部极值点 / 常函数两情形；
  - `realMVT`：辅助函数 `g x = (f x + (−f a))·dab + (−(L0·(x + (−a))))`
    （`dab = b−a`、`L0 = f b − f a`）化归 Rolle；连续性（乘常数 + 加法 + 取负）、
    可导性（导数代数）、端点相等（加负为零 / 乘零）、导数等式（加法消去）全部成引理。
  课程单元 201（Rolle）/ 202（MVT）及解答（章 IV.5），`lib.Demo` 三条自检。
- **口径**：不新增公理；语句与探针 `probes/p6-real-calculus.sokonanoda` 的
  `RolleStatement` / `MVTStatement` 同形。
- **收口**：#187 的数学要求（EVT / Rolle / MVT）全部落地，Issue 随本片 PR 合并关闭。

### 9.15 M7-C1/C2 落地记录（2026-12-10，#188 收口）

- **交付**：`lib.RealSum`（ℝ 值有限和：`realSumTo` 与零项/后继/Good/逐项保序/
  望远镜 `realSumTo_telescope`）；`lib.RealIntegral`（`RealPartition`、
  `RealIsPartition`、切点序 `rPoint_le_add`/`rPoint_mono`/`rPoint_in_closed`、
  段宽 `rSegLen` 与矩形和 `rStepSum`、上下界台阶 `RUpperStep`/`RLowerStep`、
  上和/下和/可积性 `RUpperSum`/`RLowerSum`/`RealIntegrable`、面积值
  `RealHasIntegral` 与唯一性 `realHasIntegral_unique`）；`lib.RealNewtonLeibniz`
  （逐段中值 `nlSeg`、部分和 Good、两面包夹 `nlUpperLe`/`nlLowerLe`、主定理
  `realNewtonLeibniz`）。课程单元 203–206（章 IV.6）与 207–208（章 IV.7）及
  解答，`lib.Demo` 四条自检，`README`/`ROUTE` 与 exercise-dataset 同步。
- **口径**：C2 走 **#185 设计的等价路线**（原函数版 FTC-2）：中值定理逐段 +
  望远镜求和 + 上下和夹逼 + 面积值唯一性，**不重做 ratRep 层 FTC-1 的面积函数**。
  与 Tao《Analysis I》11.9.4 同口径：`f` **可积**是定理的显式假设。
- **边界（明写）**：ℝ 层的「连续 ⇒ 可积」（Heine–Cantor）与「面积函数可导」
  （FTC-1）不在本切片；ratRep 层的 FTC-1（单元173/175）保留为面积函数层的
  第一遍，两层不矛盾——ratRep 层的通用 Newton–Leibniz 因 √2 两侧 0/1 反例
  不成立，ℝ 层跳变点不可导，反例消失。
- **不新增公理**（只复用既有 `Classical.em` 与 `lib.Choice`），不碰 kernel/front；
  #188 的数学要求（Newton–Leibniz 完整证明）随本片 PR 合并关闭。
