import { loggerService } from '@logger'
import { memo, useEffect } from 'react'

import DiagramFrame from './DiagramFrame'
import { DiagramHost } from './DiagramHost'
import { plantUmlFailure, plantUmlSvgUrl } from './plantuml'
import { mountSvg } from './shadowSvg'
import type { DiagramPreviewProps } from './types'
import type { DrawFunction } from './useDeferredRender'
import { useDeferredRender } from './useDeferredRender'

const logger = loggerService.withContext('PlantUmlPreview')

/** The diagram is drawn by the public PlantUML server, which answers with SVG. */
const drawPlantUml: DrawFunction = async (source, host) => {
  const response = await fetch(plantUmlSvgUrl(source))
  if (!response.ok) throw new Error(plantUmlFailure(response.status, response.statusText))
  mountSvg(await response.text(), host)
}

/** Preview of a ```plantuml block. */
const PlantUmlPreview = memo(function PlantUmlPreview({ children, enableToolbar = false, ref }: DiagramPreviewProps) {
  const { hostRef, error, busy } = useDeferredRender(children, drawPlantUml)

  useEffect(() => {
    if (!error) return
    logger.warn(
      error.includes('Failed to fetch')
        ? 'Network Error: Unable to connect to PlantUML server. Please check your network connection.'
        : error
    )
  }, [error])

  return (
    <DiagramFrame ref={ref} host={hostRef} source="plantuml" loading={busy} error={error} enableToolbar={enableToolbar}>
      <DiagramHost ref={hostRef} $surface="card" className="plantuml-preview special-preview" />
    </DiagramFrame>
  )
})

export default PlantUmlPreview
