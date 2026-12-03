import { loggerService } from '@logger'
import { TopView } from '@renderer/components/TopView'
import { svgToPngBlob, svgToSvgBlob } from '@renderer/utils/image'
import React from 'react'

const log = loggerService.withContext('ImagePreviewService')

/** An SVG element, an `<img>`, an image URL, or image data. */
type PreviewSource = SVGElement | HTMLImageElement | string | Blob

interface PreviewOptions {
  /** How an SVG element is shown: as SVG, or (default) rendered to PNG. */
  format?: 'svg' | 'png'
  /** PNG rendering scale of an SVG element (default 3). */
  scale?: number
  /** Background painted behind an SVG element rendered to PNG. */
  backgroundColor?: string
}

const TOP_VIEW_KEY = 'image-preview'

/** A URL for the image; blob URLs created here are revoked when the preview closes. */
async function urlFor(source: PreviewSource, options: PreviewOptions): Promise<string> {
  if (typeof source === 'string') return source
  if (source instanceof HTMLImageElement) return source.src
  if (source instanceof Blob) return URL.createObjectURL(source)
  if (source instanceof SVGElement) {
    if (options.format === 'svg') return URL.createObjectURL(svgToSvgBlob(source))
    const scale = options.scale || 3
    const png = options.backgroundColor
      ? await svgToPngBlob(source, scale, { backgroundColor: options.backgroundColor })
      : await svgToPngBlob(source, scale)
    return URL.createObjectURL(png)
  }
  throw new Error('Unsupported input type')
}

/** Full-window image preview (the image viewer's preview dialog, without the inline image). */
export const ImagePreviewService = {
  async show(source: PreviewSource, options: PreviewOptions = {}): Promise<void> {
    try {
      const src = await urlFor(source, options)
      // loaded on demand: the viewer imports modules that import this service
      const { default: ImageViewer } = await import('@renderer/components/ImageViewer')
      const close = (visible: boolean) => {
        if (visible) return
        if (src.startsWith('blob:')) URL.revokeObjectURL(src)
        TopView.hide(TOP_VIEW_KEY)
      }
      TopView.show(
        () =>
          React.createElement(ImageViewer, {
            src,
            style: { display: 'none' },
            preview: { visible: true, onVisibleChange: close }
          }),
        TOP_VIEW_KEY
      )
    } catch (error) {
      log.error('Failed to show image preview:', error as Error)
      throw error
    }
  }
}
