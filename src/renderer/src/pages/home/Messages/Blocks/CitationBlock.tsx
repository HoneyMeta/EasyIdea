/**
 * The sources of an answer: "searching…" while the search runs, then the citation list. Gemini
 * grounding also brings Google's search-suggestion chips as HTML; their styles are rewritten to follow
 * the app's theme instead of the system's and to drop Google's backgrounds and borders.
 */
import type { GroundingMetadata } from '@google/genai'
import Spinner from '@renderer/components/Spinner'
import type { RootState } from '@renderer/store'
import { selectFormattedCitationsByBlockId } from '@renderer/store/messageBlock'
import { WebSearchSource } from '@renderer/types'
import { type CitationMessageBlock, MessageBlockStatus } from '@renderer/types/newMessage'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import styled from 'styled-components'

import CitationsList from './CitationsList'

/** Rewrites applied in order to the HTML of Gemini's search entry point. */
const THEMED_ENTRY_POINT: Array<[RegExp, string | ((match: string) => string)]> = [
  [/@media \(prefers-color-scheme: light\)/g, 'body[theme-mode="light"]'],
  [/@media \(prefers-color-scheme: dark\)/g, 'body[theme-mode="dark"]'],
  [
    /background-color\s*:\s*#[0-9a-fA-F]{3,6}\b|\bbackground-color\s*:\s*[a-zA-Z-]+\b/g,
    'background-color: var(--color-background-soft)'
  ],
  [/\.gradient\s*{[^}]*background\s*:\s*[^};]+[;}]/g, (rule) => rule.replace(/background\s*:\s*[^};]+;?\s*/g, '')],
  [/\.chip {\n/g, '.chip {\n background-color: var(--color-background)!important;\n'],
  [/border-color\s*:\s*[^};]+;?\s*/g, ''],
  [/border\s*:\s*[^};]+;?\s*/g, '']
]

const themedEntryPoint = (html?: string): string =>
  (THEMED_ENTRY_POINT as Array<[RegExp, any]>).reduce((text, [pattern, to]) => text.replace(pattern, to), html || '')

function CitationBlock(props: { block: CitationMessageBlock }) {
  const { block } = props
  const { t } = useTranslation()
  const citations = useSelector((state: RootState) => selectFormattedCitationsByBlockId(state, block.id))
  const fromGemini = block.response?.source === WebSearchSource.GEMINI

  if (block.status === MessageBlockStatus.PROCESSING) return <Spinner text={t('message.searching')} />
  const anything = citations.length > 0 || fromGemini || (block.memories?.length ?? 0) > 0
  if (!anything || block.status !== MessageBlockStatus.SUCCESS) return null

  if (!fromGemini) return citations.length > 0 ? <CitationsList citations={citations} /> : null
  const entryPoint = (block.response?.results as GroundingMetadata)?.searchEntryPoint?.renderedContent
  return (
    <>
      <CitationsList citations={citations} />
      <SearchSuggestions dangerouslySetInnerHTML={{ __html: themedEntryPoint(entryPoint) }} />
    </>
  )
}

const SearchSuggestions = styled.div`
  margin: 10px 2px;
  @media (max-width: 768px) { display: none; }
  .carousel { white-space: normal; .chip { margin: 0; margin-left: 5px; } }
`

export default memo(CitationBlock)
