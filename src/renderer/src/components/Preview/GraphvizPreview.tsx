import { AsyncInitializer } from '@renderer/utils/asyncInitializer'
import { memo } from 'react'

import DiagramFrame from './DiagramFrame'
import { DiagramHost } from './DiagramHost'
import { mountSvg } from './shadowSvg'
import type { DiagramPreviewProps } from './types'
import type { DrawFunction } from './useDeferredRender'
import { useDeferredRender } from './useDeferredRender'

/** viz.js (Graphviz compiled to WebAssembly) is loaded on the first diagram and shared. */
const graphviz = new AsyncInitializer(async () => (await import('@viz-js/viz')).instance())

const drawDot: DrawFunction = async (source, host) => {
  const viz = await graphviz.get()
  mountSvg(viz.renderString(source, { format: 'svg' }), host)
}

/** Preview of a ```dot / ```graphviz block. */
const GraphvizPreview = memo(function GraphvizPreview({ children, enableToolbar = false, ref }: DiagramPreviewProps) {
  const { hostRef, error, busy } = useDeferredRender(children, drawDot)
  return (
    <DiagramFrame ref={ref} host={hostRef} source="graphviz" loading={busy} error={error} enableToolbar={enableToolbar}>
      <DiagramHost ref={hostRef} $surface="card" className="graphviz special-preview" />
    </DiagramFrame>
  )
})

export default GraphvizPreview
