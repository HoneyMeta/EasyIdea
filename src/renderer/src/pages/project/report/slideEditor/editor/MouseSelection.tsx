/**
 * Mouse selection rectangle overlay
 */
import React from 'react'

import type { SelectionRect } from '../hooks/useMouseSelection'

interface MouseSelectionProps {
  rect: SelectionRect | null
}

const MouseSelection: React.FC<MouseSelectionProps> = ({ rect }) => {
  if (!rect) return null

  return (
    <div
      style={{
        position: 'absolute',
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        border: '1px solid #4472c4',
        backgroundColor: 'rgba(68, 114, 196, 0.1)',
        pointerEvents: 'none',
        zIndex: 100
      }}
    />
  )
}

export default MouseSelection
