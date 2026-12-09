## 当前快照（2026-12-10 · 分析课单元计数对齐）

M7-B1 的单元198 在 2026-12-02 落库后，`courses/analysis/course.json` 与 `units/` 都是 198 个单元（卷 II 72、卷 III 105、卷 IV 21；19 章），但根 `README.md`、`ROADMAP.md` §10.2、`courses/analysis/ROUTE.md` 与 `docs/CI-FAILURES.md` 仍写 197（卷 IV 20、18 章）。本轮把四处读数改写为 198，不动课程源、题库与生成产物。

计数由 `course.json` 的 `volumes[].chapters[].units[]` 汇总，`units/` 排除 `solutions/` 后同为 198 个入口文件；`docs-lint`、`status-lint`、`check-budgets --layer attention`、`check-site` 均 rc=0。本轮没有 `.sokonanoda` 改动，`style_lint` 只扫描 `.sokonanoda`，Markdown 不进入它的判据。

## 当前快照（2026-12-09 · gates-course 超时契约对齐）

main run 48204824333 在 `gates-course` 的 75 分钟上限被取消，analysis 门禁已跑 70m47s。analysis 步骤写着 90 分钟，job 上限只有 75，预算到不了。本轮把上限抬到 100，并在 `scripts/ci-yml-lint.py` 加判据 ④：job 的 `timeout-minutes` 不得小于自己的 step 上限，自检用 75/90 负向夹具。

analysis 的 `.sokonanoda` 实测 22 GB（compiled 19 GB），超过 GitHub 缓存 10 GB 上限，不能照搬 set-theory 缓存。`ci-yml-lint` 12/12 与全量 rc=0；`docs-lint`、`status-lint`、`budgets`、`notation-lint` 均 rc=0；analysis 门禁 rc=0（556 目标 / 5670 checked）。

## 当前快照（2026-12-09 · G-58/G-74 旧边界表述清理（第二批））

单元 6、16、19、28、33、34、43、55–57 的旧边界注释按 0.81.0 的实际能力回写。G-74 已修（`Classical.em` 可用），G-58 已修（`Bool.rec.{1}` 能造判别谓词）。只改注释，不动声明、练习与答案；同步 knowledge 数据的 source 行号，重建 dataset（2135 题 / 321 单元），`--check` 干净。

set-theory 258 目标 / 2191 checked、analysis 556 目标 / 5670 checked，均 0 rejected / 0 solutions_open / 0 lib_open；`notation-lint`、`docs-lint`、`status-lint`、`budgets`、`check-site`、dataset `--check` 均 rc=0；`style_lint` 新增 0 处。
