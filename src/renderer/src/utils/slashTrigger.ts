export interface SlashQueryMatch {
  query: string
  start: number
  end: number
  slashIndex: number
}

export interface SlashInsertionResult {
  text: string
  caret: number
  slashIndex: number
}

export interface NormalizedSlashTriggerResult extends SlashInsertionResult {
  changed: boolean
}

export function findSlashQuery(text: string, caret: number): SlashQueryMatch | null {
  const safeCaret = Math.max(0, Math.min(caret, text.length))
  const beforeCaret = text.slice(0, safeCaret)
  const slashIndex = beforeCaret.lastIndexOf('/')
  if (slashIndex < 0) return null

  const charBeforeSlash = text[slashIndex - 1] || ''
  if (slashIndex > 0 && !/\s/.test(charBeforeSlash)) {
    return null
  }

  const query = beforeCaret.slice(slashIndex + 1)
  if (/[/\s\n\r\t]/.test(query)) {
    return null
  }

  return {
    query,
    start: slashIndex,
    end: safeCaret,
    slashIndex
  }
}

export function insertSlashTrigger(text: string, selectionStart: number, selectionEnd: number): SlashInsertionResult {
  const safeStart = Math.max(0, Math.min(selectionStart, text.length))
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, text.length))
  const before = text.slice(0, safeStart)
  const after = text.slice(safeEnd)
  const shouldPadBefore = before.length > 0 && !/\s$/.test(before)
  const shouldPadAfter = after.length > 0 && !/^\s/.test(after)
  const inserted = `${shouldPadBefore ? ' ' : ''}/${shouldPadAfter ? ' ' : ''}`
  const slashIndex = before.length + (shouldPadBefore ? 1 : 0)

  return {
    text: `${before}${inserted}${after}`,
    caret: slashIndex + 1,
    slashIndex
  }
}

export function normalizeTypedSlashTrigger(text: string, caret: number): NormalizedSlashTriggerResult | null {
  const safeCaret = Math.max(0, Math.min(caret, text.length))
  const slashIndex = safeCaret - 1
  if (slashIndex < 0 || text[slashIndex] !== '/') {
    return null
  }

  const beforeSlash = text.slice(0, slashIndex)
  const afterSlash = text.slice(slashIndex + 1)
  const shouldPadBefore = beforeSlash.length > 0 && !/\s$/.test(beforeSlash)
  const shouldPadAfter = afterSlash.length > 0 && !/^\s/.test(afterSlash)

  return {
    text: `${beforeSlash}${shouldPadBefore ? ' ' : ''}/${shouldPadAfter ? ' ' : ''}${afterSlash}`,
    caret: beforeSlash.length + (shouldPadBefore ? 1 : 0) + 1,
    slashIndex: beforeSlash.length + (shouldPadBefore ? 1 : 0),
    changed: shouldPadBefore || shouldPadAfter
  }
}

export function replaceSlashQueryWithText(text: string, start: number, end: number, replacement = '') {
  const before = text.slice(0, start)
  const after = text.slice(end)
  const shouldPadBefore = replacement.length > 0 && before.length > 0 && !/\s$/.test(before)
  const shouldPadAfter = replacement.length > 0 && after.length > 0 && !/^\s/.test(after)
  const nextText = `${before}${shouldPadBefore ? ' ' : ''}${replacement}${shouldPadAfter ? ' ' : ''}${after}`.replace(
    /[ \t]{2,}/g,
    ' '
  )

  return {
    text: nextText,
    caret: before.length + (shouldPadBefore ? 1 : 0) + replacement.length + (shouldPadAfter ? 1 : 0)
  }
}
