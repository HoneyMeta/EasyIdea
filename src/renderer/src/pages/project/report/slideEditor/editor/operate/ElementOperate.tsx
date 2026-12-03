/**
 * Element operate wrapper - combines resize, rotate, border
 */
import React from 'react'

import type { OperateResizeHandlers } from '../../editorTypes'
import BorderLine from './BorderLine'
import ResizeHandler from './ResizeHandler'
import RotateHandler from './RotateHandler'

interface ElementOperateProps {
  elementId: string
  isActive: boolean
  isLine?: boolean
  onResize: (e: React.MouseEvent, handler: OperateResizeHandlers) => void
  onRotate: (e: React.MouseEvent) => void
}

const ElementOperate: React.FC<ElementOperateProps> = ({ isActive, isLine, onResize, onRotate }) => {
  if (!isActive) return null

  return (
    <>
      <BorderLine />
      {!isLine && <ResizeHandler onResize={onResize} />}
      {!isLine && <RotateHandler onRotate={onRotate} />}
    </>
  )
}

export default ElementOperate
