/**
 * The `a` element of rendered answers.
 *
 * - `#anchor` links (footnotes, in-page jumps) become a plain `span.link`: the chat has no page to jump in.
 * - A citation tag `[<sup data-citation='{…}'>n</sup>](url)` with valid citation data shows the citation
 *   card on hover; an empty url leaves the link without an href.
 * - Any other link opens in the browser and previews the page on hover.
 *
 * Clicks never reach the message underneath (which would start a text selection action).
 */
import { parseJSON } from '@renderer/utils/json'
import { findCitationInChildren } from '@renderer/utils/markdown'
import { omit } from 'lodash'
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react'
import { Children, isValidElement, useMemo } from 'react'

import CitationTooltip, { type CitationData, CitationSchema } from './CitationTooltip'
import Hyperlink from './Hyperlink'

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown; citationData?: unknown }

const keepInMessage = (event: MouseEvent) => event.stopPropagation()

function citationIn(children: ReactNode): CitationData | null {
  const checked = CitationSchema.safeParse(parseJSON(findCitationInChildren(children)))
  if (!checked.success) return null
  return checked.data
}

const hasSuperscript = (children: ReactNode) =>
  Children.toArray(children).some((child) => isValidElement(child) && child.type === 'sup')

export default function Link(props: Props) {
  const anchor = omit(props, ['node', 'citationData'])
  const citation = useMemo(() => citationIn(anchor.children), [anchor.children])

  if (anchor.href?.startsWith('#')) return <span className="link">{anchor.children}</span>

  if (citation && hasSuperscript(anchor.children)) {
    return (
      <CitationTooltip citation={citation}>
        <a {...anchor} href={anchor.href || undefined} target="_blank" rel="noreferrer" onClick={keepInMessage} />
      </CitationTooltip>
    )
  }

  return (
    <Hyperlink href={anchor.href || ''}>
      <a {...anchor} target="_blank" rel="noreferrer" onClick={keepInMessage} />
    </Hyperlink>
  )
}
