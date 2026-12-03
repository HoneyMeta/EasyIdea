/**
 * The "n citations" button under an answer, showing the first three sources' icons. Clicking it opens
 * a list of every source: web pages with their favicon, title, number and the start of the page text
 * (fetched once per address and kept for the session), and remembered facts with their text. Links
 * open in the browser, or as a local file when they are a path; each entry can be copied.
 */
import { Check, Copy, FileMagnifyingGlass } from '@phosphor-icons/react'
import ContextMenu from '@renderer/components/ContextMenu'
import Favicon from '@renderer/components/Icons/FallbackFavicon'
import Scrollbar from '@renderer/components/Scrollbar'
import { useTemporaryValue } from '@renderer/hooks/useTemporaryValue'
import type { Citation } from '@renderer/types'
import { fetchWebContent } from '@renderer/utils/fetch'
import { cleanMarkdownContent } from '@renderer/utils/formats'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { Button, message as antdMessage, Popover, Skeleton } from 'antd'
import type { MouseEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

/** Page texts are fetched once per address and kept for the whole session. */
const pageTexts = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false, retry: false } }
})

const EXCERPT_LENGTH = 100
const excerpt = (text: string) =>
  !text ? '' : text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}...` : text

const hostOf = (url: string) => new URL(url).hostname

/** Web addresses open in the browser, anything else as a local file. */
function openSource(url: string, event: MouseEvent) {
  event.preventDefault()
  const isWeb = url.startsWith('http')
  if (isWeb) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  void window.api.file.openPath(url)
}

function CopyEntry({ text }: { text: string }) {
  const { t } = useTranslation()
  const [copied, flashCopied] = useTemporaryValue(false, 2000)
  const copy = async () => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      flashCopied(true)
      window.toast.success(t('common.copied'))
    } catch {
      antdMessage.error(t('message.copy.failed'))
    }
  }
  return <CopySpot onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />}</CopySpot>
}

/** One entry of the list: header line (icon, link, number, copy) and the text below. */
function SourceCard(props: {
  citation: Citation
  icon: ReactNode
  title: ReactNode
  copyText?: string
  body: ReactNode
}) {
  const { citation } = props
  return (
    <ContextMenu>
      <SourceEntry>
        <SourceHeader>
          {props.icon}
          <SourceLink className="text-nowrap" href={citation.url} onClick={(event) => openSource(citation.url, event)}>
            {props.title}
          </SourceLink>
          <SourceNumber>{citation.number}</SourceNumber>
          {props.copyText && <CopyEntry text={props.copyText} />}
        </SourceHeader>
        {props.body}
      </SourceEntry>
    </ContextMenu>
  )
}

/** The start of the page's text as markdown, for the entry. */
async function pageStart(url?: string): Promise<string> {
  if (!url) return ''
  const page = await fetchWebContent(url, 'markdown')
  return cleanMarkdownContent(page.content)
}

const LOADING_LINE = { active: true, paragraph: { rows: 1 }, title: false }

function WebSource({ citation }: { citation: Citation }) {
  const { url } = citation
  const page = useQuery({
    queryKey: ['webContent', url],
    queryFn: () => pageStart(url),
    enabled: !!url,
    select: excerpt
  })
  const favicon =
    citation.showFavicon && citation.url ? (
      <Favicon hostname={hostOf(citation.url)} alt={citation.title || citation.hostname || ''} />
    ) : null
  return (
    <SourceCard
      citation={citation}
      icon={favicon}
      title={citation.title || <span className="hostname">{citation.hostname}</span>}
      copyText={page.data}
      body={
        page.isLoading ? (
          <Skeleton {...LOADING_LINE} />
        ) : (
          <SourceText className="selectable-text">{page.data}</SourceText>
        )
      }
    />
  )
}

function MemorySource({ citation }: { citation: Citation }) {
  return (
    <SourceCard
      citation={citation}
      icon={citation.showFavicon ? <FileMagnifyingGlass width={16} /> : null}
      title={citation.title?.split('/').pop()}
      copyText={citation.content}
      body={<SourceText className="selectable-text">{citation.content ?? ''}</SourceText>}
    />
  )
}

const LIST_TITLE_STYLE = {
  padding: '8px 12px 8px',
  marginBottom: -8,
  fontWeight: 'bold',
  borderBottom: '0.5px solid var(--color-border)'
} as const

/** A list entry: web pages in a narrower column than remembered facts; other kinds show nothing. */
function SourceEntryFor({ citation }: { citation: Citation }) {
  if (citation.type === 'websearch') {
    return (
      <EntryWidth>
        <WebSource citation={citation} />
      </EntryWidth>
    )
  }
  if (citation.type !== 'memory') return null
  return (
    <WideEntryWidth>
      <MemorySource citation={citation} />
    </WideEntryWidth>
  )
}

export default function CitationsList(props: { citations: Citation[] }) {
  const { citations } = props
  const { t } = useTranslation()
  if (citations.length === 0) return null

  const entries = citations.map((citation) => (
    <ListEntry key={citation.url || citation.number || citation.title}>
      <SourceEntryFor citation={citation} />
    </ListEntry>
  ))
  const list = <SourceList>{entries}</SourceList>

  const leading = citations.slice(0, 3)
  return (
    <QueryClientProvider client={pageTexts}>
      <Popover
        arrow={false}
        content={list}
        title={<div style={LIST_TITLE_STYLE}>{t('message.citations')}</div>}
        placement="right"
        trigger="click"
        styles={{ body: { padding: '0 0 8px 0' } }}>
        <ListButton type="text">
          <SourceIcons>
            {leading.map((citation, index) => (
              <SourceIcon key={index} style={{ zIndex: leading.length - index }}>
                {citation.type === 'websearch' && citation.url ? (
                  <Favicon hostname={hostOf(citation.url)} alt={citation.title || ''} />
                ) : (
                  <FileMagnifyingGlass width={16} />
                )}
              </SourceIcon>
            ))}
          </SourceIcons>
          {t('message.citation', { count: citations.length })}
        </ListButton>
      </Popover>
    </QueryClientProvider>
  )
}

const ListButton = styled(Button)`
  display: flex; align-items: center; align-self: flex-start; padding: 3px 8px; margin-bottom: 8px;
  font-size: 12px; background-color: var(--color-background-soft); border-radius: var(--list-item-border-radius);
`

const SourceIcons = styled.div`
  display: flex; align-items: center;
`

const SourceIcon = styled.div`
  display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; margin-left: -8px;
  border-radius: 50%; overflow: hidden; border: 1px solid var(--color-border);
  background: var(--color-background-soft); color: var(--color-text-2);
  &:first-child { margin-left: 0; }
`

const SourceNumber = styled.div`
  display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 14px; height: 14px;
  border-radius: 50%; background-color: var(--color-reference); color: var(--color-reference-text);
  font-size: 10px; line-height: 1.6; opacity: 1; transition: opacity 0.3s ease;
`

const SourceLink = styled.a`
  flex: 1; font-size: 14px; line-height: 1.6; color: var(--color-text-1); text-decoration: none;
  .hostname { color: var(--color-link); }
`

const CopySpot = styled.div`
  position: absolute; right: 0; top: 50%; transform: translateY(-50%);
  display: flex; align-items: center; justify-content: center; padding: 4px; border-radius: 4px;
  color: var(--color-text-2); cursor: pointer; opacity: 0; transition: opacity 0.3s ease;
  &:hover { opacity: 1; background-color: var(--color-background-soft); }
`

const SourceEntry = styled.div`
  position: relative; display: flex; flex-direction: column; width: 100%; padding: 12px 0; transition: all 0.3s ease;
  &:hover {
    ${CopySpot} { opacity: 1; }
    ${SourceNumber} { opacity: 0; }
  }
`

const SourceHeader = styled.div`
  position: relative; display: flex; flex-direction: row; align-items: center; gap: 8px; width: 100%; margin-bottom: 6px;
`

const SourceText = styled.div`
  font-size: 13px; line-height: 1.6; color: var(--color-text-2); word-break: break-all; cursor: text;
  user-select: text;
  &.selectable-text { -webkit-user-select: text; -moz-user-select: text; -ms-user-select: text; user-select: text; }
`

const SourceList = styled(Scrollbar)`
  max-height: 70vh;
`

const EntryWidth = styled.div`
  max-width: min(400px, 60vw); padding: 0 12px;
`

const WideEntryWidth = styled(EntryWidth)`
  max-width: 600px;
`

const ListEntry = styled.div`
  border-bottom: 0.5px solid var(--color-border); &:last-child { border-bottom: none; }
`
