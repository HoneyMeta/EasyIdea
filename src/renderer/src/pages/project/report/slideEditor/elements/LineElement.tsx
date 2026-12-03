/**
 * Line element renderer
 * SVG line/curve with arrow markers and dash styles
 */
import React, { useMemo } from 'react'

import type { SlideLineElement } from '../types'

interface LineElementProps {
  element: SlideLineElement
  scale?: number
}

const LineElement: React.FC<LineElementProps> = ({ element }) => {
  const { id, start, end, style, color, points, shadow, broken, broken2, curve, cubic } = element

  const markerId = (pos: 'start' | 'end') => `marker-${id}-${pos}`

  const width = Math.abs(end[0] - start[0]) || 1
  const height = Math.abs(end[1] - start[1]) || 1

  const shadowStyle = useMemo(() => {
    if (!shadow) return undefined
    return `drop-shadow(${shadow.h}px ${shadow.v}px ${shadow.blur}px ${shadow.color})`
  }, [shadow])

  const strokeDasharray = useMemo(() => {
    if (style === 'dashed') return '8 4'
    if (style === 'dotted') return '2 2'
    return undefined
  }, [style])

  const pathD = useMemo(() => {
    const sx = start[0]
    const sy = start[1]
    const ex = end[0]
    const ey = end[1]

    if (cubic) {
      const [[cx1, cy1], [cx2, cy2]] = cubic
      return `M ${sx} ${sy} C ${cx1} ${cy1} ${cx2} ${cy2} ${ex} ${ey}`
    }
    if (curve) {
      const [cx, cy] = curve
      return `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`
    }
    if (broken2) {
      const [bx, by] = broken2
      const midX = (sx + ex) / 2
      const midY = (sy + ey) / 2
      return `M ${sx} ${sy} L ${bx} ${by} L ${midX} ${midY} L ${broken2[0]} ${broken2[1]} L ${ex} ${ey}`
    }
    if (broken) {
      const [bx, by] = broken
      return `M ${sx} ${sy} L ${bx} ${by} L ${ex} ${ey}`
    }
    return `M ${sx} ${sy} L ${ex} ${ey}`
  }, [start, end, broken, broken2, curve, cubic])

  const renderMarker = (pos: 'start' | 'end', pointType: string) => {
    if (!pointType) return null
    if (pointType === 'arrow') {
      const isStart = pos === 'start'
      return (
        <marker
          id={markerId(pos)}
          markerWidth="10"
          markerHeight="7"
          refX={isStart ? '0' : '10'}
          refY="3.5"
          orient="auto"
          markerUnits="strokeWidth">
          <polygon points={isStart ? '10 0, 0 3.5, 10 7' : '0 0, 10 3.5, 0 7'} fill={color} />
        </marker>
      )
    }
    if (pointType === 'dot') {
      return (
        <marker
          id={markerId(pos)}
          markerWidth="6"
          markerHeight="6"
          refX="3"
          refY="3"
          orient="auto"
          markerUnits="strokeWidth">
          <circle cx="3" cy="3" r="3" fill={color} />
        </marker>
      )
    }
    return null
  }

  const svgStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    overflow: 'visible',
    filter: shadowStyle
  }

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={svgStyle} preserveAspectRatio="none">
      <defs>
        {renderMarker('start', points[0])}
        {renderMarker('end', points[1])}
      </defs>
      <path
        d={pathD}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeDasharray={strokeDasharray}
        markerStart={points[0] ? `url(#${markerId('start')})` : undefined}
        markerEnd={points[1] ? `url(#${markerId('end')})` : undefined}
      />
    </svg>
  )
}

export default LineElement
