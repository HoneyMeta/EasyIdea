/**
 * Resize handler dots around selected elements
 */
import React from 'react'

import { OperateResizeHandlers } from '../../editorTypes'

interface ResizeHandlerProps {
  onResize: (e: React.MouseEvent, handler: OperateResizeHandlers) => void
}

const HANDLERS: { key: OperateResizeHandlers; style: React.CSSProperties }[] = [
  { key: OperateResizeHandlers.LEFT_TOP, style: { top: -4, left: -4, cursor: 'nwse-resize' } },
  { key: OperateResizeHandlers.TOP, style: { top: -4, left: '50%', marginLeft: -4, cursor: 'ns-resize' } },
  { key: OperateResizeHandlers.RIGHT_TOP, style: { top: -4, right: -4, cursor: 'nesw-resize' } },
  { key: OperateResizeHandlers.LEFT, style: { top: '50%', left: -4, marginTop: -4, cursor: 'ew-resize' } },
  { key: OperateResizeHandlers.RIGHT, style: { top: '50%', right: -4, marginTop: -4, cursor: 'ew-resize' } },
  { key: OperateResizeHandlers.LEFT_BOTTOM, style: { bottom: -4, left: -4, cursor: 'nesw-resize' } },
  { key: OperateResizeHandlers.BOTTOM, style: { bottom: -4, left: '50%', marginLeft: -4, cursor: 'ns-resize' } },
  { key: OperateResizeHandlers.RIGHT_BOTTOM, style: { bottom: -4, right: -4, cursor: 'nwse-resize' } }
]

const dotStyle: React.CSSProperties = {
  position: 'absolute',
  width: 8,
  height: 8,
  backgroundColor: '#fff',
  border: '1px solid #4472c4',
  borderRadius: 1,
  zIndex: 10
}

const ResizeHandler: React.FC<ResizeHandlerProps> = ({ onResize }) => {
  return (
    <>
      {HANDLERS.map((h) => (
        <div key={h.key} style={{ ...dotStyle, ...h.style }} onMouseDown={(e) => onResize(e, h.key)} />
      ))}
    </>
  )
}

export default ResizeHandler
