/**
 * Slide canvas - the main editing area with zoom, background, elements
 * Supports annotation display and input
 */
import React, { useCallback, useRef, useState } from 'react'

import type { SlideAnnotation } from '../../annotationComponents'
import { useEditorStateStore } from '../editorStateStore'
import { useMouseSelection } from '../hooks/useMouseSelection'
import { useSelectElement } from '../hooks/useSelectElement'
import { useViewportSize } from '../hooks/useViewportSize'
import { useSlideDataStore } from '../slideDataStore'
import type { SlideBackground } from '../types'
import EditableElement from './EditableElement'
import MouseSelection from './MouseSelection'

function backgroundStyle(bg?: SlideBackground): React.CSSProperties {
  if (!bg) return { backgroundColor: '#fff' }
  if (bg.type === 'solid') return { backgroundColor: bg.color || '#fff' }
  if (bg.type === 'image' && bg.image) {
    const size = bg.image.size || 'cover'
    return {
      backgroundImage: `url(${bg.image.src})`,
      backgroundSize: size === 'repeat' ? undefined : size,
      backgroundRepeat: size === 'repeat' ? 'repeat' : 'no-repeat',
      backgroundPosition: 'center'
    }
  }
  if (bg.type === 'gradient' && bg.gradient) {
    const { type, colors, rotate } = bg.gradient
    const stops = colors.map((c) => `${c.color} ${c.pos}%`).join(', ')
    if (type === 'linear') return { background: `linear-gradient(${rotate}deg, ${stops})` }
    return { background: `radial-gradient(circle, ${stops})` }
  }
  return { backgroundColor: '#fff' }
}

interface SlideCanvasProps {
  annotations?: SlideAnnotation[]
  showAnnotations?: boolean
  onAddAnnotation?: (content: string) => void
  onDeleteAnnotation?: (id: string) => void
}

const SlideCanvas: React.FC<SlideCanvasProps> = ({
  annotations,
  showAnnotations,
  onAddAnnotation,
  onDeleteAnnotation
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewportSize = useSlideDataStore((s) => s.viewportSize)
  const viewportRatio = useSlideDataStore((s) => s.viewportRatio)
  const currentSlide = useSlideDataStore((s) => s.getCurrentSlide())
  const slideIndex = useSlideDataStore((s) => s.slideIndex)
  const canvasScale = useEditorStateStore((s) => s.canvasScale)
  const activeElementIdList = useEditorStateStore((s) => s.activeElementIdList)
  useViewportSize(containerRef)
  const { selectionRect, startSelection } = useMouseSelection()
  const { clearSelection } = useSelectElement()
  const [annotationInput, setAnnotationInput] = useState('')

  // Get annotations for current slide
  const slideAnnotations = (annotations || []).filter((a) => a.slideIndex === slideIndex && !a.resolved)

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.slideCanvas) {
      useEditorStateStore.getState().setEditingElementId('')
      clearSelection()
      startSelection(e)
    }
  }

  const handleAnnotationSubmit = useCallback(() => {
    const val = annotationInput.trim()
    if (!val || !onAddAnnotation) return
    onAddAnnotation(val)
    setAnnotationInput('')
  }, [annotationInput, onAddAnnotation])

  const handleAnnotationKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        handleAnnotationSubmit()
      }
    },
    [handleAnnotationSubmit]
  )

  if (!currentSlide) {
    return (
      <div
        ref={containerRef}
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--color-text-3)',
          backgroundColor: 'var(--color-background-soft)'
        }}>
        暂无幻灯片
      </div>
    )
  }

  const slideW = viewportSize
  const slideH = viewportSize * viewportRatio
  const bgStyle = backgroundStyle(currentSlide.background)
  const scaledW = slideW * canvasScale
  const scaledH = slideH * canvasScale

  // Build global annotation index map (1-based sequential numbering across the slide)
  const annotationIndexMap: Record<string, number> = {}
  slideAnnotations.forEach((ann, i) => {
    annotationIndexMap[ann.id] = i + 1
  })

  // Get element annotations map
  const elementAnnotations: Record<string, SlideAnnotation[]> = {}
  for (const ann of slideAnnotations) {
    const key = ann.elementSelector === '.slide' ? '__page__' : ann.elementSelector
    if (!elementAnnotations[key]) elementAnnotations[key] = []
    elementAnnotations[key].push(ann)
  }

  return (
    <div
      ref={containerRef}
      style={{
        flex: 1,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'var(--color-background-soft)',
        position: 'relative'
      }}>
      <div style={{ width: scaledW, height: scaledH, flexShrink: 0, position: 'relative' }}>
        <div
          data-slide-canvas
          onMouseDown={handleCanvasMouseDown}
          style={{
            width: slideW,
            height: slideH,
            transform: `scale(${canvasScale})`,
            transformOrigin: 'top left',
            position: 'absolute',
            top: 0,
            left: 0,
            boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
            overflow: 'hidden',
            ...bgStyle
          }}>
          {currentSlide.elements.map((el) => (
            <EditableElement
              key={el.id}
              element={el}
              scale={canvasScale}
              annotations={showAnnotations ? elementAnnotations[el.id] : undefined}
              annotationIndexMap={showAnnotations ? annotationIndexMap : undefined}
              onAddAnnotation={onAddAnnotation}
              onDeleteAnnotation={onDeleteAnnotation}
            />
          ))}
          <MouseSelection rect={selectionRect} />
        </div>
      </div>

      {/* Annotation input bar at bottom */}
      {showAnnotations && onAddAnnotation && (
        <div
          style={{
            position: 'absolute',
            bottom: 8,
            left: '50%',
            transform: 'translateX(-50%)',
            width: Math.min(scaledW, 600),
            display: 'flex',
            gap: 6,
            padding: '8px 12px',
            background: 'var(--color-background-opacity)',
            backdropFilter: 'blur(8px)',
            borderRadius: 8,
            border: '1px solid var(--color-border)',
            boxShadow: '0 8px 18px rgba(0,0,0,0.18)',
            zIndex: 20
          }}>
          <input
            style={{
              flex: 1,
              padding: '6px 10px',
              border: '1px solid var(--color-border)',
              borderRadius: 6,
              fontSize: 12,
              outline: 'none',
              backgroundColor: 'var(--color-background)',
              color: 'var(--color-text)'
            }}
            placeholder={activeElementIdList.length === 1 ? '为选中元素添加AI批注...' : '为当前页添加AI批注...'}
            value={annotationInput}
            onChange={(e) => setAnnotationInput(e.target.value)}
            onKeyDown={handleAnnotationKeyDown}
          />
          <button
            type="button"
            style={{
              padding: '6px 14px',
              border: 'none',
              borderRadius: 6,
              backgroundColor: annotationInput.trim() ? 'var(--color-primary)' : 'var(--color-background-mute)',
              color: '#fff',
              fontSize: 12,
              cursor: annotationInput.trim() ? 'pointer' : 'default',
              whiteSpace: 'nowrap'
            }}
            disabled={!annotationInput.trim()}
            onClick={handleAnnotationSubmit}>
            添加批注
          </button>
        </div>
      )}

      {/* Page-level annotation badges */}
      {showAnnotations && elementAnnotations['__page__'] && (
        <div
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            zIndex: 15
          }}>
          {elementAnnotations['__page__'].map((ann) => (
            <AnnotationBadge
              key={ann.id}
              annotation={ann}
              index={annotationIndexMap[ann.id]}
              onDelete={onDeleteAnnotation}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** Small annotation badge with hover expand */
const AnnotationBadge: React.FC<{
  annotation: SlideAnnotation
  index?: number
  onDelete?: (id: string) => void
}> = ({ annotation, index, onDelete }) => {
  const [expanded, setExpanded] = useState(false)
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 4,
        padding: expanded ? '6px 10px' : '4px 8px',
        background: expanded ? 'var(--color-background)' : 'var(--color-primary)',
        color: expanded ? 'var(--color-text)' : '#fff',
        borderRadius: 6,
        fontSize: 11,
        cursor: 'default',
        maxWidth: expanded ? 240 : 120,
        boxShadow: '0 8px 18px rgba(0,0,0,0.18)',
        transition: 'all 0.15s',
        border: expanded ? '1px solid var(--color-primary)' : '1px solid transparent'
      }}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}>
      <span style={{ fontSize: 12, fontWeight: 600, flexShrink: 0 }}>{index ?? '?'}</span>
      {expanded ? (
        <div style={{ flex: 1 }}>
          <div style={{ wordBreak: 'break-word', lineHeight: 1.4 }}>{annotation.content}</div>
          {onDelete && (
            <button
              type="button"
              style={{
                marginTop: 4,
                padding: '2px 6px',
                border: '1px solid var(--color-error)',
                borderRadius: 3,
                background: 'var(--color-background-soft)',
                color: 'var(--color-error)',
                fontSize: 10,
                cursor: 'pointer'
              }}
              onClick={(e) => {
                e.stopPropagation()
                onDelete(annotation.id)
              }}>
              删除
            </button>
          )}
        </div>
      ) : (
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {annotation.content.length > 8 ? annotation.content.slice(0, 8) + '...' : annotation.content}
        </span>
      )}
    </div>
  )
}

export default SlideCanvas
