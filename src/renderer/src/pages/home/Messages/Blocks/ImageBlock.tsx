/**
 * An image block: a grey placeholder while the image is on its way, then the generated images or the
 * attached file in the image viewer. A lone image is shown at 60% width; in a gallery each image is a
 * 280px square. Failed or empty blocks show nothing.
 */
import ImageViewer from '@renderer/components/ImageViewer'
import FileManager from '@renderer/services/FileManager'
import { type ImageMessageBlock, MessageBlockStatus } from '@renderer/types/newMessage'
import { Skeleton } from 'antd'
import type { CSSProperties } from 'react'
import { memo } from 'react'
import styled from 'styled-components'

const FRAME: CSSProperties = {
  padding: 0,
  borderRadius: 12,
  border: '1px solid rgba(15, 23, 42, 0.12)',
  boxSizing: 'border-box',
  background: 'rgba(255, 255, 255, 0.96)'
}
const LONE: CSSProperties = { width: '60%', maxWidth: '60%', maxHeight: 'min(420px, 45vh)', ...FRAME }
const IN_GALLERY: CSSProperties = { width: 280, height: 280, objectFit: 'cover', ...FRAME }
const PLACEHOLDER = { width: 200, height: 200 }

/** Addresses of the block's images: the generated ones, else the attached file. */
function imageSources(block: ImageMessageBlock): string[] {
  const generated = block.metadata?.generateImageResponse?.images
  if (generated?.length) return generated
  if (!block.file) return []
  return [`file://${FileManager.getSafePath(block.file) || FileManager.getFilePath(block.file)}`]
}

function ImageBlock({ block, isSingle = false }: { block: ImageMessageBlock; isSingle?: boolean }) {
  if (block.status === MessageBlockStatus.PENDING) return <Skeleton.Image active style={PLACEHOLDER} />
  if (block.status !== MessageBlockStatus.STREAMING && block.status !== MessageBlockStatus.SUCCESS) return null
  return (
    <Images>
      {imageSources(block).map((src, index) => (
        <ImageViewer key={`image-${index}`} src={src} style={isSingle ? LONE : IN_GALLERY} />
      ))}
    </Images>
  )
}

const Images = styled.div`
  display: block;
`

export default memo(ImageBlock)
