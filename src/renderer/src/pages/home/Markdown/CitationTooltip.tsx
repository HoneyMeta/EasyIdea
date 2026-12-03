/**
 * The hover card of a numbered citation in an answer: the source's favicon and title (its host name
 * when untitled), up to three lines of the cited text, and the host name as a link. The header and
 * the footer open the source in the browser.
 */
import Favicon from '@renderer/components/Icons/FallbackFavicon'
import { Tooltip } from 'antd'
import type { ReactNode } from 'react'
import { memo } from 'react'
import styled from 'styled-components'
import * as z from 'zod'

/** What a citation tag carries in its `data-citation` JSON. */
export const CitationSchema = z.object({ url: z.url(), title: z.string().optional(), content: z.string().optional() })

export type CitationData = z.infer<typeof CitationSchema>

const CARD_BODY = { border: '1px solid var(--color-border)', padding: '12px', borderRadius: '8px' }
const CARD_COLOUR = 'var(--color-background)'
const SELECTABLE = { userSelect: 'text' } as const

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function CitationCard({ citation }: { citation: CitationData }) {
  const host = hostOf(citation.url)
  const title = citation.title?.trim() || host
  const openSource = () => window.open(citation.url, '_blank', 'noopener,noreferrer')
  const hasExcerpt = Boolean(citation.content?.trim())

  return (
    <div style={SELECTABLE}>
      <CardHeader role="button" aria-label={`Open ${title} in new tab`} onClick={openSource}>
        <Favicon hostname={host} alt={title} />
        <CardTitle role="heading" aria-level={3} title={title}>
          {title}
        </CardTitle>
      </CardHeader>
      {hasExcerpt && (
        <CardExcerpt role="article" aria-label="Citation content">
          {citation.content}
        </CardExcerpt>
      )}
      <CardHost role="button" aria-label={`Visit ${host}`} onClick={openSource}>
        {host}
      </CardHost>
    </div>
  )
}

function CitationTooltip({ children, citation }: { children: ReactNode; citation: CitationData }) {
  return (
    <Tooltip
      arrow={false}
      overlay={<CitationCard citation={citation} />}
      placement="top"
      color={CARD_COLOUR}
      styles={{ body: CARD_BODY }}>
      {children}
    </Tooltip>
  )
}

const CardHeader = styled.div`
  display: flex; align-items: center; gap: 8px; margin-bottom: 8px; cursor: pointer;
  &:hover { opacity: 0.8; }
`

const CardTitle = styled.div`
  font-size: 14px; line-height: 1.4; color: var(--color-text-1);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
`

const CardExcerpt = styled.div`
  margin-bottom: 8px; font-size: 13px; line-height: 1.5; color: var(--color-text-2);
  overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
`

const CardHost = styled.div`
  font-size: 12px; color: var(--color-link); cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  &:hover { text-decoration: underline; }
`

const MemoCitationTooltip = memo(CitationTooltip)
export default MemoCitationTooltip
