/**
 * An image that opens antd's full-screen preview on click, with a right-click menu (copy the image,
 * copy its address, download) and its own preview toolbar (flip, rotate, zoom, reset, copy,
 * download). Images are copied as PNG, the one image type the clipboard accepts everywhere.
 */
import { loggerService } from '@logger'
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsLeftRight,
  Copy,
  Download,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus
} from '@phosphor-icons/react'
import { download } from '@renderer/utils/download'
import { convertImageToPng } from '@renderer/utils/image'
import { parseDataUrl } from '@shared/utils'
import type { ImageProps } from 'antd'
import { Dropdown, Image, Space } from 'antd'
import type { TFunction } from 'i18next'
import { Base64 } from 'js-base64'
import mime from 'mime'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { CopyIcon } from './Icons'

interface ImageViewerProps extends ImageProps {
  src: string
}

const logger = loggerService.withContext('ImageViewer')

/** Antd's preview zoom range: the zoom buttons look disabled at either end. */
const ZOOM = { min: 1, max: 50 }

/** A local file URL without its query and fragment (cache busters), as the file system wants it. */
function localFileUrl(src: string): string {
  try {
    const url = new URL(src)
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return src.split(/[?#]/)[0]
  }
}

/** The image bytes: decoded from a base64 data URL, read from disk for file://, fetched otherwise. */
async function imageBlob(src: string): Promise<Blob> {
  if (src.startsWith('data:')) {
    // parseDataUrl avoids running a regular expression over a huge string
    const parsed = parseDataUrl(src)
    if (!parsed?.mediaType || !parsed.isBase64) throw new Error('Invalid base64 image format')
    return new Blob([Base64.toUint8Array(parsed.data).slice()], { type: parsed.mediaType })
  }
  if (src.startsWith('file://')) {
    const path = localFileUrl(src)
    const type = mime.getType(path) || 'application/octet-stream'
    return new Blob([await window.api.fs.read(path)], { type })
  }
  return (await fetch(src)).blob()
}

/** Tells the user a copy worked (or not). */
const reportCopy = (t: TFunction, worked: boolean) =>
  worked ? window.toast.success(t('message.copy.success')) : window.toast.error(t('message.copy.failed'))

async function copyImage(src: string, t: TFunction) {
  let worked = true
  try {
    const png = await convertImageToPng(await imageBlob(src))
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
  } catch (error) {
    const { message, stack } = error as Error
    logger.error(`Failed to copy image: ${message}`, { stack })
    worked = false
  }
  reportCopy(t, worked)
}

const dimmedWhen = (off: boolean): CSSProperties => ({ opacity: off ? 0.5 : 1, pointerEvents: off ? 'none' : 'auto' })

export default function ImageViewer({ src, style, ...props }: ImageViewerProps) {
  const { t } = useTranslation()
  const address = String(src || '').trim()
  if (!address) return null

  const copyAddress = () => {
    navigator.clipboard.writeText(address)
    reportCopy(t, true)
  }
  const menu = [
    { key: 'copy-image', label: t('common.copy'), icon: <CopyIcon size={14} />, onClick: () => copyImage(address, t) },
    { key: 'copy-url', label: t('preview.copy.src'), icon: <CopyIcon size={14} />, onClick: copyAddress },
    { key: 'download', label: t('common.download'), icon: <Download size={14} />, onClick: () => download(address) }
  ]
  const callerPreview = typeof props.preview === 'object' ? props.preview : undefined

  return (
    <Dropdown menu={{ items: menu }} trigger={['contextMenu']}>
      <Image
        src={address}
        style={style}
        onContextMenu={(event) => event.stopPropagation()}
        {...props}
        preview={{
          mask: callerPreview ? callerPreview.mask : false,
          ...callerPreview,
          toolbarRender: (_, { transform: { scale }, actions }) => (
            <Toolbar size={12} className="toolbar-wrapper">
              <ArrowsLeftRight style={{ transform: 'rotate(90deg)' }} onClick={actions.onFlipY} />
              <ArrowsLeftRight onClick={actions.onFlipX} />
              <ArrowCounterClockwise onClick={actions.onRotateLeft} />
              <ArrowClockwise onClick={actions.onRotateRight} />
              <MagnifyingGlassMinus style={dimmedWhen(scale === ZOOM.min)} onClick={actions.onZoomOut} />
              <MagnifyingGlassPlus style={dimmedWhen(scale === ZOOM.max)} onClick={actions.onZoomIn} />
              <ArrowCounterClockwise onClick={actions.onReset} />
              <Copy onClick={() => copyImage(address, t)} />
              <Download onClick={() => download(address)} />
            </Toolbar>
          )
        }}
      />
    </Dropdown>
  )
}

const Toolbar = styled(Space)`
  padding: 0px 24px; border-radius: 100px;
  color: #fff; font-size: 20px; background-color: rgba(0, 0, 0, 0.1);
`
