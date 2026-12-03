/**
 * Link preview card (shown when hovering a link in a message): the page's Open Graph image, or a
 * block with its title when it has none, then its favicon, title and description. The page is only
 * fetched once the card is shown.
 */
import Favicon from '@renderer/components/Icons/FallbackFavicon'
import { useMetaDataParser } from '@renderer/hooks/useMetaDataParser'
import { Skeleton, Typography } from 'antd'
import { useEffect, useMemo } from 'react'
import styled from 'styled-components'

type Props = {
  link: string
  /** Whether the card is on screen; the page is fetched the first time it is. */
  show: boolean
}

/** The meta tags read from the page (one array for all renders, so the fetch is set up once). */
const OPEN_GRAPH = ['og:title', 'og:description', 'og:image', 'og:imageAlt'] as const

/** Height of the image area: 9rem, as Tailwind's h-36 used by the title block. */
const IMAGE_HEIGHT = '9rem'

const { Paragraph } = Typography

/** The description: two lines at most, small and muted. */
const DESCRIPTION = {
  ellipsis: { rows: 2 },
  style: { fontSize: '12px', lineHeight: '1.2', color: 'var(--color-text-secondary)' }
} as const

const CARD_FRAME = `
  display: flex; flex-direction: column; width: 380px; height: 220px;
  background: var(--color-background); border: 1px solid var(--color-border); border-radius: 8px;
`

/** The link's host name, or null for a link that is not a URL. */
function hostnameOf(link: string): string | null {
  try {
    return new URL(link).hostname
  } catch {
    return null
  }
}

/** The block standing in for a missing image (Tailwind classes). */
const TITLE_BLOCK = 'flex h-36 items-center justify-center bg-accent p-4'

export function OGCard({ link, show }: Props) {
  const { metadata, isLoading, parseMetadata } = useMetaDataParser(link, OPEN_GRAPH)
  const hostname = useMemo(() => hostnameOf(link), [link])

  useEffect(() => {
    if (show && isLoading) parseMetadata()
  }, [show, isLoading, parseMetadata])

  if (isLoading) {
    return (
      <LoadingCard>
        <Skeleton.Image active style={{ width: '100%', height: 140 }} />
        <Skeleton active paragraph={{ rows: 1, style: { margin: '8px 0' } }} />
      </LoadingCard>
    )
  }

  const title = metadata['og:title'] || hostname
  const description = metadata['og:description'] || link
  const image = metadata['og:image']

  return (
    <Card>
      <ImageArea>
        {image ? (
          <Cover src={image} alt={metadata['og:imageAlt'] || link} />
        ) : (
          <div className={TITLE_BLOCK}>
            <h2 className="font-bold text-2xl">{title}</h2>
          </div>
        )}
      </ImageArea>
      <Body>
        <Site>
          {hostname ? <Favicon alt={link} hostname={hostname} /> : null}
          <Typography.Title style={{ margin: 0, fontSize: '14px', lineHeight: '1.2', color: 'var(--color-text)' }}>
            {title}
          </Typography.Title>
        </Site>
        <Paragraph title={description} {...DESCRIPTION}>
          {description}
        </Paragraph>
      </Body>
    </Card>
  )
}

const Card = styled.div`
  ${CARD_FRAME}
  overflow: hidden;
`

const LoadingCard = styled.div`
  ${CARD_FRAME}
  gap: 16px; padding: 12px 16px;
`

const ImageArea = styled.div`
  width: 100%; height: ${IMAGE_HEIGHT}; min-height: ${IMAGE_HEIGHT}; overflow: hidden;
`

const Cover = styled.img`
  width: 100%; height: ${IMAGE_HEIGHT}; object-fit: cover;
`

const Body = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 8px;
  padding: 12px 16px;
`

const Site = styled.div`
  display: flex; align-items: center; gap: 8px;
`
