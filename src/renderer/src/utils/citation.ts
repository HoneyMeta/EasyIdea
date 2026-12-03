/**
 * Turns the citation markers a model writes into the `<sup data-citation>`
 * links the chat renderer shows as hoverable source badges.
 *
 * Two steps: provider-specific markers are first normalised to `[cite:N]`,
 * then every `[cite:N]` with a known citation becomes a tag.
 */
import type { GroundingSupport } from '@google/genai'
import type { Citation } from '@renderer/types'
import { WebSearchSource } from '@renderer/types'

import { cleanMarkdownContent, encodeHTML } from './formats'

type CitationReference = { citationBlockId?: string; citationBlockSource?: WebSearchSource }

/** The source of the first reference that names one. */
export function determineCitationSource(
  citationReferences: CitationReference[] | undefined
): WebSearchSource | undefined {
  return citationReferences?.find((reference) => reference.citationBlockSource)?.citationBlockSource
}

/** Normalises the markers in `content` and renders them as citation tags. */
export const withCitationTags = (text: string, citations: Citation[], source?: WebSearchSource): string => {
  if (!text || citations.length === 0) return text
  const byNumber = new Map<number, Citation>()
  for (const entry of citations) {
    const raw = entry.content
    byNumber.set(entry.number, { ...entry, content: raw ? cleanMarkdownContent(raw) : raw })
  }
  return mapCitationMarksToTags(normalizeCitationMarks(text, byNumber, source), byNumber)
}

/** Code spans and fenced blocks; citations inside them are left alone. Indented code is not special. */
const CODE_SPANS = /```[\s\S]*?```|`[^`\n]*`/gm

/** Character ranges `[from, to)` of all code in `text`, in order. */
function codeRanges(text: string): Array<[number, number]> {
  return Array.from(text.matchAll(CODE_SPANS), (m) => [m.index, m.index + m[0].length] as [number, number])
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Providers that write `[<sup>N</sup>](url)` themselves. */
const SUPERSCRIPT_SOURCES = new Set<WebSearchSource>([
  WebSearchSource.OPENAI,
  WebSearchSource.OPENAI_RESPONSE,
  WebSearchSource.PERPLEXITY
])

/**
 * Rewrites `[N]`-style markers to `[cite:N]`, but only for numbers present in
 * `citationMap` and never inside code:
 * - OpenAI / OpenAI Responses / Perplexity write `[<sup>N</sup>](url)`;
 * - Gemini writes nothing, so `[cite:N]` is appended after each text segment
 *   listed in the grounding supports of the first citation's metadata;
 * - everything else writes plain `[N]`.
 */
export const normalizeCitationMarks = (
  input: string,
  known: Map<number, Citation>,
  source?: WebSearchSource
): string => {
  // Code ranges are taken from the original text and reused for every pass.
  const code = codeRanges(input)
  const inCode = (at: number) => code.some(([from, to]) => at >= from && at < to)

  let text = input
  const rewrite = (pattern: RegExp, replace: (match: RegExpExecArray) => string | null) => {
    const edits: Array<{ at: number; length: number; value: string }> = []
    for (const match of text.matchAll(pattern)) {
      if (inCode(match.index)) continue
      const value = replace(match)
      if (value !== null) edits.push({ at: match.index, length: match[0].length, value })
    }
    for (const { at, length, value } of edits.reverse()) {
      text = text.slice(0, at) + value + text.slice(at + length)
    }
  }
  const citeIfKnown = (match: RegExpExecArray) => {
    const n = Number.parseInt(match[1], 10)
    return known.has(n) ? `[cite:${n}]` : null
  }

  if (source && SUPERSCRIPT_SOURCES.has(source)) {
    rewrite(/\[<sup>(\d+)<\/sup>\]\([^)]*\)/g, citeIfKnown)
  } else if (source === WebSearchSource.GEMINI) {
    for (const [segment, marked] of geminiSegments(known)) rewrite(new RegExp(escapeRegExp(segment), 'g'), () => marked)
  } else {
    rewrite(/\[(\d+)\]/g, citeIfKnown)
  }
  return text
}

/**
 * Gemini grounding: maps each supported text segment to the same segment
 * followed by `[cite:N]` for every chunk index (0-based, so N = index + 1)
 * that has a citation.
 */
function geminiSegments(known: Map<number, Citation>): Map<string, string> {
  const supports = (known.values().next().value?.metadata ?? []) as GroundingSupport[]
  const segments = new Map<string, string>()
  for (const support of supports) {
    const segment = support.segment?.text
    if (!support.groundingChunkIndices || !segment) continue
    const marks = support.groundingChunkIndices
      .filter((index) => known.get(index + 1))
      .map((index) => `[cite:${index + 1}]`)
      .join('')
    if (marks) segments.set(segment, segment + marks)
  }
  return segments
}

/** Replaces each `[cite:N]` that has a citation with its rendered tag; unknown numbers stay as they are. */
export const mapCitationMarksToTags = (text: string, known: Map<number, Citation>): string =>
  text.replace(/\[cite:(\d+)\]/g, (mark, digits: string) => {
    const found = known.get(Number.parseInt(digits, 10))
    return found ? generateCitationTag(found) : mark
  })

/**
 * `[<sup data-citation='{json}'>N</sup>](url)`. The JSON (HTML-escaped) carries
 * id, url, title (falling back to the hostname) and up to 200 characters of
 * content for the hover card. Non-http urls get an empty link target.
 */
export const generateCitationTag = (source: Citation): string => {
  const { number: id, url, title, hostname, content } = source
  const card = { id, url, title: title || hostname || '', content: content?.substring(0, 200) }
  const target = url?.startsWith('http') ? url : ''
  return `[<sup data-citation='${encodeHTML(JSON.stringify(card))}'>${id}</sup>](${target})`
}
