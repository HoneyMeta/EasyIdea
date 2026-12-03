/**
 * Annotation Components for 一秒报告
 * Extracted annotation UI: cards, inputs, position helpers
 */
import { Chat, Check, Cursor, Lightning, MagicWand, Pencil, Trash, X } from '@phosphor-icons/react'
import { Button, Input, Space, Tag, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

// ============ Types ============
export interface SlideAnnotation {
  id: string
  slideIndex: number
  elementSelector: string
  elementPath?: string
  content: string
  resolved: boolean
  position?: { x: number; y: number }
}

// ============ Position Helper ============
/** Calculate element position relative to slide container */
export function getElementPosition(element: HTMLElement, slideContainer: HTMLElement): { x: number; y: number } {
  const elRect = element.getBoundingClientRect()
  const containerRect = slideContainer.getBoundingClientRect()
  return {
    x: elRect.right - containerRect.left + 8,
    y: elRect.top - containerRect.top
  }
}

// ============ AnnotationCard ============
interface AnnotationCardProps {
  annotation: SlideAnnotation
  onEdit: (id: string, content: string) => void
  onDelete: (id: string) => void
  onSendToAI: (annotation: SlideAnnotation) => void
}

export const AnnotationCard: FC<AnnotationCardProps> = ({ annotation, onEdit, onDelete, onSendToAI }) => {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [editValue, setEditValue] = useState(annotation.content)

  const handleSave = useCallback(() => {
    if (editValue.trim()) {
      onEdit(annotation.id, editValue.trim())
    }
    setEditing(false)
  }, [annotation.id, editValue, onEdit])

  const handleCancel = useCallback(() => {
    setEditValue(annotation.content)
    setEditing(false)
  }, [annotation.content])

  return (
    <CardWrapper $resolved={annotation.resolved}>
      <CardHeader>
        <Space size={4}>
          <Tag color="blue" style={{ fontSize: 10, margin: 0 }}>
            {t('report.annotation.page_n', { page: annotation.slideIndex + 1 })}
          </Tag>
          {annotation.elementPath && annotation.elementPath !== '整页' && (
            <Tag icon={<Cursor size={9} />} color="purple" style={{ fontSize: 10, margin: 0 }}>
              {annotation.elementPath}
            </Tag>
          )}
          {annotation.resolved && (
            <Tag color="green" icon={<Check size={9} />} style={{ fontSize: 10, margin: 0 }}>
              {t('report.annotation.resolved')}
            </Tag>
          )}
        </Space>
        <CardActions className="card-actions">
          {!annotation.resolved && (
            <Tooltip title={t('report.annotation.send_to_ai_modify')}>
              <ActionIcon onClick={() => onSendToAI(annotation)}>
                <Lightning size={12} />
              </ActionIcon>
            </Tooltip>
          )}
          <Tooltip title={t('report.annotation.edit')}>
            <ActionIcon onClick={() => setEditing(true)}>
              <Pencil size={12} />
            </ActionIcon>
          </Tooltip>
          <Tooltip title={t('common.delete')}>
            <ActionIcon $danger onClick={() => onDelete(annotation.id)}>
              <Trash size={12} />
            </ActionIcon>
          </Tooltip>
        </CardActions>
      </CardHeader>
      {editing ? (
        <EditArea>
          <Input.TextArea
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            autoSize={{ minRows: 1, maxRows: 4 }}
            autoFocus
          />
          <Space size={4} style={{ marginTop: 4 }}>
            <Button size="small" type="primary" icon={<Check size={12} />} onClick={handleSave} />
            <Button size="small" icon={<X size={12} />} onClick={handleCancel} />
          </Space>
        </EditArea>
      ) : (
        <CardContent>{annotation.content}</CardContent>
      )}
    </CardWrapper>
  )
}

// ============ FloatingAnnotationCard ============
interface FloatingAnnotationCardProps {
  annotation: SlideAnnotation
  onDelete: (id: string) => void
  onSendToAI?: (annotation: SlideAnnotation) => void
  onPositionChange?: (id: string, position: { x: number; y: number }) => void
}

/** Floating annotation card positioned on element */
export const FloatingAnnotationCard: FC<FloatingAnnotationCardProps> = ({
  annotation,
  onDelete,
  onSendToAI,
  onPositionChange
}) => {
  const { t } = useTranslation()
  const isPageLevel = !annotation.position || annotation.elementPath === '整页'
  const [expanded, setExpanded] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [localPos, setLocalPos] = useState(annotation.position || { x: 0, y: 0 })
  const wrapperRef = useRef<HTMLDivElement>(null)

  // 拖动处理
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isPageLevel) return
      e.preventDefault()
      e.stopPropagation()
      setDragging(true)
      const rect = wrapperRef.current?.getBoundingClientRect()
      if (rect) {
        setDragOffset({ x: e.clientX - rect.left, y: e.clientY - rect.top })
      }
    },
    [isPageLevel]
  )

  useEffect(() => {
    if (!dragging) return
    const handleMouseMove = (e: MouseEvent) => {
      const parent = wrapperRef.current?.parentElement
      if (!parent) return
      const parentRect = parent.getBoundingClientRect()
      const newX = e.clientX - parentRect.left - dragOffset.x
      const newY = e.clientY - parentRect.top - dragOffset.y
      setLocalPos({ x: Math.max(0, newX), y: Math.max(0, newY) })
    }
    const handleMouseUp = () => {
      setDragging(false)
      if (onPositionChange) {
        onPositionChange(annotation.id, localPos)
      }
    }
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [dragging, dragOffset, localPos, annotation.id, onPositionChange])

  if (isPageLevel) {
    // Page-level: flush below slide
    return (
      <PageLevelAnnotationWrapper $resolved={annotation.resolved}>
        <FloatingCardHeader>
          <Tag color={annotation.resolved ? 'default' : 'blue'} style={{ fontSize: 10 }}>
            {annotation.resolved ? <Check size={10} /> : null}
            {t('report.annotation.full_page')}
          </Tag>
          <FloatingCardActions className="floating-actions">
            {onSendToAI && !annotation.resolved && (
              <ActionIcon title={t('report.annotation.send_to_ai')} onClick={() => onSendToAI(annotation)}>
                <Lightning size={12} />
              </ActionIcon>
            )}
            <ActionIcon $danger title={t('common.delete')} onClick={() => onDelete(annotation.id)}>
              <Trash size={12} />
            </ActionIcon>
          </FloatingCardActions>
        </FloatingCardHeader>
        <FloatingCardContent>{annotation.content}</FloatingCardContent>
      </PageLevelAnnotationWrapper>
    )
  }

  // Element-level: badge only, expand on hover
  return (
    <ElementBadgeWrapper
      ref={wrapperRef}
      $resolved={annotation.resolved}
      $expanded={expanded}
      $dragging={dragging}
      style={{ left: localPos.x, top: localPos.y }}
      onMouseEnter={() => !dragging && setExpanded(true)}
      onMouseLeave={() => !dragging && setExpanded(false)}>
      <BadgeHandle onMouseDown={handleMouseDown} title={t('report.annotation.drag_to_move')}>
        <Chat size={12} />
        <BadgeLabel>{t('report.annotation.badge')}</BadgeLabel>
        {!expanded && (
          <BadgeCount>{annotation.content.length > 10 ? '...' : annotation.content.slice(0, 6)}</BadgeCount>
        )}
      </BadgeHandle>
      {expanded && (
        <BadgeExpandedContent>
          <FloatingCardHeader>
            <Tag color={annotation.resolved ? 'default' : 'green'} style={{ fontSize: 10 }}>
              {annotation.resolved ? <Check size={10} /> : <Cursor size={10} />}
              {annotation.elementPath}
            </Tag>
            <FloatingCardActions className="floating-actions" style={{ opacity: 1 }}>
              {onSendToAI && !annotation.resolved && (
                <ActionIcon title={t('report.annotation.send_to_ai')} onClick={() => onSendToAI(annotation)}>
                  <Lightning size={12} />
                </ActionIcon>
              )}
              <ActionIcon $danger title={t('common.delete')} onClick={() => onDelete(annotation.id)}>
                <Trash size={12} />
              </ActionIcon>
            </FloatingCardActions>
          </FloatingCardHeader>
          <FloatingCardContent>{annotation.content}</FloatingCardContent>
        </BadgeExpandedContent>
      )}
    </ElementBadgeWrapper>
  )
}

// ============ PageAnnotationInput ============
interface AnnotationInputProps {
  selectedElement?: { selector: string; path: string } | null
  placeholder?: string
  onSubmit: (content: string) => void
  onAIModify?: (content: string) => void
  onClearElement?: () => void
}

/** Flush at slide bottom with blur backdrop */
export const PageAnnotationInput: FC<AnnotationInputProps> = ({
  selectedElement,
  placeholder,
  onSubmit,
  onAIModify,
  onClearElement
}) => {
  const { t } = useTranslation()
  const [inputValue, setInputValue] = useState('')

  const handleSubmit = useCallback(() => {
    const val = inputValue.trim()
    if (!val) return
    onSubmit(val)
    setInputValue('')
  }, [inputValue, onSubmit])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        handleSubmit()
      }
    },
    [handleSubmit]
  )

  const handleAIModify = useCallback(() => {
    const val = inputValue.trim()
    if (val && onAIModify) {
      onAIModify(val)
      setInputValue('')
    }
  }, [inputValue, onAIModify])

  return (
    <PageInputWrapper>
      {selectedElement && (
        <ElementHint>
          <Cursor size={12} />
          <span>{t('report.annotation.target', { path: selectedElement.path })}</span>
          <Button type="link" size="small" onClick={onClearElement}>
            {t('report.annotation.clear_selection')}
          </Button>
        </ElementHint>
      )}
      <InputRow>
        <Input.TextArea
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder={
            selectedElement
              ? t('report.annotation.add_for_element', { path: selectedElement.path })
              : placeholder || t('report.annotation.input_placeholder')
          }
          autoSize={{ minRows: 1, maxRows: 3 }}
          onKeyDown={handleKeyDown}
        />
        <AnnotationActionRow>
          <Button type="primary" size="small" disabled={!inputValue.trim()} onClick={handleSubmit}>
            {t('report.annotation.add_annotation')}
          </Button>
          {onAIModify && inputValue.trim() && (
            <Tooltip title={t('report.annotation.ai_modify_tip')}>
              <Button type="default" size="small" icon={<MagicWand size={12} />} onClick={handleAIModify}>
                {t('report.annotation.ai_modify')}
              </Button>
            </Tooltip>
          )}
        </AnnotationActionRow>
      </InputRow>
    </PageInputWrapper>
  )
}

// ============ ElementAnnotationInput ============
interface ElementInputProps {
  position: { x: number; y: number }
  elementPath: string
  onSubmit: (content: string) => void
  onAIModify?: (content: string) => void
  onCancel: () => void
}

/** Positioned below the selected element */
export const ElementAnnotationInput: FC<ElementInputProps> = ({
  position,
  elementPath,
  onSubmit,
  onAIModify,
  onCancel
}) => {
  const { t } = useTranslation()
  const [inputValue, setInputValue] = useState('')

  const handleSubmit = useCallback(() => {
    const val = inputValue.trim()
    if (!val) return
    onSubmit(val)
    setInputValue('')
  }, [inputValue, onSubmit])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        handleSubmit()
      } else if (e.key === 'Escape') {
        onCancel()
      }
    },
    [handleSubmit, onCancel]
  )

  const handleAIModify = useCallback(() => {
    const val = inputValue.trim()
    if (val && onAIModify) {
      onAIModify(val)
      setInputValue('')
    }
  }, [inputValue, onAIModify])

  return (
    <ElementInputWrapper style={{ left: position.x, top: position.y }}>
      <ElementHint>
        <Cursor size={12} />
        <span>{elementPath}</span>
        <Button type="link" size="small" onClick={onCancel}>
          <X size={12} />
        </Button>
      </ElementHint>
      <Input.TextArea
        value={inputValue}
        onChange={(e) => setInputValue(e.target.value)}
        placeholder={t('report.annotation.add_for_element', { path: elementPath })}
        autoSize={{ minRows: 1, maxRows: 3 }}
        autoFocus
        onKeyDown={handleKeyDown}
      />
      <AnnotationActionRow>
        <Button type="primary" size="small" disabled={!inputValue.trim()} onClick={handleSubmit}>
          {t('report.annotation.add_annotation')}
        </Button>
        {onAIModify && inputValue.trim() && (
          <Tooltip title={t('report.annotation.ai_modify_tip')}>
            <Button type="default" size="small" icon={<MagicWand size={12} />} onClick={handleAIModify}>
              {t('report.annotation.ai_modify')}
            </Button>
          </Tooltip>
        )}
      </AnnotationActionRow>
    </ElementInputWrapper>
  )
}

// ============ Styled Components ============
const CardWrapper = styled.div<{ $resolved: boolean }>`
  padding: 10px 12px;
  background: ${({ $resolved }) => ($resolved ? 'var(--color-background-soft)' : 'white')};
  border: 1px solid ${({ $resolved }) => ($resolved ? 'var(--color-border)' : 'var(--color-primary)')};
  border-radius: 8px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  opacity: ${({ $resolved }) => ($resolved ? 0.7 : 1)};
  transition: all 0.2s;
  &:hover {
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
    .card-actions { opacity: 1; }
  }
`

const CardHeader = styled.div`
  display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;
`

const CardActions = styled.div`
  display: flex; gap: 2px; opacity: 0; transition: opacity 0.15s;
`

const ActionIcon = styled.button<{ $danger?: boolean }>`
  display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border: none;
  border-radius: 4px; background: transparent;
  color: ${({ $danger }) => ($danger ? 'var(--color-error)' : 'var(--color-text-3)')};
  cursor: pointer;
  &:hover {
    background: ${({ $danger }) => ($danger ? 'var(--color-error)' : 'var(--color-primary)')};
    color: white;
  }
`

const CardContent = styled.div`
  font-size: 12px; line-height: 1.5; color: var(--color-text); word-break: break-word;
`

const EditArea = styled.div`
  display: flex; flex-direction: column;
`

const PageInputWrapper = styled.div`
  position: relative; width: 100%; box-sizing: border-box; margin-top: 8px; padding: 10px 12px;
  background: rgba(255, 255, 255, 0.85); backdrop-filter: blur(8px); border: 1px solid var(--color-border);
  border-radius: 8px; z-index: 20;
`

const InputRow = styled.div`
  display: flex; gap: 8px; align-items: flex-start;
  .ant-input-textarea { flex: 1; }
`

const AnnotationActionRow = styled.div`
  display: flex; flex-shrink: 0; gap: 6px; align-items: center; justify-content: flex-end; margin-top: 2px;
`

const ElementInputWrapper = styled.div`
  position: absolute; width: 260px; padding: 10px 12px; background: white;
  border: 1px solid var(--color-primary); border-radius: 8px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  z-index: 30;
`

const ElementHint = styled.div`
  display: flex; align-items: center; gap: 6px; padding: 4px 8px; margin-bottom: 6px;
  background: var(--color-primary-bg); border: 1px solid var(--color-primary); border-radius: 6px;
  font-size: 11px; color: var(--color-primary);
`

// ============ Floating Annotation Card Styles ============
const PageLevelAnnotationWrapper = styled.div<{ $resolved: boolean }>`
  margin: 8px 0 0 0; padding: 8px 10px;
  background: ${({ $resolved }) => ($resolved ? 'var(--color-background-soft)' : 'rgba(255, 255, 255, 0.95)')};
  border: 1px solid ${({ $resolved }) => ($resolved ? 'var(--color-border)' : 'var(--color-primary)')};
  border-radius: 6px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  opacity: ${({ $resolved }) => ($resolved ? 0.7 : 1)};
  max-width: 800px;
  &:hover { .floating-actions { opacity: 1; } }
`

const FloatingCardHeader = styled.div`
  display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px;
`

const FloatingCardActions = styled.div`
  display: flex; gap: 2px; opacity: 0; transition: opacity 0.15s;
`

const FloatingCardContent = styled.div`
  font-size: 12px; line-height: 1.55; color: var(--color-text); word-break: break-word;
`

// ============ Element Badge Styles (collapsed by default) ============
const ElementBadgeWrapper = styled.div<{ $resolved: boolean; $expanded: boolean; $dragging: boolean }>`
  position: absolute; z-index: 28;
  cursor: ${({ $dragging }) => ($dragging ? 'grabbing' : 'default')};
  ${({ $expanded, $resolved }) =>
    $expanded
      ? `
    min-width: 240px;
    max-width: 320px;
    padding: 10px 12px;
    background: ${$resolved ? 'rgba(248, 250, 252, 0.98)' : 'rgba(255, 255, 255, 0.98)'};
    border: 1px solid ${$resolved ? 'var(--color-border)' : 'rgba(34, 197, 94, 0.72)'};
    border-left: 4px solid ${$resolved ? 'var(--color-border)' : 'var(--color-success)'};
    border-radius: 10px;
    box-shadow: 0 16px 38px rgba(15, 23, 42, 0.22);
    backdrop-filter: blur(10px);
  `
      : `
    background: ${$resolved ? '#f8fafc' : '#ecfdf3'};
    border: 1px solid ${$resolved ? 'var(--color-border)' : 'rgba(34, 197, 94, 0.72)'};
    border-left: 4px solid ${$resolved ? 'var(--color-border)' : 'var(--color-success)'};
    border-radius: 8px;
    box-shadow: 0 8px 22px rgba(15, 23, 42, 0.18);
  `}
  opacity: ${({ $resolved, $expanded }) => ($resolved && !$expanded ? 0.6 : 1)};
  transition: box-shadow 0.16s ease, transform 0.16s ease, opacity 0.16s ease;

  &:hover { transform: translateY(-1px); }
`

const BadgeHandle = styled.div`
  display: flex; align-items: center; gap: 6px; min-height: 26px; padding: 4px 9px 4px 7px;
  color: var(--color-success); font-size: 11px; font-weight: 600; cursor: grab; user-select: none;
  &:active { cursor: grabbing; }
`

const BadgeLabel = styled.span`
  color: var(--color-success); white-space: nowrap;
`

const BadgeCount = styled.span`
  max-width: 100px; color: var(--color-text); font-weight: 500; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap;
`

const BadgeExpandedContent = styled.div`
  margin-top: 8px;
`
