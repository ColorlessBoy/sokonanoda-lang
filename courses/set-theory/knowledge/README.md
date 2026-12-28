# 知识库（knowledge）

**内容（文本）是唯一资产**：知识卡、选择题、调度参数都固化在 `data/` 里，可评审、可 diff、
可逐渐优化；PNG / 聊天卡片 / 右栏面板 / 自测页都只是同一份数据的**渲染器**或**消费者**。

> **多课程（C9.3）**：本库同时承载卷 I 集合论与卷 II/III 分析课；分析课按
> `CONTENT-PLAN.md` §2.2 的批次逐波注册 KP 并同步出题，source 写仓库根相对的
> `courses/analysis/units/…:行号`。工具仍只有这一套 `validate.py` / `coverage.py` /
> `verify_batch.py` / `engine.py`，不复制第二套。

## 结构

| 路径 | 作用 |
|---|---|
| `DESIGN.md` | **三层自适应系统设计**（L1 交互 / L2 调度 / L3 维护）+ 阶段验收 |
| `SCHEMA.md` | **题库/知识点 schema 的可执行规格与 checklist**（字段、约束、source 规则、批次流程） |
| `data/knowledge-points.json` | **知识点注册表**（`soko.knowledge-points/1`；kind/chapter/prereq/`saturation.min,target`/keyPoint） |
| `data/questions.json` | 题库（`soko.choice-bank/1`；卷 I + 卷 II/III；choice/short/explain/proof；含 difficulty/variants/prereq/**kps**） |
| `data/cards.json` | 知识卡（`soko.knowledge-cards/1`；含 tags/prereq/**kps**（可选：命中题目 kps 时优先匹配）） |
| `data/proof-exercises.json` | **证明题题库**（`soko.proof-exercises/1`；**派生数据，勿手改**：由 `python3 scripts/build-proof-exercises.py` 从题目集数据集 生成，经 `proof_form_worthy` 证明含量筛选（519 → 221，#316；`selection` 字段记规则与计数）与内核对拍模板/解答；`--check`/`--precheck`/`--selftest` 见 `#289`） |
| `data/params.json` | L2 调度参数（`soko.learn-params/1`：eta/权重/阈值；`unit_probe_target`/`probe_min_questions` 是调度 v2 的单元连续与三题探针门槛；`map.solved_accuracy_above`+`map.min_probes` 是学习地图的已解/探针中/薄弱分界；`path.levelSize` 是顺序模式每关题数；`proof.minChoicePerKp`/`proof.exerciseEvery` 是证明题穿插（`#299`，`exerciseEvery=0` 关闭）） |
| `engine.py` | **L2 引擎**：掌握度（Elo）+ 推荐式召回 + 去重/变式/复习/知识卡触发（`explain_for` 按 **kp 优先 + IDF 稀有标签加权** 选卡）+ **学习地图/指标**（`map`/`state`）；校准阶梯与钻取过滤都由题库数据推导；**第 4 条证明题轨道**（`proof-next`/`proof-save [--batch-start]`/`mark-proof`/`proof-rewind [--keep-future]`/`proof-restore-future`/`proof-pending-plan`/`proof-hint`/`proof-reopen` 等；`proof_future` 存旧卡回退保留的后续分支，`proof_pending_plan`/`proof_last_batch` 存跨目标待执行计划与提交批次；状态与选择题同一份；契约见插件 docs 子目录的 `proof-track.md`）；含 `selftest`/`simulate` |
| `learning_path.py` | **顺序路径**（#256）：把题库出现顺序切成 `单元 → 关卡`（`params.path.levelSize`，默认 5），同一 `(chapter, unit)` 聚合，进度由 `history`/`skipped` 派生；供 `engine.py next --order-mode sequential` 使用 |
| `path_snapshot.py` | **闯关快照**（#256 P1）：题库 + `quiz/` 状态目录 → 章节/单元/关卡/当前进度的只读 JSON，供 DSH 右侧栏「闯关」面板消费 |
| `validate.py` | 三份数据的结构自检（含交叉引用、权重和、参数范围、**每题 kps 引用/章节归属**、**KP keyPoint/prereq 无环**、**lessons 同步**、**全库 source 的文件:行号**），退出码 1 = 不合格；CI 的 `gates-course` 在重活前跑它 |
| `coverage.py` | **知识点 × 题目覆盖门禁**（**按可服务题**：遵守 `params.selection.exclude`，与 `engine.py` 同口径；`--include-excluded` 切全库诊断）：按 `saturation` 逐 KP 算红/黄/绿 + 章节汇总 + `reports/coverage-<时间>.json`；有红 exit 1 |
| `CONTENT-PLAN.md` | 覆盖计划：实测缺口、题量估算、分阶段批次与第一批题目清单 |
| `verify_batch.py` | 批次验收：结构/source 行号/选项长度与 why 质量逐条核验 + 内存注入预测覆盖变化（不改仓库） |
| `text_lint.py` | **文本公理门禁**（X1–X10）：完整性/白话/例子/句长/指代/空话/故事要素；`--selftest` 红绿对照、`--review` 人工清单、存量基线只减不增；公理见 `skills/sokonanoda-prep/references/text-axioms.md` |
| `review.py` | **L3 复盘**（C9.5）：读引擎状态/导出日志 → 薄弱 tag 与知识点、错题、正确率/耗时/KP 覆盖、代码题进度、下一批建议、内容缺口；`--selftest` 自检聚合器 |
| `render.py` | 知识卡 → `out/<id>.png`（Chrome 无头截图，2x） |
| `scripts/card-lint.py`（仓库根） | **知识卡门禁**：选项里点名的引理必须出现在实际推送卡里（#150 起还要求被覆盖的引理给出结论/签名）；`--selftest` 红绿对照、`--data-dir` 复现、存量基线只减不增；判据与补卡流程见 `skills/sokonanoda-prep/references/card-coverage.md` |
| `scripts/lesson-preflight.py`（仓库根） | **会话预检门禁**：出题前检查即将发给学习者的题（文本 X11=blocker + 卡片覆盖 + 无卡兜底）；`--selftest` 红/绿对照、content 模式存量基线只减不增；判据见 `skills/sokonanoda-prep/references/lesson-preflight.md` |
| `build_quiz.py` | 题库 → `out/quiz.html`（零延迟自测页；离线可用） |
| `draw.py` | 按 chapter/level 抽题（可 `--seed` 复现） |
| `out/` · `reports/` | 渲染产物 / 评测与复盘报告 |

## 工作流

```sh
# 数据自检（改任何 data/*.json 后必跑）
python3 courses/set-theory/knowledge/validate.py
# 知识点覆盖门禁（内容线）：红则 exit 1，报告落 reports/
python3 courses/set-theory/knowledge/coverage.py
# 文本公理门禁（表达底线）：errors 判红；存量 warnings 冻结在 text-lint-baseline.json
python3 courses/set-theory/knowledge/text_lint.py
python3 courses/set-theory/knowledge/text_lint.py --selftest
# 知识卡覆盖门禁（选项点名的引理必须出现在实际推送卡里）
python3 scripts/card-lint.py
python3 scripts/card-lint.py --selftest
# 会话预检门禁（出题前：文本规则 + 卡片覆盖 + 无卡兜底）
python3 scripts/lesson-preflight.py --all
python3 scripts/lesson-preflight.py --selftest

# L2 引擎：自检 / 出下一题 / 判卷 / 快照 / 学习地图 / 离线评测
python3 courses/set-theory/knowledge/engine.py selftest
python3 courses/set-theory/knowledge/test_sequential.py   # 顺序路径的独立判据
python3 courses/set-theory/knowledge/test_path_snapshot.py  # 闯关快照的独立判据
python3 courses/set-theory/knowledge/path_snapshot.py --state-dir ~/.dsh/state/sokonanoda-dsh/quiz  # 只读闯关快照
python3 courses/set-theory/knowledge/engine.py next   --state /tmp/s.json --seed 7
python3 courses/set-theory/knowledge/engine.py next   --state /tmp/s.json --order-mode sequential
python3 courses/set-theory/knowledge/engine.py next   --state /tmp/s.json --no-proof  # 只走选择题/教学路径（不恢复/不穿插 proof）
python3 courses/set-theory/knowledge/engine.py next   --state /tmp/s.json --kp kp.i1.mem --level 1  # 显式钻取（数据驱动）
python3 courses/set-theory/knowledge/engine.py answer --state /tmp/s.json --qid I.2.rel-1 --choice 2
python3 courses/set-theory/knowledge/engine.py state  --state /tmp/s.json   # 含 metrics（正确率/耗时/KP 覆盖/代码题）
python3 courses/set-theory/knowledge/engine.py map    --state /tmp/s.json   # 已解/探针中/待做/薄弱 + 代码题
python3 courses/set-theory/knowledge/engine.py simulate --questions 20
python3 courses/set-theory/knowledge/engine.py proof-next --state /tmp/s.json          # 发/恢复一道证明题
python3 courses/set-theory/knowledge/engine.py proof-next --state /tmp/s.json --id <题号>  # 指定题号
python3 courses/set-theory/knowledge/engine.py proof-save --state /tmp/s.json --body '["intro x"]'  # 落一条已判过的步骤
python3 courses/set-theory/knowledge/engine.py proof-hint --state /tmp/s.json         # 课程提示（不含答案）
python3 courses/set-theory/knowledge/engine.py proof-rewind --state /tmp/s.json --stage 1  # 截断（不存快照）
python3 courses/set-theory/knowledge/engine.py proof-rewind --state /tmp/s.json --stage 4 --keep-future  # #364：截断并把被跳过的当前分支存进 proof_future
python3 courses/set-theory/knowledge/engine.py proof-restore-future --state /tmp/s.json  # #364：恢复保留的后续分支（与当前分支互换，可再切回）
python3 courses/set-theory/knowledge/engine.py proof-pending-plan --state /tmp/s.json --clear  # #366：清空跨目标待执行计划（--plan '{...}' 记录）
python3 courses/set-theory/knowledge/engine.py mark-proof --state /tmp/s.json --solved  # 收口 + 写 history
python3 courses/set-theory/knowledge/engine.py skip-proof --state /tmp/s.json         # 跳过

# 知识卡渲染 / 自测页 / 抽题
python3 courses/set-theory/knowledge/render.py --all
python3 courses/set-theory/knowledge/build_quiz.py
python3 courses/set-theory/knowledge/draw.py --chapter I.2 --level 2 --count 1 --seed 7

# L3 复盘（Host 导出 JSONL 或直接读引擎状态；报告落 reports/，不进 git）
python3 courses/set-theory/knowledge/review.py --selftest
python3 courses/set-theory/knowledge/review.py --state ~/.dsh/state/sokonanoda-dsh/quiz/default.json
```

## 约定

1. **不允许现场编内容**：教学/出题只从 `data/` 取；加内容 = 改 JSON → `validate.py` → 再渲染；
2. 答案必须能由课程标准库或单元原文核验（每题 `source` 可查），错项在 `why` 里说明；
3. **调度参数进 `params.json`**、带版本号；评测报告落 `reports/`，内容/参数变更可回溯；
4. 展示形态随场景换（PNG / 聊天卡 / 右栏面板 / 自测页），**数据只有一份**；
5. **指标口径（C9.5 + 调度 v2）**：正确率、KP 覆盖、已解/探针中/待做/薄弱都用**结构计数**；作答 1–2 题的 KP 记「探针中」（`map.min_probes`）；每题耗时只记录并汇总（avg/median/max），**不设绝对毫秒判据**；学习地图与插件 progress 卡读同一份 `engine.py map` 快照；报告/日志不写个人路径。
