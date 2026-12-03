import { nanoid } from '@reduxjs/toolkit'
import { useMermaid } from '@renderer/hooks/useMermaid'
import { memo, useCallback, useEffect, useState } from 'react'

import { applyAccessibleMermaidStyles } from './accessibleMermaidStyles'
import DiagramFrame from './DiagramFrame'
import { DiagramHost } from './DiagramHost'
import { mountSvg } from './shadowSvg'
import type { DiagramPreviewProps } from './types'
import { useDeferredRender } from './useDeferredRender'

/** Mermaid writes this into diagrams drawn while hidden; it breaks the layout. */
const BROKEN_TRANSLATE = /translate\(undefined,\s*NaN\)/g

const isShown = (element: HTMLElement) =>
  element.offsetParent !== null && element.offsetWidth > 0 && element.offsetHeight > 0

/**
 * Preview of a ```mermaid block, drawn by mermaid in an off-screen element as wide as the preview and then
 * moved into a shadow root.
 */
const MermaidPreview = memo(function MermaidPreview({ children, enableToolbar = false, ref }: DiagramPreviewProps) {
  const { mermaid, isLoading: mermaidLoading, error: mermaidError, forceRenderKey } = useMermaid()
  const [diagramId] = useState(() => `mermaid-${nanoid(6)}`)
  const [shown, setShown] = useState(true)

  const draw = useCallback(
    async (source: string, host: HTMLDivElement) => {
      await mermaid.parse(source)
      const { width } = host.getBoundingClientRect()
      if (!width) return

      const stage = document.createElement('div')
      Object.assign(stage.style, { position: 'absolute', left: '-9999px', top: '-9999px', width: `${width}px` })
      document.body.appendChild(stage)
      try {
        const { svg } = await mermaid.render(diagramId, source, stage)
        mountSvg(applyAccessibleMermaidStyles(svg.replace(BROKEN_TRANSLATE, 'translate(0, 0)')), host)
      } finally {
        stage.remove()
      }
    },
    // forceRenderKey: mermaid was set up again (new theme), so the diagram is drawn again
    [mermaid, diagramId, forceRenderKey]
  )

  const ready = useCallback(() => !mermaidLoading && shown, [mermaidLoading, shown])
  const { hostRef, error, busy } = useDeferredRender(children, draw, ready)

  /**
   * A diagram inside a folded message group (display: none) cannot be drawn. Until the preview is first
   * shown, watch the class and style of its ancestors up to the one whose class contains "fold"; once it is
   * shown, stop watching for good: drawing changes the layout around it, and re-measuring then could flip
   * the state back and forth.
   */
  useEffect(() => {
    const { current: host } = hostRef
    if (!host) return
    if (isShown(host)) {
      setShown(true)
      return
    }
    setShown(false)
    const watcher = new MutationObserver(() => {
      if (!isShown(host)) return setShown(false)
      setShown(true)
      watcher.disconnect()
    })
    for (let ancestor = host.parentElement; ancestor; ancestor = ancestor.parentElement) {
      watcher.observe(ancestor, { attributes: true, attributeFilter: ['class', 'style'] })
      if (typeof ancestor.className === 'string' && ancestor.className.includes('fold')) break
    }
    return () => watcher.disconnect()
  }, [hostRef])

  return (
    <DiagramFrame
      ref={ref}
      host={hostRef}
      source="mermaid"
      loading={mermaidLoading || busy}
      error={mermaidError || error}
      enableToolbar={enableToolbar}
      clickToOpen>
      <DiagramHost ref={hostRef} $surface="bare" className="mermaid special-preview" />
    </DiagramFrame>
  )
})

export default MermaidPreview
