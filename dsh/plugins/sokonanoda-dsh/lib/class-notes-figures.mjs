/**
 * Figures attached to class notes.
 *
 * A note only gets a figure through this explicit table: the asset route
 * serves exactly the files named here (`path` must be one of them), never an
 * arbitrary PNG. Adding a figure is a two-line change plus the PNG under
 * `dsh/plugins/sokonanoda-dsh/docs/figures/`.
 */

export const FIGURE_ROUTE = '/sokonanoda-notes-asset'

/** card id → figure descriptors. `file` is a basename, never a path.
 * `width`/`height` are the PNG's intrinsic pixel size so the page can reserve
 * the aspect ratio before lazy images load (no scroll-anchor jump while
 * jumping to a note, #160 P4). */
export const NOTE_FIGURES = Object.freeze({
  injective: Object.freeze([
    Object.freeze({
      id: 'injective',
      file: 'injective.png',
      width: 1128,
      height: 600,
      title: '单射：不同输入不会撞到同一个输出',
      alt: '两个不同的 A 中元素沿映射 f 送到 B 中两个不同的元素',
    }),
  ]),
  'set-ext': Object.freeze([
    Object.freeze({
      id: 'set-ext',
      file: 'set-ext.png',
      width: 1128,
      height: 626,
      title: '外延性：互相包含 ⇒ 相等',
      alt: 'A ⊆ B 与 B ⊆ A 同时成立时两个集合重合',
    }),
  ]),
  /* #316：i11-sup 知识卡的演示图（上确界阶梯）——同一个概念在课堂笔记里用
   * TikZ 版 PNG 呈现，卡片内是内联 SVG（`knowledgeDemo`），两者内容对应。 */
  'i11-sup': Object.freeze([
    Object.freeze({
      id: 'i11-sup',
      file: 'i11-sup.png',
      width: 1147,
      height: 588,
      title: '上确界：最小的那个上界',
      alt: '上界 b1、b2 与最小上界 b* 的阶梯；A 的点都在每条上界线下方',
    }),
  ]),
  /* 旧账本里的卡片 id（课程题库改版后该卡不再出现在 cards.json，但已经
   * 沉进用户账本的笔记不能因此丢图）。PNG 来自
   * `dsh/plugins/dsh-inline-image/public/thm-tikz-image-mono.png`（同一张
   * Set.image_mono 图）；旧实现 `767e7197` 的映射缺 `file` 字段，见 #158。 */
  'image-elim': Object.freeze([
    Object.freeze({
      id: 'image-elim',
      file: 'thm-tikz-image-mono.png',
      width: 1147,
      height: 588,
      title: '像的成员与单调性',
      alt: '像的成员刻画与 image_mono 图解',
    }),
  ]),
})

/** Every PNG the asset route may serve. */
export function allowedFigureFiles() {
  const files = new Set()
  for (const figures of Object.values(NOTE_FIGURES)) {
    for (const figure of figures) files.add(figure.file)
  }
  return files
}

/** Ledger-ready figures for one note id, with a same-origin `src`. */
export function figuresForNote(noteId) {
  const figures = NOTE_FIGURES[noteId]
  if (!Array.isArray(figures)) return []
  return figures.map((figure) => ({
    id: figure.id,
    title: figure.title,
    alt: figure.alt,
    file: figure.file,
    width: figure.width,
    height: figure.height,
    src: `${FIGURE_ROUTE}?path=${encodeURIComponent(figure.file)}`,
  }))
}
