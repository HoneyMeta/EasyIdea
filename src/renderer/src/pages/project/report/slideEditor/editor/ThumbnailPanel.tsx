/**
 * Left sidebar thumbnail panel with collapse support and context menu
 */
import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useSlideHandler } from '../hooks/useSlideHandler'
import { useSlideDataStore } from '../slideDataStore'
import ThumbnailSlide from '../ThumbnailSlide'

interface ContextMenuState {
  visible: boolean
  x: number
  y: number
  slideId: string
  slideIndex: number
}

interface ThumbnailPanelProps {
  collapsed?: boolean
  onToggle?: () => void
}

const ThumbnailPanel: React.FC<ThumbnailPanelProps> = ({ collapsed, onToggle }) => {
  const { t } = useTranslation()
  const slides = useSlideDataStore((s) => s.slides)
  const slideIndex = useSlideDataStore((s) => s.slideIndex)
  const viewportSize = useSlideDataStore((s) => s.viewportSize)
  const viewportRatio = useSlideDataStore((s) => s.viewportRatio)
  const { goToSlide, createNewSlide, duplicateSlide, removeSlide } = useSlideHandler()
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    visible: false,
    x: 0,
    y: 0,
    slideId: '',
    slideIndex: 0
  })
  const menuRef = useRef<HTMLDivElement>(null)

  const handleContextMenu = useCallback((e: React.MouseEvent, slideId: string, idx: number) => {
    e.preventDefault()
    e.stopPropagation()
    setContextMenu({ visible: true, x: e.clientX, y: e.clientY, slideId, slideIndex: idx })
  }, [])

  const closeMenu = useCallback(() => {
    setContextMenu((prev) => ({ ...prev, visible: false }))
  }, [])

  useEffect(() => {
    if (!contextMenu.visible) return
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeMenu()
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [contextMenu.visible, closeMenu])

  const handleMenuAction = useCallback(
    (action: 'duplicate' | 'delete' | 'insertAfter') => {
      const { slideId } = contextMenu
      if (action === 'duplicate') {
        duplicateSlide(slideId)
      } else if (action === 'delete') {
        removeSlide(slideId)
      } else if (action === 'insertAfter') {
        goToSlide(contextMenu.slideIndex)
        setTimeout(() => createNewSlide(), 0)
      }
      closeMenu()
    },
    [contextMenu, duplicateSlide, removeSlide, goToSlide, createNewSlide, closeMenu]
  )

  if (collapsed) {
    return (
      <div
        style={{
          width: 32,
          height: '100%',
          borderRight: '1px solid var(--color-border)',
          backgroundColor: 'var(--color-background-soft)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          paddingTop: 8,
          flexShrink: 0
        }}>
        <button
          type="button"
          onClick={onToggle}
          style={{
            width: 24,
            height: 24,
            border: 'none',
            backgroundColor: 'transparent',
            cursor: 'pointer',
            fontSize: 14,
            color: 'var(--color-text-2)',
            borderRadius: 4,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
          title={t('report.thumbnail.expand')}>
          <CaretRight size={14} weight="bold" />
        </button>
        <div style={{ fontSize: 10, color: 'var(--color-text-3)', marginTop: 4, writingMode: 'vertical-lr' }}>
          {slideIndex + 1}/{slides.length}
        </div>
      </div>
    )
  }

  return (
    <div
      style={{
        width: 220,
        height: '100%',
        borderRight: '1px solid var(--color-border)',
        backgroundColor: 'var(--color-background-soft)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        flexShrink: 0
      }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 8px',
          borderBottom: '1px solid var(--color-border)'
        }}>
        <span style={{ fontSize: 11, color: 'var(--color-text-3)' }}>{t('report.thumbnail.slides')}</span>
        <button
          type="button"
          onClick={onToggle}
          style={{
            width: 20,
            height: 20,
            border: 'none',
            backgroundColor: 'transparent',
            cursor: 'pointer',
            fontSize: 12,
            color: 'var(--color-text-3)',
            borderRadius: 3,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
          title={t('report.thumbnail.collapse')}>
          <CaretLeft size={12} weight="bold" />
        </button>
      </div>
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          alignItems: 'center'
        }}>
        {slides.map((slide, i) => (
          <ThumbnailSlide
            key={slide.id}
            slide={slide}
            viewportSize={viewportSize}
            viewportRatio={viewportRatio}
            thumbnailWidth={190}
            selected={i === slideIndex}
            index={i}
            onClick={() => goToSlide(i)}
            onContextMenu={(e) => handleContextMenu(e, slide.id, i)}
          />
        ))}
      </div>
      <div style={{ padding: '8px', borderTop: '1px solid var(--color-border)' }}>
        <button
          type="button"
          onClick={createNewSlide}
          style={{
            width: '100%',
            padding: '6px 0',
            border: '1px dashed var(--color-border)',
            borderRadius: 4,
            backgroundColor: 'transparent',
            cursor: 'pointer',
            color: 'var(--color-text-2)',
            fontSize: 13
          }}>
          {t('report.thumbnail.new_slide')}
        </button>
      </div>

      {contextMenu.visible && (
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: contextMenu.x,
            top: contextMenu.y,
            backgroundColor: 'var(--color-background)',
            border: '1px solid var(--color-border)',
            borderRadius: 6,
            boxShadow: '0 12px 28px rgba(0,0,0,0.24)',
            zIndex: 9999,
            padding: '4px 0',
            minWidth: 140
          }}>
          <div
            style={{ padding: '6px 16px', cursor: 'pointer', fontSize: 13, color: 'var(--color-text)' }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--color-list-item-hover)')}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
            onClick={() => handleMenuAction('insertAfter')}>
            {t('report.thumbnail.insert_after')}
          </div>
          <div
            style={{ padding: '6px 16px', cursor: 'pointer', fontSize: 13, color: 'var(--color-text)' }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--color-list-item-hover)')}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
            onClick={() => handleMenuAction('duplicate')}>
            {t('report.thumbnail.duplicate_slide')}
          </div>
          <div style={{ height: 1, backgroundColor: 'var(--color-border)', margin: '4px 0' }} />
          <div
            style={{
              padding: '6px 16px',
              cursor: slides.length <= 1 ? 'not-allowed' : 'pointer',
              fontSize: 13,
              color: slides.length <= 1 ? 'var(--color-text-3)' : 'var(--color-error)'
            }}
            onMouseEnter={(e) => {
              if (slides.length > 1) e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.12)'
            }}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
            onClick={() => {
              if (slides.length > 1) handleMenuAction('delete')
            }}>
            {t('report.thumbnail.delete_slide')}
          </div>
        </div>
      )}
    </div>
  )
}

export default ThumbnailPanel
