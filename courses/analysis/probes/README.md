# M0 可行性探针

这些文件是**探针**，不是课程单元：不进 `course.json`、不进课程门禁、不面向学习者。
它们放在独立课程根 `courses/analysis/` 下；`Prelude.sokonanoda` 只是探针本地的最小逻辑 prelude
（P6 例外：它 import 真实 M2 库，因为 M7 的形状必须对着已交付的 `Real` 载体验，而不是抽象模型）。
它们只回答「这个形状能不能在本语言里写出来」，不承担课程内容的证明责任。

## p2-real-skeleton.sokonanoda

- 目的：验证 `Real := Quot realRel`（有理 Cauchy 序列的等价类）的**类型级**形状：
  `Quot` / `Quot.lift` / `Quot.sound` / `Quot.exact` / iota。
- 抽象 `Q`：`Q` 及其运算 / 序都是 axiom；本探针**不证明** ℚ 的构造与完备性，
  只确认商类型、良定义接口与反射方向能写。
- 运行：

  ```bash
  scripts/soko grade "$PWD/courses/analysis/probes/p2-real-skeleton.sokonanoda"
  ```

- 0.98.3 本机结果：25 条声明 checked、0 diagnostic、0 open；exit 0（0.98.4 分支由 CI 复验）。
- 结论：商类型骨架可用；下一步 P2 需要把抽象 `Q` 换成真正的 ℚ，并补 Cauchy 等价、
  加法/乘法良定义与最小上界。最大风险仍在完备性，不在商类型本身。

## p1-int-skeleton.sokonanoda

- 目的：验证 `Int := Quot intRel`（`Nat × Nat` 的差）的商类型骨架，
  以及 `Quot.sound` / `Quot.lift` / iota。
- 边界：`neg_wd` 是 axiom；整数加法/乘法的良定义与 ℚ 构造不在本片。
- 结果：11 条声明 checked、0 diagnostic、0 open；exit 0。

## p3-sum-rec.sokonanoda

- 目的：验证有限和 / 递归序列的 `Nat.rec` 写法。
- 发现：内置 `Nat.add` 在递归子步骤里不归约；课程自定义 `myAdd` 可以，
  `sum2_succ` 由 `rfl` 判绿。这是 P3 的 workaround，不是语言 bug 的定论。
- 结果：3 条声明 checked、0 diagnostic、0 open；exit 0。

## p4-continuity-ivt.sokonanoda

- 目的：验证连续（ε-δ）/ 连续函数 / 介值定理的**陈述形状**。
- 抽象 `R`：`R` 及其运算 / 序都是 axiom；`IVTStatement` 只是命题，**未证明**。
- 结果：12 条声明 checked、0 diagnostic、0 open；exit 0。

## p5-partition-integral.sokonanoda

- 目的：验证分割 / 上下和 / `Integrable` / `FTCStatement` 的**陈述形状**。
- 抽象 `R`：`R`、上下和、`deriv`、`integral` 都是 axiom；FTC **未证明**。
- 结果：18 条声明 checked、0 diagnostic、0 open；exit 0。

## p6-real-calculus.sokonanoda

- 目的：验证 M7 实数层微积分的**形状**能不能写在**已交付的真实载体**上：`Real := Quot realRel`、
  `realLe`、`addRel` 从 `lib/` import（另有 `lib.Order` 的 `UpperBound`/`IsSup`），不再用抽象 R。
- 内容：`Good`（有 Cauchy 代表元）、`realLt`、`closeR`（双边不等式，ε 用 `Real`）、
  `TendsToAt` / `ContinuousAt` / `ContinuousOn`、`IsSlope` / `HasDerivAt`（乘积等式，无除法）、
  `IsMaxOn` / `EVTStatement`、`LUBStatement`（复用 `lib/Order` 的 `UpperBound` / `IsSup`）、
  `RolleStatement` / `MVTStatement`。
- 未建的二元乘法以 `axiom mulRel` 占位；一元取负以 `axiom realNeg` 占位（将收编单元59 的
  `Real.neg`）；`subRel = addRel a (realNeg b) c`。这是 **probe-local 形状占位**，不改信任基。
- 运行：

  ```bash
  scripts/soko grade "$PWD/courses/analysis/probes/p6-real-calculus.sokonanoda"
  ```

- 0.100.0 本机结果：18 条声明 checked、0 diagnostic、0 open；exit 0。
- 结论：M7 的设计（`courses/analysis/ROUTE.md` §9）在真实商载体上可写；设计文档见同文件 §9。

## 当前合集

P1 + P2 + P3 + P4 + P5：**11 + 25 + 3 + 12 + 18 = 69 条声明 checked**，0 diagnostic，0 open。
P6 另 **18 条 checked**（在真实 M2 库上），0 diagnostic，0 open；合计 **87 条**。


