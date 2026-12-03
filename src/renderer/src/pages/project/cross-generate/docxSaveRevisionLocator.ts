export type DocxSaveRevisionRange = {
  end: number
  start: number
}

export type DocxResolvedSaveRevisionLocator =
  | {
      after: string
      before: string
      candidates?: never
      diagnostics: Record<string, unknown>
      locatorSource: string
      ok: true
      range: DocxSaveRevisionRange
      sourceText: string
    }
  | {
      candidates?: Array<{ after: string; before: string; end: number; start: number; text: string }>
      code: string
      diagnostics: Record<string, unknown>
      error: string
      ok: false
      range?: DocxSaveRevisionRange
    }

function getNestedRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function getStringValue(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

export function normalizeDocxSaveRevisionComparableText(value: unknown): string {
  return (
    String(value || '')
      // \u6298\u53e0\u5404\u79cd\u8fde\u5b57\u7b26/\u7834\u6298\u53f7\u53d8\u4f53\u4e3a\u666e\u901a '-'\uff08\u533a\u95f4\u5f15\u7528\u5982 [15\u201317] \u5e38\u7528 en-dash\uff0c\u6a21\u578b\u56de\u663e\u65f6\u5e38\u6253\u6210 '-'\uff09\uff0c
      // \u5168\u89d2\u62ec\u53f7\u2192\u534a\u89d2\u3002\u5fc5\u987b 1 \u5b57\u7b26\u21921 \u5b57\u7b26\uff0c\u4ee5\u4fdd\u6301 findAllLooseRanges \u91cc\u300c\u5f52\u4e00\u5316\u2194\u539f\u6587\u300d\u7684\u7d22\u5f15\u6620\u5c04\u4e0d\u53d8\u3002
      .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58\ufe63\uff0d]/g, '-')
      .replace(/\uff3b/g, '[')
      .replace(/\uff3d/g, ']')
      .replace(/(?:\s|\u00a0|\u200b|\u200c|\u200d|\u2060|\u2063)+/g, '')
      .trim()
  )
}

export function areComparableTextsCompatible(primary: unknown, secondary: unknown): boolean {
  const first = normalizeDocxSaveRevisionComparableText(primary)
  const second = normalizeDocxSaveRevisionComparableText(secondary)
  if (!first || !second) return false
  if (first === second) return true
  const shorter = first.length <= second.length ? first : second
  const longer = first.length > second.length ? first : second
  if (shorter.length < 12) return false
  return longer.includes(shorter)
}

function normalizeRange(value: unknown): DocxSaveRevisionRange | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  const start = Math.max(0, Math.floor(Number(candidate.start ?? candidate.charStart)))
  const end = Math.max(0, Math.floor(Number(candidate.end ?? candidate.charEnd)))
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return { end, start }
}

export function getDocxSaveRevisionExplicitRange(args: Record<string, unknown>): DocxSaveRevisionRange | null {
  const locator = getNestedRecord(args.locator)
  const metadata = getNestedRecord(args.metadata)
  const candidates = [
    args.start !== undefined || args.end !== undefined ? { start: args.start, end: args.end } : null,
    args.range,
    locator.range,
    args.rewriteRange,
    args.replacementRange,
    args.targetRange,
    metadata.rewriteRange,
    metadata.range
  ]
  for (const candidate of candidates) {
    const range = normalizeRange(candidate)
    if (range) return range
  }
  return null
}

export function hasDocxSaveRevisionLocatorArgs(args: Record<string, unknown>): boolean {
  return Boolean(
    getDocxSaveRevisionExplicitRange(args) ||
      (args.locator && typeof args.locator === 'object') ||
      getStringValue(
        args.sourceText,
        args.originalText,
        args.text,
        args.sourceExcerpt,
        getNestedRecord(args.locator).text,
        getNestedRecord(args.locator).sourceText,
        getNestedRecord(args.locator).selectedText
      )
  )
}

export function getSourceTextHint(args: Record<string, unknown>): string {
  const locator = getNestedRecord(args.locator)
  const metadata = getNestedRecord(args.metadata)
  return getStringValue(
    args.rewriteText,
    args.originalText,
    args.sourceText,
    args.text,
    locator.selectedText,
    locator.sourceText,
    locator.text,
    args.sourceExcerpt,
    metadata.rewriteText,
    metadata.originalText,
    metadata.sourceText,
    metadata.text,
    metadata.sourceExcerpt
  )
}

function getContextHint(args: Record<string, unknown>, side: 'after' | 'before'): string {
  const locator = getNestedRecord(args.locator)
  const metadata = getNestedRecord(args.metadata)
  const keys =
    side === 'before'
      ? ['contextBefore', 'before', 'prefix', 'textBefore']
      : ['contextAfter', 'after', 'suffix', 'textAfter']
  for (const key of keys) {
    const value = args[key] ?? locator[key] ?? metadata[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function findAllExactRanges(text: string, needle: string): DocxSaveRevisionRange[] {
  if (!needle) return []
  const ranges: DocxSaveRevisionRange[] = []
  let offset = 0
  while (offset <= text.length) {
    const index = text.indexOf(needle, offset)
    if (index < 0) break
    ranges.push({ start: index, end: index + needle.length })
    offset = index + Math.max(1, needle.length)
  }
  return ranges
}

function findAllLooseRanges(text: string, needle: string): DocxSaveRevisionRange[] {
  const normalizedNeedle = normalizeDocxSaveRevisionComparableText(needle)
  if (!normalizedNeedle) return []

  const normalizedToOriginal: number[] = []
  let normalizedCursor = 0
  for (let index = 0; index < text.length; index += 1) {
    if (normalizeDocxSaveRevisionComparableText(text[index])) {
      normalizedToOriginal[normalizedCursor] = index
      normalizedCursor += 1
    }
  }

  const normalizedHaystack = normalizeDocxSaveRevisionComparableText(text)
  const ranges: DocxSaveRevisionRange[] = []
  let normalizedIndex = 0
  while (normalizedIndex <= normalizedHaystack.length) {
    const index = normalizedHaystack.indexOf(normalizedNeedle, normalizedIndex)
    if (index < 0) break
    const start = normalizedToOriginal[index]
    const lastNormalizedIndex = index + normalizedNeedle.length - 1
    const lastOriginalIndex = normalizedToOriginal[lastNormalizedIndex]
    if (typeof start === 'number' && typeof lastOriginalIndex === 'number') {
      ranges.push({ start, end: lastOriginalIndex + 1 })
    }
    normalizedIndex = index + Math.max(1, normalizedNeedle.length)
  }
  return ranges
}

function uniqueRanges(ranges: DocxSaveRevisionRange[]): DocxSaveRevisionRange[] {
  return Array.from(new Map(ranges.map((range) => [`${range.start}:${range.end}`, range])).values())
}

function buildCandidate(
  plainText: string,
  range: DocxSaveRevisionRange
): { after: string; before: string; end: number; start: number; text: string } {
  return {
    after: plainText.slice(range.end, Math.min(plainText.length, range.end + 80)),
    before: plainText.slice(Math.max(0, range.start - 80), range.start),
    end: range.end,
    start: range.start,
    text: plainText.slice(range.start, range.end)
  }
}

function filterRangesByContext(
  plainText: string,
  ranges: DocxSaveRevisionRange[],
  args: Record<string, unknown>
): DocxSaveRevisionRange[] {
  const before = getContextHint(args, 'before')
  const after = getContextHint(args, 'after')
  if (!before && !after) return ranges
  const normalizedBefore = normalizeDocxSaveRevisionComparableText(before)
  const normalizedAfter = normalizeDocxSaveRevisionComparableText(after)
  return ranges.filter((range) => {
    const beforeText = normalizeDocxSaveRevisionComparableText(
      plainText.slice(Math.max(0, range.start - 500), range.start)
    )
    const afterText = normalizeDocxSaveRevisionComparableText(
      plainText.slice(range.end, Math.min(plainText.length, range.end + 500))
    )
    const beforeMatches = !normalizedBefore || beforeText.endsWith(normalizedBefore)
    const afterMatches = !normalizedAfter || afterText.startsWith(normalizedAfter)
    return beforeMatches && afterMatches
  })
}

function pickNearestRange(
  ranges: DocxSaveRevisionRange[],
  preferred?: DocxSaveRevisionRange | null
): DocxSaveRevisionRange | undefined {
  if (ranges.length === 0) return undefined
  if (ranges.length === 1 || !preferred) return ranges[0]
  // 多处内容命中时，用调用方传入的（可能已漂移的）range 作为“就近”提示挑最接近的一处，
  // 避免落到相邻段/旧位置；这是消歧提示而非一等定位。
  let best = ranges[0]
  let bestDistance = Math.abs(ranges[0].start - preferred.start)
  for (const range of ranges.slice(1)) {
    const distance = Math.abs(range.start - preferred.start)
    if (distance < bestDistance) {
      best = range
      bestDistance = distance
    }
  }
  return best
}

function chooseUniqueRange(
  plainText: string,
  ranges: DocxSaveRevisionRange[],
  args: Record<string, unknown>,
  preferredRange?: DocxSaveRevisionRange | null
): {
  candidates?: Array<{ after: string; before: string; end: number; start: number; text: string }>
  range?: DocxSaveRevisionRange
} {
  const unique = uniqueRanges(ranges)
  const contextual = filterRangesByContext(plainText, unique, args)
  const effective = contextual.length > 0 ? uniqueRanges(contextual) : unique
  if (effective.length === 1) return { range: effective[0] }
  // 上下文过滤后仍多命中：若调用方给了 range 提示，按就近择优；否则交回候选让模型补 context。
  if (effective.length > 1) {
    if (preferredRange) return { range: pickNearestRange(effective, preferredRange) }
    return { candidates: effective.slice(0, 8).map((range) => buildCandidate(plainText, range)) }
  }
  if (unique.length > 1) {
    if (preferredRange) return { range: pickNearestRange(unique, preferredRange) }
    return { candidates: unique.slice(0, 8).map((range) => buildCandidate(plainText, range)) }
  }
  return { candidates: [], range: undefined }
}

function successResult(params: {
  args: Record<string, unknown>
  extraDiagnostics?: Record<string, unknown>
  locatorSource: string
  plainText: string
  range: DocxSaveRevisionRange
  sourceText?: string
}): DocxResolvedSaveRevisionLocator {
  const sourceText = params.sourceText || params.plainText.slice(params.range.start, params.range.end)
  const locator = getNestedRecord(params.args.locator)
  return {
    after: params.plainText.slice(params.range.end, Math.min(params.plainText.length, params.range.end + 900)),
    before: params.plainText.slice(Math.max(0, params.range.start - 900), params.range.start),
    diagnostics: {
      contextAfterProvided: Boolean(getContextHint(params.args, 'after')),
      contextBeforeProvided: Boolean(getContextHint(params.args, 'before')),
      locatorParagraphIndex: locator.paragraphIndex,
      sourceLength: sourceText.length,
      ...params.extraDiagnostics
    },
    locatorSource: params.locatorSource,
    ok: true,
    range: params.range,
    sourceText
  }
}

function failureResult(params: {
  candidates?: Array<{ after: string; before: string; end: number; start: number; text: string }>
  code: string
  diagnostics?: Record<string, unknown>
  error: string
  range?: DocxSaveRevisionRange
}): DocxResolvedSaveRevisionLocator {
  return {
    candidates: params.candidates,
    code: params.code,
    diagnostics: params.diagnostics || {},
    error: params.error,
    ok: false,
    range: params.range
  }
}

export function resolveDocxSaveRevisionLocator(
  plainText: string,
  args: Record<string, unknown>
): DocxResolvedSaveRevisionLocator {
  const sourceText = getSourceTextHint(args)
  const explicitRange = getDocxSaveRevisionExplicitRange(args)

  // 内容锚定优先：只要有 sourceText，就在“当前” plainText 用内容重新定位；
  // explicit range（绝对 char offset）会因前面段落写入而漂移，只能作为多命中时的“就近”消歧提示，
  // 绝不能当一等定位——否则前一段改写后，后续段落会被静默落到错误位置（错位）。
  if (sourceText) {
    const exactChoice = chooseUniqueRange(plainText, findAllExactRanges(plainText, sourceText), args, explicitRange)
    if (exactChoice.range) {
      return successResult({
        args,
        locatorSource: explicitRange ? 'sourceTextNearRange' : 'sourceText',
        plainText,
        range: exactChoice.range,
        sourceText
      })
    }
    if (exactChoice.candidates && exactChoice.candidates.length > 1) {
      return failureResult({
        candidates: exactChoice.candidates,
        code: 'docx_save_revision_locator_ambiguous',
        diagnostics: { sourceLength: sourceText.length },
        error:
          'writing_docx_save_revision 的 sourceText 在当前 DOCX 中存在多个匹配，请补充 contextBefore/contextAfter 或更精确的 range 提示后重试。'
      })
    }

    const looseChoice = chooseUniqueRange(plainText, findAllLooseRanges(plainText, sourceText), args, explicitRange)
    if (looseChoice.range) {
      return successResult({
        args,
        locatorSource: explicitRange ? 'looseSourceTextNearRange' : 'looseSourceText',
        plainText,
        range: looseChoice.range,
        sourceText: plainText.slice(looseChoice.range.start, looseChoice.range.end)
      })
    }
    if (looseChoice.candidates && looseChoice.candidates.length > 1) {
      return failureResult({
        candidates: looseChoice.candidates,
        code: 'docx_save_revision_locator_ambiguous',
        diagnostics: { sourceLength: sourceText.length },
        error:
          'writing_docx_save_revision 的 sourceText 在当前 DOCX 中存在多个宽松匹配，请补充 contextBefore/contextAfter 或更精确的 range 提示后重试。'
      })
    }

    // 给了 sourceText 却在当前文档完全找不到：该段很可能已被前一处修订改写/移动。
    // 仅当 explicit range 当前切片仍与 sourceText 宽松兼容时兜底接受，否则失败而不是盲信漂移 range。
    if (explicitRange && explicitRange.end <= plainText.length) {
      const rangedText = plainText.slice(explicitRange.start, explicitRange.end)
      if (areComparableTextsCompatible(rangedText, sourceText)) {
        return successResult({ args, locatorSource: 'range', plainText, range: explicitRange, sourceText: rangedText })
      }
    }
    return failureResult({
      code: 'docx_save_revision_range_mismatch',
      diagnostics: {
        plainTextLength: plainText.length,
        rangedPreview:
          explicitRange && explicitRange.end <= plainText.length
            ? plainText.slice(explicitRange.start, explicitRange.end).slice(0, 160)
            : '',
        sourcePreview: sourceText.slice(0, 160)
      },
      error:
        'writing_docx_save_revision 的 sourceText 已无法在当前 DOCX 中定位（很可能前一处修订改变了文档），请重新读取 writing_docx_offline_get_structure 的最新 paragraphs[].text/locator/contextBefore/contextAfter 后重试，不要复用旧的绝对 range。',
      range: explicitRange || undefined
    })
  }

  // 没有 sourceText：只能依赖 explicit range，无法做内容校验，标记 unverifiedRange。
  if (explicitRange) {
    if (explicitRange.end > plainText.length) {
      return failureResult({
        code: 'docx_save_revision_range_out_of_bounds',
        diagnostics: { plainTextLength: plainText.length },
        error:
          'writing_docx_save_revision 的 range 超出当前 live plainText 长度（文档可能已被前一处修订改变长度，请改用 sourceText 定位）。',
        range: explicitRange
      })
    }
    const rangedText = plainText.slice(explicitRange.start, explicitRange.end)
    if (!rangedText.trim()) {
      return failureResult({
        code: 'docx_save_revision_range_mismatch',
        diagnostics: { plainTextLength: plainText.length },
        error:
          'writing_docx_save_revision 的 range 当前指向空白内容，请改用 sourceText + contextBefore/contextAfter 定位。',
        range: explicitRange
      })
    }
    return successResult({
      args,
      extraDiagnostics: { unverifiedRange: true },
      locatorSource: 'rangeUnverified',
      plainText,
      range: explicitRange,
      sourceText: rangedText
    })
  }

  return failureResult({
    code: 'docx_save_revision_locator_not_found',
    diagnostics: { sourceLength: sourceText.length },
    error: 'writing_docx_save_revision 未找到可用的 targetId、start/end、range、locator 或唯一 sourceText。'
  })
}
