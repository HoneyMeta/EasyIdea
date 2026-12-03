/**
 * Shape element renderer
 * SVG path + gradient/pattern fill + text overlay
 */
import React, { useMemo } from 'react'

import type { SlideShapeElement } from '../types'

interface ShapeElementProps {
  element: SlideShapeElement
  scale?: number
}

const ShapeElement: React.FC<ShapeElementProps> = ({ element }) => {
  const { id, viewBox, path, fill, gradient, pattern, outline, opacity, flipH, flipV, shadow, text } = element

  const [vw, vh] = viewBox
  const gradientId = `grad-${id}`
  const patternId = `pat-${id}`

  const transformParts: string[] = []
  if (flipH) transformParts.push('scaleX(-1)')
  if (flipV) transformParts.push('scaleY(-1)')
  const svgTransform = transformParts.length ? transformParts.join(' ') : undefined

  const shadowStyle = useMemo(() => {
    if (!shadow) return undefined
    return `${shadow.h}px ${shadow.v}px ${shadow.blur}px ${shadow.color}`
  }, [shadow])

  const fillValue = useMemo(() => {
    if (gradient) return `url(#${gradientId})`
    if (pattern) return `url(#${patternId})`
    return fill || 'transparent'
  }, [fill, gradient, pattern, gradientId, patternId])

  const containerStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    opacity: opacity ?? 1,
    filter: shadowStyle ? `drop-shadow(${shadowStyle})` : undefined,
    position: 'relative'
  }
  const renderGradientDef = () => {
    if (!gradient) return null
    if (gradient.type === 'linear') {
      const rotate = gradient.rotate || 0
      const rad = (rotate * Math.PI) / 180
      const x1 = 50 - 50 * Math.cos(rad)
      const y1 = 50 - 50 * Math.sin(rad)
      const x2 = 50 + 50 * Math.cos(rad)
      const y2 = 50 + 50 * Math.sin(rad)
      return (
        <linearGradient id={gradientId} x1={`${x1}%`} y1={`${y1}%`} x2={`${x2}%`} y2={`${y2}%`}>
          {gradient.colors.map((c, i) => (
            <stop key={i} offset={`${c.pos}%`} stopColor={c.color} />
          ))}
        </linearGradient>
      )
    }
    return (
      <radialGradient id={gradientId}>
        {gradient.colors.map((c, i) => (
          <stop key={i} offset={`${c.pos}%`} stopColor={c.color} />
        ))}
      </radialGradient>
    )
  }

  const renderPatternDef = () => {
    if (!pattern) return null
    return (
      <pattern id={patternId} patternUnits="userSpaceOnUse" width="20" height="20">
        <image href={pattern} width="20" height="20" />
      </pattern>
    )
  }

  const textOverlayStyle: React.CSSProperties = useMemo(() => {
    if (!text) return {}
    return {
      position: 'absolute',
      inset: 0,
      boxSizing: 'border-box',
      display: 'flex',
      alignItems: text.align === 'top' ? 'flex-start' : text.align === 'bottom' ? 'flex-end' : 'center',
      justifyContent: 'center',
      padding: '8px 8px 10px',
      fontFamily: text.defaultFontName || undefined,
      color: text.defaultColor || '#333',
      lineHeight: text.lineHeight ? `${text.lineHeight}em` : '1.5em',
      letterSpacing: text.wordSpace ? `${text.wordSpace}px` : undefined,
      overflow: 'visible',
      wordBreak: 'break-word',
      textAlign: 'center'
    }
  }, [text])

  const textCss = useMemo(() => {
    const blockMarginBottom = text?.paragraphSpace ?? 0
    return `
      .shape-text-content,
      .shape-text-content * { box-sizing: border-box; }
      .shape-text-content { width: 100%; }
      .shape-text-content > :first-child { margin-top: 0 !important; }
      .shape-text-content > :last-child { margin-bottom: 0 !important; }
      .shape-text-content p,
      .shape-text-content h1,
      .shape-text-content h2,
      .shape-text-content h3,
      .shape-text-content h4,
      .shape-text-content h5,
      .shape-text-content h6,
      .shape-text-content ul,
      .shape-text-content ol,
      .shape-text-content blockquote,
      .shape-text-content pre {
        margin-top: 0;
        margin-bottom: ${blockMarginBottom}px;
      }
      .shape-text-content ul,
      .shape-text-content ol { padding-left: 1.25em; }
    `
  }, [text?.paragraphSpace])

  return (
    <div style={containerStyle}>
      <svg
        viewBox={`0 0 ${vw} ${vh}`}
        style={{
          width: '100%',
          height: '100%',
          transform: svgTransform,
          overflow: 'visible'
        }}
        preserveAspectRatio="none">
        <defs>
          {renderGradientDef()}
          {renderPatternDef()}
        </defs>
        <path
          d={path}
          fill={fillValue}
          stroke={outline?.color || 'none'}
          strokeWidth={outline?.width || 0}
          strokeDasharray={outline?.style === 'dashed' ? '6 4' : outline?.style === 'dotted' ? '2 2' : undefined}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {text?.content && (
        <div style={textOverlayStyle}>
          {textCss && <style>{textCss}</style>}
          <div className="shape-text-content" dangerouslySetInnerHTML={{ __html: text.content }} />
        </div>
      )}
    </div>
  )
}

export default ShapeElement
