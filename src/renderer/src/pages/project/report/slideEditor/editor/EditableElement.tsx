/**
 * Editable element wrapper
 * Wraps each element with selection state and operate handles
 * Double-click on text/table elements enters inline editing mode
 * Shows annotation badge and AI annotation button when annotations are active
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { SlideAnnotation } from '../../annotationComponents'
import { useEditorStateStore } from '../editorStateStore'
import SlideElementRenderer from '../elements/SlideElementRenderer'
import { useDragElement } from '../hooks/useDragElement'
import { useRotateElement } from '../hooks/useRotateElement'
import { useScaleElement } from '../hooks/useScaleElement'
import { useSelectElement } from '../hooks/useSelectElement'
import type { SlideElement } from '../types'
import ElementOperate from './operate/ElementOperate'

interface EditableElementProps {
  element: SlideElement
  scale: number
  annotations?: SlideAnnotation[]
  annotationIndexMap?: Record<string, number>
  onAddAnnotation?: (content: string) => void
  onDeleteAnnotation?: (id: string) => void
}

const EditableElement: React.FC<EditableElementProps> = ({
  element,
  scale,
  annotations,
  annotationIndexMap,
  onAddAnnotation,
  onDeleteAnnotation
}) => {
  const { t } = useTranslation()
  const activeElementIdList = useEditorStateStore((s) => s.activeElementIdList)
  const editingElementId = useEditorStateStore((s) => s.editingElementId)
  const setEditingElementId = useEditorStateStore((s) => s.setEditingElementId)
  const isActive = activeElementIdList.includes(element.id)
  const isEditing = editingElementId === element.id
  const { selectElement } = useSelectElement()
  const { startDrag } = useDragElement()
  const { startScale } = useScaleElement()
  const { startRotate } = useRotateElement()
  const [showAnnotationInput, setShowAnnotationInput] = useState(false)
  const [annotationText, setAnnotationText] = useState('')

  const isLine = element.type === 'line'
  const canEdit = element.type === 'text' || element.type === 'table'
  const width = isLine ? Math.abs(element.end[0] - element.start[0]) || 1 : element.width
  const height = isLine ? Math.abs(element.end[1] - element.start[1]) || 1 : element.height

  const style: React.CSSProperties = {
    position: 'absolute',
    left: element.left,
    top: element.top,
    width,
    height,
    transform: !isLine && element.rotate ? `rotate(${element.rotate}deg)` : undefined,
    cursor: isEditing ? 'text' : isActive ? 'move' : 'pointer',
    zIndex: isActive ? 10 : 1
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (isEditing) return
    selectElement(e, element.id)
    // Don't start drag on double-click (detail >= 2) to avoid interfering with edit mode
    if (isActive && e.detail < 2) startDrag(e)
  }

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (canEdit) {
      setEditingElementId(element.id)
    }
  }

  const handleAnnotationSubmit = () => {
    const val = annotationText.trim()
    if (!val || !onAddAnnotation) return
    onAddAnnotation(val)
    setAnnotationText('')
    setShowAnnotationInput(false)
  }

  const hasAnnotations = annotations && annotations.length > 0

  return (
    <div style={style} onMouseDown={handleMouseDown} onDoubleClick={handleDoubleClick}>
      <SlideElementRenderer element={element} scale={scale} editing={isEditing} />
      {!isEditing && (
        <ElementOperate
          elementId={element.id}
          isActive={isActive}
          isLine={isLine}
          onResize={(e, handler) => startScale(e, element.id, handler)}
          onRotate={(e) => startRotate(e, element.id)}
        />
      )}

      {/* Annotation badge on element */}
      {hasAnnotations && (
        <ElementAnnotationBadges
          annotations={annotations!}
          annotationIndexMap={annotationIndexMap}
          onDelete={onDeleteAnnotation}
        />
      )}

      {/* AI annotation button - shown when element is active and annotations are enabled */}
      {isActive && !isEditing && (
        <div
          style={{
            position: 'absolute',
            top: -38,
            right: 0,
            display: 'flex',
            gap: 3,
            zIndex: 20
          }}
          onMouseDown={(e) => e.stopPropagation()}>
          {canEdit && (
            <button
              style={{
                padding: '6px 14px',
                border: '1px solid #3b82f6',
                borderRadius: 6,
                backgroundColor: '#3b82f6',
                color: '#fff',
                fontSize: 13,
                fontWeight: 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                gap: 5
              }}
              onClick={() => setEditingElementId(element.id)}>
              ✏ {t('report.editable.edit')}
            </button>
          )}
          {onAddAnnotation && (
            <button
              style={{
                padding: '6px 14px',
                border: '1px solid #8b5cf6',
                borderRadius: 6,
                backgroundColor: '#8b5cf6',
                color: '#fff',
                fontSize: 13,
                fontWeight: 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                gap: 5
              }}
              onClick={() => setShowAnnotationInput((v) => !v)}>
              💬 {t('report.editable.ai_annotate')}
            </button>
          )}
        </div>
      )}

      {/* Annotation input popup */}
      {showAnnotationInput && (
        <div
          style={{
            position: 'absolute',
            top: -4,
            right: 0,
            transform: 'translateY(-100%)',
            width: 240,
            padding: 8,
            background: '#fff',
            border: '1px solid #8b5cf6',
            borderRadius: 8,
            boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
            zIndex: 30
          }}
          onMouseDown={(e) => e.stopPropagation()}>
          <textarea
            style={{
              width: '100%',
              padding: '6px 8px',
              border: '1px solid #d1d5db',
              borderRadius: 4,
              fontSize: 11,
              resize: 'vertical',
              minHeight: 40,
              outline: 'none',
              fontFamily: 'inherit'
            }}
            placeholder={t('report.editable.annotation_placeholder')}
            value={annotationText}
            onChange={(e) => setAnnotationText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleAnnotationSubmit()
              }
              if (e.key === 'Escape') setShowAnnotationInput(false)
            }}
            autoFocus
          />
          <div style={{ display: 'flex', gap: 4, marginTop: 4, justifyContent: 'flex-end' }}>
            <button
              style={{
                padding: '3px 8px',
                border: '1px solid #d1d5db',
                borderRadius: 3,
                background: '#fff',
                fontSize: 10,
                cursor: 'pointer'
              }}
              onClick={() => setShowAnnotationInput(false)}>
              {t('common.cancel')}
            </button>
            <button
              style={{
                padding: '3px 8px',
                border: '1px solid #8b5cf6',
                borderRadius: 3,
                background: '#8b5cf6',
                color: '#fff',
                fontSize: 10,
                cursor: 'pointer'
              }}
              onClick={handleAnnotationSubmit}>
              {t('report.editable.add')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Annotation badges displayed on element corner */
const ElementAnnotationBadges: React.FC<{
  annotations: SlideAnnotation[]
  annotationIndexMap?: Record<string, number>
  onDelete?: (id: string) => void
}> = ({ annotations, annotationIndexMap, onDelete }) => {
  const [expanded, setExpanded] = useState(false)
  // Show the indices of annotations on this element (e.g. "1,3")
  const indices = annotations.map((a) => annotationIndexMap?.[a.id] ?? '?').join(',')

  return (
    <div
      style={{
        position: 'absolute',
        top: -4,
        left: -4,
        zIndex: 15
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}>
      {!expanded ? (
        <div
          style={{
            minWidth: 20,
            height: 20,
            borderRadius: 10,
            padding: '0 5px',
            backgroundColor: '#8b5cf6',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 10,
            fontWeight: 600,
            cursor: 'default',
            boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
            whiteSpace: 'nowrap'
          }}>
          {indices}
        </div>
      ) : (
        <div
          style={{
            minWidth: 180,
            maxWidth: 260,
            padding: 8,
            background: 'rgba(255,255,255,0.98)',
            border: '1px solid #8b5cf6',
            borderRadius: 8,
            boxShadow: '0 4px 16px rgba(0,0,0,0.18)'
          }}>
          {annotations.map((ann) => (
            <div
              key={ann.id}
              style={{
                padding: '4px 0',
                borderBottom: '1px solid #f3f4f6',
                fontSize: 11,
                lineHeight: 1.4,
                display: 'flex',
                gap: 4
              }}>
              <span style={{ fontWeight: 600, color: '#8b5cf6', flexShrink: 0 }}>
                {annotationIndexMap?.[ann.id] ?? '?'}.
              </span>
              <span style={{ flex: 1, wordBreak: 'break-word' }}>{ann.content}</span>
              {onDelete && (
                <button
                  style={{
                    padding: '1px 4px',
                    border: 'none',
                    background: 'transparent',
                    color: '#ef4444',
                    cursor: 'pointer',
                    fontSize: 12,
                    flexShrink: 0
                  }}
                  onClick={() => onDelete(ann.id)}>
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default EditableElement
