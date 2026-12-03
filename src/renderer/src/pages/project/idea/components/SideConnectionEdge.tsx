/**
 * SideConnectionEdge - Custom edge for non-parent-child connections
 * Dashed line, color-coded by connection type, with delete button
 */
import { ArrowsLeftRight, BookOpen, GitMerge, Lightning, Trash } from '@phosphor-icons/react'
import { BaseEdge, type EdgeProps, EdgeToolbar, getBezierPath, useReactFlow } from '@xyflow/react'
import { Modal } from 'antd'
import type { FC, MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { createGlobalStyle } from 'styled-components'

import { IdeaEdgeDeleteButton } from './IdeaEdgeDeleteButton'
import { useIdeaEdgeHover } from './useIdeaEdgeHover'

const CONNECTION_COLORS: Record<string, string> = {
  comparison: '#8b5cf6', // purple
  reference: '#3b82f6', // blue
  dependency: '#f59e0b', // orange
  contradiction: '#ef4444' // red
}

const CONNECTION_BG_COLORS: Record<string, string> = {
  comparison: 'rgba(139, 92, 246, 0.08)',
  reference: 'rgba(59, 130, 246, 0.08)',
  dependency: 'rgba(245, 158, 11, 0.08)',
  contradiction: 'rgba(239, 68, 68, 0.08)'
}

const CONNECTION_ICONS: Record<string, FC<{ size?: number; color?: string }>> = {
  comparison: ArrowsLeftRight,
  reference: BookOpen,
  dependency: GitMerge,
  contradiction: Lightning
}

export const SideConnectionEdge: FC<EdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data
}) => {
  const { t } = useTranslation()
  const connectionLabels: Record<string, string> = {
    comparison: t('idea.sideConnection.comparison'),
    reference: t('idea.sideConnection.reference'),
    dependency: t('idea.sideConnection.dependency'),
    contradiction: t('idea.sideConnection.contradiction')
  }
  const connectionTypeNames: Record<string, string> = {
    comparison: t('idea.sideConnection.comparisonRelation'),
    reference: t('idea.sideConnection.referenceRelation'),
    dependency: t('idea.sideConnection.dependencyRelation'),
    contradiction: t('idea.sideConnection.contradictionRelation')
  }
  const connectionType = (data?.connectionType as string) || 'reference'
  const color = CONNECTION_COLORS[connectionType] || '#3b82f6'
  const bgColor = CONNECTION_BG_COLORS[connectionType] || 'rgba(59, 130, 246, 0.08)'
  const label = (data?.label as string) || connectionLabels[connectionType] || ''
  const Icon = CONNECTION_ICONS[connectionType] || BookOpen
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

  const handleLabelClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const typeName = connectionTypeNames[connectionType] || t('idea.sideConnection.fallbackInfo')

    Modal.info({
      title: null,
      icon: null,
      width: 360,
      maskClosable: true,
      okText: t('common.close'),
      className: 'side-connection-detail-modal',
      okButtonProps: { style: { background: color, borderColor: color } },
      content: (
        <ModalContent>
          <ModalAccent $color={color} />
          <ModalHeader $color={color} $bgColor={bgColor}>
            <IconWrapper $color={color}>
              <Icon size={20} color={color} />
            </IconWrapper>
            <TypeName $color={color}>{typeName}</TypeName>
          </ModalHeader>
          <ModalBody>
            <LabelText>{label}</LabelText>
          </ModalBody>
        </ModalContent>
      )
    })
  }

  return (
    <>
      <SideConnectionModalStyle />
      <g onMouseEnter={showHover} onMouseLeave={hideHover}>
        <BaseEdge
          id={id}
          path={edgePath}
          style={{
            stroke: color,
            strokeWidth: 1.5,
            strokeDasharray: '6 3',
            opacity: 0.7
          }}
          interactionWidth={28}
        />
      </g>
      <EdgeToolbar edgeId={id} x={labelX} y={labelY} alignX="center" alignY="center" isVisible>
        <SideConnectionToolbar className="nodrag nopan" onMouseEnter={showHover} onMouseLeave={hideHover}>
          <SideConnectionLabelButton
            type="button"
            title={label}
            $color={color}
            $bgColor={bgColor}
            onClick={handleLabelClick}>
            <Icon size={11} color={color} />
            <span>{label}</span>
          </SideConnectionLabelButton>
          <IdeaEdgeDeleteButton
            type="button"
            className="nodrag nopan"
            title={t('idea.sideConnection.delete')}
            aria-label={t('idea.sideConnection.delete')}
            aria-hidden={!hovered}
            tabIndex={hovered ? 0 : -1}
            style={{
              opacity: hovered ? 1 : 0,
              pointerEvents: hovered ? 'all' : 'none',
              transform: hovered ? 'scale(1)' : 'scale(0.82)',
              visibility: hovered ? 'visible' : 'hidden'
            }}
            onClick={handleDelete}>
            <Trash size={12} weight="bold" />
          </IdeaEdgeDeleteButton>
        </SideConnectionToolbar>
      </EdgeToolbar>
    </>
  )
}

/* Global style to reset antd confirm modal padding */
const SideConnectionModalStyle = createGlobalStyle`
  .side-connection-detail-modal {
    .ant-modal-content { padding: 0; overflow: hidden; }
    .ant-modal-confirm-body { display: block; }
    .ant-modal-confirm-content { margin: 0; max-width: 100%; }
    .ant-modal-confirm-btns { padding: 0 20px 16px; margin-top: 0; }
  }
`

const ModalContent = styled.div`
  position: relative; overflow: hidden;
`

const ModalHeader = styled.div<{ $color: string; $bgColor: string }>`
  display: flex; align-items: center; gap: 10px; padding: 20px 24px 14px;
  background: ${({ $bgColor }) => $bgColor};
  border-bottom: 1px solid ${({ $color }) => `${$color}20`};
`

const IconWrapper = styled.div<{ $color: string }>`
  display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 10px;
  background: ${({ $color }) => `${$color}18`};
  border: 1px solid ${({ $color }) => `${$color}30`};
`

const TypeName = styled.div<{ $color: string }>`
  font-size: 15px; font-weight: 600;
  color: ${({ $color }) => $color};
`

const ModalBody = styled.div`
  padding: 18px 24px 20px;
`

const LabelText = styled.div`
  font-size: 14px; line-height: 1.7; color: var(--color-text-1); word-break: break-word;
  white-space: pre-wrap;
`

const ModalAccent = styled.div<{ $color: string }>`
  position: absolute; top: 0; left: 0; width: 3px; height: 100%;
  background: ${({ $color }) => $color};
  border-radius: 0 2px 2px 0;
`

const SideConnectionToolbar = styled.div`
  display: inline-flex; align-items: center; gap: 5px; pointer-events: all;
`

const SideConnectionLabelButton = styled.button<{ $color: string; $bgColor: string }>`
  display: inline-flex; align-items: center; justify-content: center; gap: 4px; max-width: 118px;
  height: 22px; padding: 0 8px;
  border: 1px solid ${({ $color }) => $color};
  border-radius: 999px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.96), rgba(248, 250, 252, 0.92)),
    ${({ $bgColor }) => $bgColor};
  color: ${({ $color }) => $color};
  box-shadow: 0 8px 18px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.88); font-size: 10.5px;
  font-weight: 700; cursor: pointer; user-select: none; pointer-events: all;

  span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  &:hover { transform: translateY(-1px); box-shadow: 0 10px 22px rgba(15, 23, 42, 0.14); }

  body[theme-mode='dark'] & {
    background: rgba(15, 23, 42, 0.94);
    box-shadow: 0 10px 22px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

export default SideConnectionEdge
