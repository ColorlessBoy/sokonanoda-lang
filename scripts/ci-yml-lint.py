#!/usr/bin/env python3
# 本文件提到的 `docs/**` 指针都指向**已收口删除**的设计文档（原文在 git 历史里）：要读原文用 `git log --all -- <path>`。doc-refs: history-only
"""`.github/workflows/*.yml` 的静态校验（2026-09-26 事故 ✓）。

**事故** ✓：我给 `ci.yml` 加一步时，把新的 `run:` 写进了**上一个 step 的映射里** ✗
⇒ 同一个 step 出现**两个 `run:` 键** ✗ ⇒
**`yaml.safe_load` 静默取最后一个** ✓（所以我本地"验过了"是假的 ✗），
**而 GitHub 拒绝整个 workflow** ✗ ⇒ 整轮 **0 个 job、0 秒失败** ✗；
更糟的是：**若 GitHub 接受，`notation-lint` 会被顶掉** ✗（**悄悄关掉一条门禁** ✗）。

⇒ 所以这个脚本用**禁止重复键的严格 loader** ✓ ——
`yaml.safe_load` 不够用 ✗，它不报重复键 ✗。

判据：
  ① 所有 workflow 能被**严格 loader**（禁重复键）解析 ✓；
  ② 每个 job 至少有一步、每步有 `run` 或 `uses` ✓；
  ③ 每个 job 的 `steps` 是列表且非空 ✓；
  ④ job 的 `timeout-minutes` 不小于它自己 step 的 `timeout-minutes` ✓
     （2026-12-09：75 分钟的 job 里放着 90 分钟的 analysis 步骤 ⇒ 步骤预算到不了，
     main run 48204824333 因此在 75 分钟被取消；见 `docs/CI-FAILURES.md`）。

退出码：0 = 通过 / 1 = 判红 / 2 = 用法或环境错。
"""
import sys
from pathlib import Path

import _yaml as yaml  # 仓库内 vendored PyYAML（无外部依赖）


class StrictLoader(yaml.SafeLoader):
    """禁止映射里的重复键 —— `yaml.safe_load` 会静默取最后一个 ✗。"""


def _no_duplicates(loader, node, deep=False):
    seen = set()
    for key_node, _ in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in seen:
            raise yaml.constructor.ConstructorError(
                None, None, f"重复键 `{key}`", key_node.start_mark)
        seen.add(key)
    return yaml.SafeLoader.construct_mapping(loader, node, deep)


StrictLoader.add_constructor(
    yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _no_duplicates)


def check_workflow(text: str, label: str) -> list:
    """解析 + 校验**一份** workflow 文本 ⇒ 问题列表。

    **纯函数** ✓（只吃字符串）⇒ `--selftest` 可以喂合成 YAML（不碰文件系统 ✓）。
    """
    bad = []
    try:
        doc = yaml.load(text, Loader=StrictLoader)
    except yaml.YAMLError as e:
        mark = getattr(e, "problem_mark", None)
        where = f"{label}:{mark.line + 1}:{mark.column + 1}" if mark else str(label)
        return [f"{where} YAML 不合法 ✗：{getattr(e, 'problem', e)}"]
    if not isinstance(doc, dict) or "jobs" not in doc:
        return [f"{label} 没有 jobs ✗"]
    if not doc.get("jobs"):
        # ⚠ **本工具存在的理由就是这个** ✗✓（E00 切片 B 抓到的 ✓）：2026-09-26 的事故
        # 形态是「**0 个 job、0 秒失败**」⇒ 而 `jobs:` 为空/`{}` 时下面的 for 循环
        # **跑 0 次** ⇒ 0 条问题 ⇒ **exit 0 判绿** ✗ —— 门禁在自己的核心场景上瞎了 ✗。
        return [f"{label} 的 jobs 为空 ✗（= 当年事故形态：0 个 job ⇒ GitHub 整轮 0 秒失败）"]
    for job_name, job in (doc.get("jobs") or {}).items():
        steps = (job or {}).get("steps")
        if not steps:
            bad.append(f"{label} 的 job `{job_name}` 没有 steps ✗")
            continue
        for i, st in enumerate(steps):
            if not isinstance(st, dict):
                bad.append(f"{label} 的 job `{job_name}` 第 {i+1} 步不是映射 ✗")
            elif "run" not in st and "uses" not in st:
                bad.append(f"{label} 的 job `{job_name}` 第 {i+1} 步既无 run 也无 uses ✗")
        # ④ job 上限必须装得下它自己的 step 上限，否则那个 step 的预算永远到不了：
        #    GitHub 先到 job 上限就整 job `cancelled`，step 的 `timeout-minutes` 还没生效。
        #    只比较两侧都是数字的情形；表达式（`${{ … }}`）量不出来，留给运行时。
        job_timeout = (job or {}).get("timeout-minutes")
        if isinstance(job_timeout, (int, float)) and not isinstance(job_timeout, bool):
            for i, st in enumerate(steps):
                if not isinstance(st, dict):
                    continue
                step_timeout = st.get("timeout-minutes")
                if (isinstance(step_timeout, (int, float))
                        and not isinstance(step_timeout, bool)
                        and step_timeout > job_timeout):
                    name = st.get("name") or f"第 {i+1} 步"
                    bad.append(
                        f"{label} 的 job `{job_name}` 上限 {job_timeout} 分钟，"
                        f"`{name}` 要 {step_timeout} 分钟 ⇒ 步骤预算到不了"
                        "（job 会先被取消）"
                    )
    return bad


def selftest() -> int:
    """**故意喂已知形状** ✓：判据通道自己坏了必须在这里判红 ✓。

    ⚠ 2026-09-27 补（E00 判据强度普查，见 `docs/design/criteria-strength.md` §3.2）：
    本脚本原来**没有任何自检入口** ⇒ 无法自证"能咬住" ✗。
    ⚠ 第 2 个用例是**当年真实事故的形态**（同一个 step 两个 `run:` ⇒ `yaml.safe_load`
    静默取最后一个 ✗ ⇒ GitHub 拒绝整个 workflow ⇒ 整轮 0 job ✗）——
    **守卫必须能咬住这个已知事故** ✓，否则等于没有 ✓。
    """
    good = (
        "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n"
        "    steps:\n      - uses: actions/checkout@v5\n      - run: echo hi\n"
    )
    cases = [
        ("正常 workflow（不该误红）", good, 0),
        ("**重复键**（= 当年事故：一个 step 两个 run）",
         "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n"
         "    steps:\n      - run: echo one\n        run: echo two\n", 1),
        ("job 没有 steps",
         "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n", 1),
        ("step 既无 run 也无 uses",
         "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n"
         "    steps:\n      - name: only-a-name\n", 1),
        ("YAML 语法不合法",
         "name: t\non: push\njobs:\n  a:\n   - broken: [\n", 1),
        ("没有 jobs 键", "name: t\non: push\n", 1),
        # ⚠ 下面三条是 E00 切片 B 指出的**漏掉维度** ✓（原来这三条一条用例都没有）
        ("jobs 为空（= 当年事故形态）", "name: t\non: push\njobs:\n", 1),
        ("jobs 是空映射 {}", "name: t\non: push\njobs: {}\n", 1),
        ("step 不是映射（是字符串）",
         "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n"
         "    steps:\n      - echo hi\n", 1),
        # ⭐ ④ 的负向夹具用 2026-12-09 事故的**真实形状**（job 75 / analysis step 90）：
        #    这条判据必须能咬住那份已经存在的坏输入，否则等于没有。
        ("job 上限 75 < step 上限 90（步骤预算到不了）",
         "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n"
         "    timeout-minutes: 75\n    steps:\n      - run: echo hi\n"
         "        timeout-minutes: 90\n", 1),
        ("job 上限 100 ≥ step 上限 90（正对照）",
         "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n"
         "    timeout-minutes: 100\n    steps:\n      - run: echo hi\n"
         "        timeout-minutes: 90\n", 0),
        ("job 不设上限、step 有上限（默认 360 分钟，放行）",
         "name: t\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n"
         "    steps:\n      - run: echo hi\n        timeout-minutes: 90\n", 0),
    ]
    bad = 0
    for label, text, want in cases:
        got = check_workflow(text, "<selftest>")
        okc = len(got) == want
        print(f"  {'✓' if okc else '✗'} {label:<44} → {len(got)} 条（期望 {want}）")
        if not okc:
            bad += 1
            for b in got:
                print(f"        ↳ {b}")
    print()
    if bad:
        print(f"✗ selftest 判红：{bad}/{len(cases)} 个用例不符 ✗")
        return 1
    print(f"✓ selftest 全过：{len(cases)}/{len(cases)} 个用例符合 ✓")
    return 0


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    # ⚠ **不许静默回落** ✗✓（E00 切片 B 实测 ✓）：这几个脚本原来用 `"--x" in argv`
    # **子串**判模式 ⇒ **错拼的参数被静默忽略、回落成全量检查并 exit 0** ✗ ⇒
    # 表现是「**自检没跑，退出码却是绿的**」✗（我上次"它没有自检"的错结论就是这么来的 ✓）。
    # ⇒ 未知参数一律 **exit 2**（只有 `notation-lint.py` 本来就用 argparse、是对的 ✓）。
    unknown = [a for a in argv if a.startswith("-") and a not in {"--selftest"}]
    if unknown:
        print(f"✗ 未知参数 {unknown} ⇒ 拒绝执行（**不许静默回落全量检查** ✗）", file=sys.stderr)
        return 2
    if "--selftest" in argv:
        return selftest()
    root = Path(".github/workflows")
    if not root.is_dir():
        print("找不到 .github/workflows ✗", file=sys.stderr)
        return 2
    files = sorted(list(root.glob("*.yml")) + list(root.glob("*.yaml")))
    if not files:
        print("没有 workflow 文件 ✗", file=sys.stderr)
        return 2

    bad = []
    for f in files:
        bad.extend(check_workflow(f.read_text(encoding="utf-8"), str(f)))

    if bad:
        print(f"ci-yml-lint：{len(bad)} 条不通过 ✗", file=sys.stderr)
        for b in bad[:20]:
            print(f"  - {b}", file=sys.stderr)
        return 1
    n_jobs = sum(len((yaml.load(f.read_text(encoding='utf-8'), Loader=StrictLoader)
                      .get("jobs") or {})) for f in files)
    print(f"ci-yml-lint ✓ {len(files)} 个 workflow · {n_jobs} 个 job · 无重复键 ✓ · timeout 预算 ✓")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
