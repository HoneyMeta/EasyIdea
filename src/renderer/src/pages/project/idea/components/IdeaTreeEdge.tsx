import { Trash } from '@phosphor-icons/react'
import { BaseEdge, type EdgeProps, EdgeToolbar, getBezierPath, useReactFlow } from '@xyflow/react'
import type { FC, MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { IdeaEdgeDeleteButton } from './IdeaEdgeDeleteButton'
import { useIdeaEdgeHover } from './useIdeaEdgeHover'

export const IdeaTreeEdge: FC<EdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerStart,
  markerEnd,
  style
}) => {
  const { t } = useTranslation()
  const { setEdges } = useReactFlow()
  const { hovered, showHover, hideHover } = useIdeaEdgeHover()
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition
  })

  const handleDelete = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setEdges((eds) => eds.filter((edge) => edge.id !== id))
  }

  return (
    <>
      <g onMouseEnter={showHover} onMouseLeave={hideHover}>
        <BaseEdge
          id={id}
          path={edgePath}
          markerStart={markerStart}
          markerEnd={markerEnd}
          style={style}
          interactionWidth={28}
        />
      </g>
      <EdgeToolbar
        edgeId={id}
        x={labelX}
        y={labelY}
        alignX="center"
        alignY="center"
        isVisible={hovered}
        onMouseEnter={showHover}
        onMouseLeave={hideHover}>
        <IdeaEdgeDeleteButton
          type="button"
          className="nodrag nopan"
          title={t('idea.deleteEdge')}
          aria-label={t('idea.deleteEdge')}
          onClick={handleDelete}>
          <Trash size={12} weight="bold" />
        </IdeaEdgeDeleteButton>
      </EdgeToolbar>
    </>
  )
}

export default IdeaTreeEdge
