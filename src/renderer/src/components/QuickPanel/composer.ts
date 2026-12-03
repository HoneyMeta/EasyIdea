/**
 * The quick panel reads the composer it sits in directly: the textarea under `.inputbar`. These
 * helpers find what was typed after the last trigger symbol and work out how to remove it again.
 */

export const composerTextarea = () => document.querySelector<HTMLTextAreaElement>('.inputbar textarea')

/** Text from the last '/' or '@' before the caret, symbol included; null when there is none. */
export function typedQuery(textarea: HTMLTextAreaElement): string | null {
  const before = textarea.value.slice(0, textarea.selectionStart)
  const at = Math.max(before.lastIndexOf('/'), before.lastIndexOf('@'))
  return at < 0 ? null : before.slice(at)
}

/** The search term of a query: without its leading symbol. */
export const termOf = (query: string) => query.replace(/^[/@]/, '')

export type TriggerRemoval = {
  /** First character to delete, and where the caret goes afterwards. */
  from: number
  /** End of the deletion (the caret position when it was planned). */
  to: number
  /** The trigger symbol that was found. */
  symbol: string
  /** Where the segment to check starts in the text, and what it must still read. */
  segmentAt: number
  segment: string
  withSymbol: boolean
}

/**
 * Plans deleting the trigger typed just before the caret: a symbol at the start of the text or
 * after a space, followed by anything but whitespace. With `withSymbol`, the symbol and the space
 * before it go too; otherwise only what follows the symbol.
 */
export function planTriggerRemoval(textarea: HTMLTextAreaElement, withSymbol: boolean): TriggerRemoval | null {
  const caret = textarea.selectionStart ?? 0
  const found = /(^| )([@/]\S*)$/.exec(textarea.value.slice(0, caret))
  if (!found || !found[2]) return null
  const symbolAt = found.index + found[1].length
  const from = withSymbol ? found.index : symbolAt + 1
  if (from >= caret) return null
  const skip = withSymbol ? 0 : 1
  return {
    from,
    to: caret,
    symbol: found[2][0],
    segmentAt: symbolAt + skip,
    segment: found[2].slice(skip),
    withSymbol
  }
}

/**
 * The composer text with a planned removal applied. The text comes back unchanged when it no longer
 * holds the planned segment, or when the panel's search (`typed`, with its symbol) disagrees with it.
 */
export function applyTriggerRemoval(text: string, plan: TriggerRemoval, typed: string): string {
  const typedSegment = plan.withSymbol || !typed.startsWith(plan.symbol) ? typed : typed.slice(1)
  if (typedSegment && typedSegment !== plan.segment) return text
  const end = plan.segmentAt + plan.segment.length
  if (plan.segmentAt < 0 || end > text.length || text.slice(plan.segmentAt, end) !== plan.segment) return text
  const from = Math.min(Math.max(plan.from, 0), text.length)
  const to = Math.max(from, Math.min(plan.to, text.length))
  return from < to ? text.slice(0, from) + text.slice(to) : text
}
