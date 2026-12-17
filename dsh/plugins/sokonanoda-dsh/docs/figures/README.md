# 课堂笔记图解

这里只放**知识卡到图解**的白名单资产：[`lib/class-notes-figures.mjs`](../../lib/class-notes-figures.mjs)
点名哪些卡片用哪张 PNG；`GET /sokonanoda-notes-asset?path=<name>.png` 只服务这些文件名
（其它路径、其它后缀、`..` 一律拒绝）。

重新生成（TikZ → PDF → PNG，220 dpi）：

```bash
cd dsh/plugins/sokonanoda-dsh/docs/figures
tectonic -X compile injective.tex
pdftoppm -png -r 220 -singlefile injective.pdf injective
tectonic -X compile set-ext.tex
pdftoppm -png -r 220 -singlefile set-ext.pdf set-ext
tectonic -X compile i11-sup.tex
pdftoppm -png -r 220 -singlefile i11-sup.pdf i11-sup
```

| 文件 | 卡片 | 内容 |
|---|---|---|
| `injective.png` | `injective` | 单射：不同输入到达不同输出 |
| `set-ext.png` | `set-ext` | 外延性：互相包含 ⇒ 相等 |
| `i11-sup.png` | `i11-sup` | 上确界：上界阶梯，最低的上界 `b*` 就是上确界 |
| `thm-tikz-image-mono.png` | `image-elim` | 像的成员与单调性（`Set.image_mono`） |

`thm-tikz-image-mono.png` 是从 `dsh/plugins/dsh-inline-image/public/` 复制过来的旧图
（1147×588，2026-11-26 生成，无 `.tex` 源）——课程题库改版后 `image-elim` 这张卡不再
出现在 `cards.json`，但已沉进用户账本的笔记仍需要它；见 issue #158。**新增/删除图解时
必须三件一起改**：这里的 PNG、`class-notes-figures.mjs` 的映射、以及
`test/host.test.mjs` 的「白名单文件都存在」门禁。

图是数学示意，不替代内核判定；文字用英文数学标签，中文说明在笔记正文与 `figcaption`。
