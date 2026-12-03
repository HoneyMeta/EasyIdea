/**
 * Image element renderer
 * Renders image with clip-path, filters, flip, shadow, outline, radius
 */
import React, { useMemo } from 'react'

import type { SlideImageElement } from '../types'

interface ImageElementProps {
  element: SlideImageElement
  scale?: number
}

const ImageElement: React.FC<ImageElementProps> = ({ element }) => {
  const { src, outline, filters, clip, flipH, flipV, shadow, radius, colorMask } = element

  const filterStyle = useMemo(() => {
    if (!filters) return undefined
    const parts: string[] = []
    if (filters.blur) parts.push(`blur(${filters.blur})`)
    if (filters.brightness) parts.push(`brightness(${filters.brightness})`)
    if (filters.contrast) parts.push(`contrast(${filters.contrast})`)
    if (filters.grayscale) parts.push(`grayscale(${filters.grayscale})`)
    if (filters.saturate) parts.push(`saturate(${filters.saturate})`)
    if (filters['hue-rotate']) parts.push(`hue-rotate(${filters['hue-rotate']})`)
    if (filters.opacity) parts.push(`opacity(${filters.opacity})`)
    if (filters.sepia) parts.push(`sepia(${filters.sepia})`)
    if (filters.invert) parts.push(`invert(${filters.invert})`)
    return parts.length ? parts.join(' ') : undefined
  }, [filters])

  const clipStyle = useMemo(() => {
    if (!clip) return undefined
    if (clip.shape === 'rect') {
      const [[x1, y1], [x2, y2]] = clip.range
      return `inset(${y1}% ${100 - x2}% ${100 - y2}% ${x1}%)`
    }
    return clip.shape ? `path('${clip.shape}')` : undefined
  }, [clip])

  const transformParts: string[] = []
  if (flipH) transformParts.push('scaleX(-1)')
  if (flipV) transformParts.push('scaleY(-1)')
  const transform = transformParts.length ? transformParts.join(' ') : undefined

  const shadowStyle = useMemo(() => {
    if (!shadow) return undefined
    return `${shadow.h}px ${shadow.v}px ${shadow.blur}px ${shadow.color}`
  }, [shadow])

  const outlineStyle = useMemo(() => {
    if (!outline?.width) return undefined
    return `${outline.width}px ${outline.style || 'solid'} ${outline.color || '#000'}`
  }, [outline])

  const containerStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    border: outlineStyle,
    borderRadius: radius ? `${radius}px` : undefined,
    boxShadow: shadowStyle,
    position: 'relative'
  }

  const imgStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    filter: filterStyle,
    clipPath: clipStyle,
    transform
  }

  return (
    <div style={containerStyle}>
      <img src={src} alt="" style={imgStyle} draggable={false} />
      {colorMask && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: colorMask,
            pointerEvents: 'none'
          }}
        />
      )}
    </div>
  )
}

export default ImageElement
