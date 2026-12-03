/**
 * Single slide renderer
 * Renders background + all elements with absolute positioning
 */
import React, { useMemo } from 'react'

import SlideElementRenderer from './elements/SlideElementRenderer'
import type { Slide, SlideBackground, SlideElement } from './types'

interface SlideRendererProps {
  slide: Slide
  viewportSize?: number
  viewportRatio?: number
  scale?: number
}

function backgroundStyle(bg?: SlideBackground): React.CSSProperties {
  if (!bg) return { backgroundColor: '#fff' }

  if (bg.type === 'solid') {
    return { backgroundColor: bg.color || '#fff' }
  }

  if (bg.type === 'image' && bg.image) {
    const size = bg.image.size || 'cover'
    return {
      backgroundImage: `url(${bg.image.src})`,
      backgroundSize: size === 'repeat' ? undefined : size,
      backgroundRepeat: size === 'repeat' ? 'repeat' : 'no-repeat',
      backgroundPosition: 'center'
    }
  }

  if (bg.type === 'gradient' && bg.gradient) {
    const { type, colors, rotate } = bg.gradient
    const colorStops = colors.map((c) => `${c.color} ${c.pos}%`).join(', ')
    if (type === 'linear') {
      return { background: `linear-gradient(${rotate}deg, ${colorStops})` }
    }
    return { background: `radial-gradient(circle, ${colorStops})` }
  }

  return { backgroundColor: '#fff' }
}

function elementPositionStyle(el: SlideElement): React.CSSProperties {
  const base: React.CSSProperties = {
    position: 'absolute',
    left: el.left,
    top: el.top,
    width: el.width,
    height: el.type === 'line' ? undefined : el.height,
    transform: 'rotate' in el && el.rotate ? `rotate(${el.rotate}deg)` : undefined
  }

  // Line elements use start/end instead of width/height
  if (el.type === 'line') {
    const w = Math.abs(el.end[0] - el.start[0]) || 1
    const h = Math.abs(el.end[1] - el.start[1]) || 1
    base.width = w
    base.height = h
  }

  return base
}

const SlideRenderer: React.FC<SlideRendererProps> = ({
  slide,
  viewportSize = 1000,
  viewportRatio = 0.5625,
  scale = 1
}) => {
  const slideWidth = viewportSize
  const slideHeight = viewportSize * viewportRatio

  const bgStyle = useMemo(() => backgroundStyle(slide.background), [slide.background])

  const containerStyle: React.CSSProperties = {
    position: 'relative',
    width: slideWidth,
    height: slideHeight,
    transform: scale !== 1 ? `scale(${scale})` : undefined,
    transformOrigin: 'top left',
    overflow: 'hidden',
    ...bgStyle
  }

  return (
    <div style={containerStyle}>
      {slide.elements.map((el) => (
        <div key={el.id} style={elementPositionStyle(el)}>
          <SlideElementRenderer element={el} scale={scale} />
        </div>
      ))}
    </div>
  )
}

export default SlideRenderer
