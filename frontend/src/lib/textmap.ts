// Character offsets into a chapter's text content (UTF-16 units, as the DOM
// counts them). Highlights, bookmarks, progress and TTS sentences are all
// stored this way, so they survive re-rendering the chapter.

const BLOCK_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'DIV', 'SECTION', 'ARTICLE',
  'TD', 'TH', 'DT', 'DD', 'FIGCAPTION', 'CAPTION', 'ASIDE', 'HEADER', 'FOOTER', 'TR', 'TABLE', 'BODY',
])

function textWalker(root: Node): TreeWalker {
  return document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
}

/** Offset of the boundary point (node, offset) within root's text. */
export function offsetOf(root: Node, node: Node, offset: number): number {
  const r = document.createRange()
  r.setStart(root, 0)
  try {
    r.setEnd(node, offset)
  } catch {
    return 0
  }
  return r.toString().length
}

/** Text node and local offset for a text offset (clamped to the content). */
export function pointAt(root: Node, target: number, preferNext = false): { node: Text; offset: number } | null {
  const w = textWalker(root)
  let pos = 0
  let last: Text | null = null
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const len = n.data.length
    if (target < pos + len || (!preferNext && target === pos + len)) {
      return { node: n, offset: target - pos }
    }
    pos += len
    last = n
  }
  return last ? { node: last, offset: last.data.length } : null
}

export function rangeFromOffsets(root: Node, start: number, end: number): Range | null {
  const s = pointAt(root, start, true)
  const e = pointAt(root, end, false)
  if (!s || !e) return null
  const r = document.createRange()
  r.setStart(s.node, s.offset)
  r.setEnd(e.node, e.offset)
  return r
}

/** Offsets of a DOM range relative to root, or null if outside root. */
export function offsetsOfRange(root: Node, range: Range): { start: number; end: number } | null {
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  const start = offsetOf(root, range.startContainer, range.startOffset)
  const end = offsetOf(root, range.endContainer, range.endOffset)
  return end > start ? { start, end } : null
}

/**
 * Wraps the text between start and end in elements made by make(). Each text
 * node piece is wrapped separately, so ranges may cross element boundaries.
 */
export function wrapOffsets(root: Node, start: number, end: number, make: () => HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  const w = textWalker(root)
  const pieces: { node: Text; from: number; to: number }[] = []
  let pos = 0
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const len = n.data.length
    const from = Math.max(start - pos, 0)
    const to = Math.min(end - pos, len)
    if (to > from) pieces.push({ node: n, from, to })
    pos += len
    if (pos >= end) break
  }
  for (const { node, from, to } of pieces) {
    if (!node.data.slice(from, to).trim() && pieces.length > 1) continue
    let target = node
    if (from > 0) target = target.splitText(from)
    if (to - from < target.data.length) target.splitText(to - from)
    const el = make()
    target.parentNode!.insertBefore(el, target)
    el.appendChild(target)
    out.push(el)
  }
  return out
}

export function unwrap(els: Iterable<Element>) {
  const parents = new Set<Node>()
  for (const el of els) {
    const p = el.parentNode
    if (!p) continue
    while (el.firstChild) p.insertBefore(el.firstChild, el)
    p.removeChild(el)
    parents.add(p)
  }
  parents.forEach((p) => p.normalize())
}

function blockOf(node: Node, root: Node): Node {
  let el = node.parentElement
  while (el && el !== root) {
    if (BLOCK_TAGS.has(el.tagName)) return el
    el = el.parentElement
  }
  return root
}

/** The chapter's text split by block element, with offsets, for narration. */
export function extractBlocks(root: Node): { start: number; text: string }[] {
  const blocks: { start: number; text: string }[] = []
  const w = textWalker(root)
  let pos = 0
  let current: { start: number; text: string; block: Node } | null = null
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const b = blockOf(n, root)
    if (!current || current.block !== b) {
      if (current) blocks.push({ start: current.start, text: current.text })
      current = { start: pos, text: '', block: b }
    }
    current.text += n.data
    pos += n.data.length
  }
  if (current) blocks.push({ start: current.start, text: current.text })
  return blocks.filter((b) => /\S/.test(b.text))
}

/** Text offset of the first character visible at the top of the scroller. */
export function firstVisibleOffset(root: HTMLElement, scroller: HTMLElement): number {
  const box = scroller.getBoundingClientRect()
  const rootBox = root.getBoundingClientRect()
  const x = Math.min(Math.max(rootBox.left + 24, box.left + 4), box.right - 4)
  for (let dy = 8; dy < Math.min(box.height, 240); dy += 16) {
    const y = box.top + dy
    const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }
    let node: Node | null = null
    let off = 0
    if (doc.caretRangeFromPoint) {
      const r = doc.caretRangeFromPoint(x, y)
      if (r) { node = r.startContainer; off = r.startOffset }
    } else if ((document as any).caretPositionFromPoint) {
      const p = (document as any).caretPositionFromPoint(x, y)
      if (p) { node = p.offsetNode; off = p.offset }
    }
    if (node && root.contains(node)) return offsetOf(root, node, off)
  }
  return -1
}

/** A short snippet of text around an offset, for bookmark labels. */
export function snippetAt(root: Node, offset: number, length = 80): string {
  const text = root.textContent ?? ''
  return text.slice(offset, offset + length * 2).replace(/\s+/g, ' ').trim().slice(0, length)
}
