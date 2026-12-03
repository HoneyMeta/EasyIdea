/**
 * Audio element renderer
 */
import React from 'react'

import type { SlideAudioElement } from '../types'

interface AudioElementProps {
  element: SlideAudioElement
  scale?: number
}

const AudioElement: React.FC<AudioElementProps> = ({ element }) => {
  const { src, loop, autoplay, color } = element

  const iconColor = color || '#666'

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8
      }}>
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth="2">
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" fill={iconColor} />
        <circle cx="18" cy="16" r="3" fill={iconColor} />
      </svg>
      <audio src={src} loop={loop} autoPlay={autoplay} controls style={{ width: '80%', maxWidth: 200 }} />
    </div>
  )
}

export default AudioElement
