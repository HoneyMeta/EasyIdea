/**
 * Long tool output is cut before it reaches the DOM (a huge <pre> freezes the window). The cut lands
 * on a line break when one is near the limit (within its last fifth).
 */
const OUTPUT_LIMIT = 50_000

export interface TruncateResult {
  data: string
  isTruncated: boolean
  /** Length before cutting, for the "… KB more" note. */
  originalLength: number
}

export function truncateOutput(output: string | undefined | null, maxLength: number = OUTPUT_LIMIT): TruncateResult {
  const text = output || ''
  if (text.length <= maxLength) return { data: text, isTruncated: false, originalLength: text.length }
  const head = text.slice(0, maxLength)
  const lineEnd = head.lastIndexOf('\n')
  return {
    data: lineEnd > maxLength * 0.8 ? head.slice(0, lineEnd) : head,
    isTruncated: true,
    originalLength: text.length
  }
}

/** Lines with any non-blank character. */
export const countLines = (output: string | undefined | null) =>
  output ? output.split('\n').filter((line) => line.trim() !== '').length : 0
