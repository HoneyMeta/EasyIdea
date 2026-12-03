/**
 * Element dispatcher - routes to the correct element renderer based on type
 */
import React from 'react'

import type { SlideElement } from '../types'
import { ElementTypes } from '../types'
import AudioElement from './AudioElement'
import ChartElement from './ChartElement'
import ImageElement from './ImageElement'
import LatexElement from './LatexElement'
import LineElement from './LineElement'
import ShapeElement from './ShapeElement'
import TableElement from './TableElement'
import TextElement from './TextElement'
import VideoElement from './VideoElement'

interface SlideElementRendererProps {
  element: SlideElement
  scale?: number
  editing?: boolean
}

const SlideElementRenderer: React.FC<SlideElementRendererProps> = ({ element, scale = 1, editing = false }) => {
  switch (element.type) {
    case ElementTypes.TEXT:
      return <TextElement element={element} scale={scale} editing={editing} />
    case ElementTypes.IMAGE:
      return <ImageElement element={element} scale={scale} />
    case ElementTypes.SHAPE:
      return <ShapeElement element={element} scale={scale} />
    case ElementTypes.LINE:
      return <LineElement element={element} scale={scale} />
    case ElementTypes.CHART:
      return <ChartElement element={element} scale={scale} />
    case ElementTypes.TABLE:
      return <TableElement element={element} scale={scale} editing={editing} />
    case ElementTypes.LATEX:
      return <LatexElement element={element} scale={scale} />
    case ElementTypes.VIDEO:
      return <VideoElement element={element} scale={scale} />
    case ElementTypes.AUDIO:
      return <AudioElement element={element} scale={scale} />
    default:
      return null
  }
}

export default SlideElementRenderer
