/**
 * A video found for an answer (knowledge-base video search in older versions): the local file in a
 * player that starts at the found position. A block that names neither a file nor an address shows
 * nothing; one of a kind the app cannot play says so.
 */
import { loggerService } from '@logger'
import type { VideoMessageBlock } from '@renderer/types/newMessage'
import { memo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import ReactPlayer from 'react-player'
import styled from 'styled-components'

const log = loggerService.withContext('MessageVideo')

const FILL = { height: '100%', width: '100%' }

function LocalVideo({ block }: { block: VideoMessageBlock }) {
  const { t } = useTranslation()
  const player = useRef<HTMLVideoElement | null>(null)
  if (!block.filePath) {
    log.warn('Local video was requested but block.filePath is missing.')
    return <div>{t('message.video.error.local_file_missing')}</div>
  }
  const startAtFoundPosition = () => {
    if (player.current) player.current.currentTime = Math.floor(block.metadata?.startTime ?? 0)
  }
  return (
    <ReactPlayer
      ref={player}
      style={FILL}
      src={`file://${block.metadata?.video?.path}`}
      controls
      onReady={startAtFoundPosition}
    />
  )
}

function VideoBlock({ block }: { block: VideoMessageBlock }) {
  const { t } = useTranslation()
  if (!block.url && !block.filePath) return null

  const kind = block.metadata?.type
  let player = <LocalVideo block={block} />
  if (kind !== 'video' && block.filePath) {
    log.warn(`Unknown video type: ${kind}, but with filePath will try to render as local video.`)
  } else if (kind !== 'video') {
    log.warn(`Unsupported video type: ${kind} or missing necessary data.`)
    player = <div>{t('message.video.error.unsupported_type')}</div>
  }
  return <Screen>{player}</Screen>
}

const Screen = styled.div`
  width: 100%; max-width: 560px; height: auto; aspect-ratio: 16 / 9; background-color: #000;
`

export default memo(VideoBlock)
