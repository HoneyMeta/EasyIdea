/**
 * Border lines around selected element
 */
import React from 'react'

const borderStyle: React.CSSProperties = {
  position: 'absolute',
  backgroundColor: '#4472c4'
}

const BorderLine: React.FC = () => {
  return (
    <>
      <div style={{ ...borderStyle, top: 0, left: 0, right: 0, height: 1 }} />
      <div style={{ ...borderStyle, bottom: 0, left: 0, right: 0, height: 1 }} />
      <div style={{ ...borderStyle, top: 0, left: 0, bottom: 0, width: 1 }} />
      <div style={{ ...borderStyle, top: 0, right: 0, bottom: 0, width: 1 }} />
    </>
  )
}

export default BorderLine
