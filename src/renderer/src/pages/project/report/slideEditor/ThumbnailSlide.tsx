/**
 * Thumbnail slide renderer
 * Scaled-down version of SlideRenderer for the left panel
 */
import React, { useMemo } from 'react'

import SlideRenderer from './SlideRenderer'
import type { Slide } from './types'

interface ThumbnailSlideProps {
  slide: Slide
  viewportSize?: number
  viewportRatio?: number
  thumbnailWidth?: number
  selected?: boolean
  index?: number
  onClick?: () => void
  onContextMenu?: (e: React.MouseEvent) => void
}

const ThumbnailSlide: React.FC<ThumbnailSlideProps> = ({
  slide,
  viewportSize = 1000,
  viewportRatio = 0.5625,
  thumbnailWidth = 200,
  selected = false,
  index,
  onClick,
  onContextMenu
}) => {
  const scale = useMemo(() => thumbnailWidth / viewportSize, [thumbnailWidth, viewportSize])
  const thumbnailHeight = thumbnailWidth * viewportRatio

  const wrapperStyle: React.CSSProperties = {
    width: thumbnailWidth,
    height: thumbnailHeight,
    overflow: 'hidden',
    cursor: 'pointer',
    border: selected ? '2px solid #4472c4' : '2px solid transparent',
    borderRadius: 4,
    position: 'relative',
    flexShrink: 0,
    boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
    transition: 'border-color 0.15s'
  }

  return (
    <div style={wrapperStyle} onClick={onClick} onContextMenu={onContextMenu} title={`Slide ${(index ?? 0) + 1}`}>
      <SlideRenderer slide={slide} viewportSize={viewportSize} viewportRatio={viewportRatio} scale={scale} />
      {index !== undefined && (
        <div
          style={{
            position: 'absolute',
            bottom: 2,
            right: 4,
            fontSize: 10,
            color: '#999',
            pointerEvents: 'none'
          }}>
          {index + 1}
        </div>
      )}
    </div>
  )
}

export default ThumbnailSlide
