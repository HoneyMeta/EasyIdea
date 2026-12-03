/**
 * Video element renderer
 */
import React from 'react'

import type { SlideVideoElement } from '../types'

interface VideoElementProps {
  element: SlideVideoElement
  scale?: number
}

const VideoElement: React.FC<VideoElementProps> = ({ element }) => {
  const { src, autoplay, poster } = element

  return (
    <div style={{ width: '100%', height: '100%', backgroundColor: '#000' }}>
      <video
        src={src}
        poster={poster}
        autoPlay={autoplay}
        controls
        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
      />
    </div>
  )
}

export default VideoElement
