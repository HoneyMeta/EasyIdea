/**
 * Rotate handler (circle above element)
 */
import React from 'react'

interface RotateHandlerProps {
  onRotate: (e: React.MouseEvent) => void
}

const RotateHandler: React.FC<RotateHandlerProps> = ({ onRotate }) => {
  return (
    <div
      style={{
        position: 'absolute',
        top: -28,
        left: '50%',
        marginLeft: -6,
        width: 12,
        height: 12,
        borderRadius: '50%',
        backgroundColor: '#fff',
        border: '1px solid #4472c4',
        cursor: 'grab',
        zIndex: 10
      }}
      onMouseDown={onRotate}
    />
  )
}

export default RotateHandler
