import { memo } from 'react'

import DiagramFrame from './DiagramFrame'
import { DiagramHost } from './DiagramHost'
import { mountSvg } from './shadowSvg'
import type { DiagramPreviewProps } from './types'
import type { DrawFunction } from './useDeferredRender'
import { useDeferredRender } from './useDeferredRender'

const drawSvg: DrawFunction = async (source, host) => mountSvg(source, host)

/** Preview of a ```svg block; the drawing brings its own background. */
const SvgPreview = memo(function SvgPreview({ children, enableToolbar = false, ref }: DiagramPreviewProps) {
  const { hostRef, error, busy } = useDeferredRender(children, drawSvg)
  return (
    <DiagramFrame ref={ref} host={hostRef} source="svg" loading={busy} error={error} enableToolbar={enableToolbar}>
      <DiagramHost ref={hostRef} $surface="bare" className="svg-preview special-preview" />
    </DiagramFrame>
  )
})

export default SvgPreview
