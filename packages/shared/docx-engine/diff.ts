/**
 * Word-level text diff (Myers O(ND)) producing replacement hunks in old-text coordinates.
 *
 * Tokens: runs of letters/digits (Latin, Cyrillic, ...), single CJK characters, whitespace runs,
 * and single other characters. Callers may pass "atomic" ranges in the old text (protected spans:
 * fields, math, drawings) that are treated as single tokens; matching occurrences of their text in
 * the new text are tokenized the same way so they align as a unit.
 */

export interface Hunk {
  /** Start offset in old text. */
  start: number
  /** End offset (exclusive) in old text. */
  end: number
  /** Replacement text. */
  text: string
}

interface Token {
  value: string
  start: number
}

const TOKEN_RE =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\p{L}\p{M}\p{N}_]+|\s+|[\s\S]/gu

function tokenizePlain(text: string, base: number, out: Token[]): void {
  TOKEN_RE.lastIndex = 0
  for (const match of text.matchAll(TOKEN_RE)) {
    out.push({ value: match[0], start: base + (match.index ?? 0) })
  }
}

/** Tokenize with atomic ranges (sorted, non-overlapping). */
export function tokenize(text: string, atomic: Array<{ start: number; end: number }> = []): Token[] {
  const out: Token[] = []
  let cursor = 0
  for (const range of atomic) {
    if (range.end <= range.start || range.start < cursor) continue
    if (range.start > cursor) tokenizePlain(text.slice(cursor, range.start), cursor, out)
    out.push({ value: `\u0000${text.slice(range.start, range.end)}`, start: range.start })
    cursor = range.end
  }
  if (cursor < text.length) tokenizePlain(text.slice(cursor), cursor, out)
  return out
}

function tokenEnd(tokens: Token[], i: number, textLength: number): number {
  return i + 1 < tokens.length ? tokens[i + 1].start : textLength
}

/**
 * Find the atomic texts of the old text in the new text, in order (greedy), so that unchanged
 * protected constructs tokenize identically on both sides.
 */
export function alignAtomicRanges(newText: string, atomicTexts: string[]): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  let cursor = 0
  for (const value of atomicTexts) {
    if (!value) continue
    const found = newText.indexOf(value, cursor)
    if (found < 0) continue
    out.push({ start: found, end: found + value.length })
    cursor = found + value.length
  }
  return out
}

const MAX_EDIT_DISTANCE = 2000

/** Myers diff on token arrays → list of [type, aIndex, bIndex] ops (type 0=equal, 1=delete, 2=insert). */
function myers(a: string[], b: string[]): Array<[number, number, number]> | null {
  const n = a.length
  const m = b.length
  const max = n + m
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  for (let d = 0; d <= max; d++) {
    if (d > MAX_EDIT_DISTANCE) return null
    trace.push(v.slice(offset - d - 1, offset + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x: number
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) x = v[offset + k + 1]
      else x = v[offset + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(trace, a.length, b.length, d)
    }
  }
  return null
}

function backtrack(trace: Int32Array[], n: number, m: number, dEnd: number): Array<[number, number, number]> {
  const ops: Array<[number, number, number]> = []
  let x = n
  let y = m
  for (let d = dEnd; d > 0; d--) {
    // trace[d] holds V after step d-1 (window centered at offset with radius d+1)
    const v = trace[d]
    const get = (k: number) => v[k + d + 1]
    const k = x - y
    let prevK: number
    if (k === -d || (k !== d && get(k - 1) < get(k + 1))) prevK = k + 1
    else prevK = k - 1
    const prevX = get(prevK)
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      ops.push([0, x - 1, y - 1])
      x--
      y--
    }
    if (x === prevX) ops.push([2, x, y - 1])
    else ops.push([1, x - 1, y])
    x = prevX
    y = prevY
  }
  while (x > 0 && y > 0) {
    ops.push([0, x - 1, y - 1])
    x--
    y--
  }
  return ops.reverse()
}

/**
 * Compute replacement hunks turning `oldText` into `newText`.
 * `atomic` lists protected ranges of the old text (kept as single tokens).
 */
export function diffText(oldText: string, newText: string, atomic: Array<{ start: number; end: number }> = []): Hunk[] {
  if (oldText === newText) return []
  return refineHunks(oldText, diffTokens(oldText, newText, atomic), atomic)
}

/**
 * Character-level refinement of token hunks: the common prefix and suffix of the old and new text
 * of a hunk are kept, so typing before/after/inside a word only inserts the typed characters and an
 * unchanged token is never deleted and re-inserted. Boundaries never move inside an atomic range,
 * and surrogate pairs are never split.
 */
export function refineHunks(
  oldText: string,
  hunks: Hunk[],
  atomic: Array<{ start: number; end: number }> = []
): Hunk[] {
  const insideAtomic = (pos: number) => atomic.some((range) => range.start < pos && pos < range.end)
  const splitsPair = (text: string, i: number) =>
    i > 0 && i < text.length && /[\uD800-\uDBFF]/.test(text[i - 1]) && /[\uDC00-\uDFFF]/.test(text[i])
  const out: Hunk[] = []
  for (const hunk of hunks) {
    const old = oldText.slice(hunk.start, hunk.end)
    const text = hunk.text
    if (!old || !text) {
      out.push(hunk)
      continue
    }
    let prefix = 0
    const max = Math.min(old.length, text.length)
    while (prefix < max && old[prefix] === text[prefix]) prefix++
    while (prefix > 0 && (insideAtomic(hunk.start + prefix) || splitsPair(old, prefix) || splitsPair(text, prefix)))
      prefix--
    let suffix = 0
    while (suffix < max - prefix && old[old.length - 1 - suffix] === text[text.length - 1 - suffix]) suffix++
    while (
      suffix > 0 &&
      (insideAtomic(hunk.end - suffix) ||
        splitsPair(old, old.length - suffix) ||
        splitsPair(text, text.length - suffix))
    ) {
      suffix--
    }
    const start = hunk.start + prefix
    const end = hunk.end - suffix
    const newText = text.slice(prefix, text.length - suffix)
    if (start === end && !newText) continue
    out.push({ start, end, text: newText })
  }
  return out
}

function diffTokens(oldText: string, newText: string, atomic: Array<{ start: number; end: number }>): Hunk[] {
  const sortedAtomic = [...atomic].filter((range) => range.end > range.start).sort((x, y) => x.start - y.start)
  const oldTokens = tokenize(oldText, sortedAtomic)
  const newAtomic = alignAtomicRanges(
    newText,
    sortedAtomic.map((range) => oldText.slice(range.start, range.end))
  )
  const newTokens = tokenize(newText, newAtomic)

  // trim common prefix/suffix tokens
  let prefix = 0
  while (
    prefix < oldTokens.length &&
    prefix < newTokens.length &&
    oldTokens[prefix].value === newTokens[prefix].value
  ) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < oldTokens.length - prefix &&
    suffix < newTokens.length - prefix &&
    oldTokens[oldTokens.length - 1 - suffix].value === newTokens[newTokens.length - 1 - suffix].value
  ) {
    suffix++
  }
  const a = oldTokens.slice(prefix, oldTokens.length - suffix).map((token) => token.value)
  const b = newTokens.slice(prefix, newTokens.length - suffix).map((token) => token.value)

  const oldStartOf = (i: number) => (i < oldTokens.length ? oldTokens[i].start : oldText.length)
  const newStartOf = (j: number) => (j < newTokens.length ? newTokens[j].start : newText.length)

  const ops = a.length === 0 || b.length === 0 ? null : myers(a, b)
  if (!ops) {
    const start = oldStartOf(prefix)
    const end = oldStartOf(oldTokens.length - suffix)
    const text = newText.slice(newStartOf(prefix), newStartOf(newTokens.length - suffix))
    return start === end && !text ? [] : [{ start, end, text }]
  }

  const hunks: Hunk[] = []
  let current: { aStart: number; aEnd: number; bStart: number; bEnd: number } | null = null
  const flush = () => {
    if (!current) return
    const start = oldStartOf(prefix + current.aStart)
    const end = current.aEnd > current.aStart ? tokenEnd(oldTokens, prefix + current.aEnd - 1, oldText.length) : start
    const text =
      current.bEnd > current.bStart
        ? newText.slice(
            newStartOf(prefix + current.bStart),
            tokenEnd(newTokens, prefix + current.bEnd - 1, newText.length)
          )
        : ''
    hunks.push({ start, end, text })
    current = null
  }
  let ai = 0
  let bi = 0
  for (const [type] of ops) {
    if (type === 0) {
      flush()
      ai++
      bi++
    } else if (type === 1) {
      if (!current) current = { aStart: ai, aEnd: ai, bStart: bi, bEnd: bi }
      current.aEnd = ++ai
    } else {
      if (!current) current = { aStart: ai, aEnd: ai, bStart: bi, bEnd: bi }
      current.bEnd = ++bi
    }
  }
  flush()
  return hunks
}

/** Apply hunks (old-text coordinates) to a string; used for verification. */
export function applyHunks(text: string, hunks: Hunk[]): string {
  let out = text
  for (const hunk of [...hunks].sort((x, y) => y.start - x.start)) {
    out = out.slice(0, hunk.start) + hunk.text + out.slice(hunk.end)
  }
  return out
}
