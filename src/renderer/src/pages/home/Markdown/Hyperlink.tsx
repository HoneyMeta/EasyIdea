/**
 * Wraps a link of an answer so that hovering it shows a preview card of the page (title,
 * description, image). The card gets the decoded address; links without an address are left as
 * they are.
 */
import { OGCard } from '@renderer/components/OGCard'
import { Popover } from 'antd'
import type { ReactNode } from 'react'
import { memo, useState } from 'react'

const CARD_BODY = { padding: 0, borderRadius: '8px', overflow: 'hidden' }

function decoded(href: string): string {
  try {
    return decodeURIComponent(href)
  } catch {
    return href
  }
}

function Hyperlink({ children, href }: { children: ReactNode; href: string }) {
  const [hovered, setHovered] = useState(false)
  if (!href) return children

  return (
    <Popover
      arrow={false}
      open={hovered}
      onOpenChange={setHovered}
      content={<OGCard link={decoded(href)} show={hovered} />}
      placement="top"
      styles={{ body: CARD_BODY }}>
      {children}
    </Popover>
  )
}

export default memo(Hyperlink)
