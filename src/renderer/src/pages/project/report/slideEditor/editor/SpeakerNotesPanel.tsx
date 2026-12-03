/**
 * Speaker notes panel - editable remark area below the canvas
 */
import { CaretDown, CaretRight } from '@phosphor-icons/react'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useSlideDataStore } from '../slideDataStore'

const SpeakerNotesPanel: React.FC<{ collapsed: boolean; onToggle: () => void }> = ({ collapsed, onToggle }) => {
  const { t } = useTranslation()
  const currentSlide = useSlideDataStore((s) => s.getCurrentSlide())
  const updateSlide = useSlideDataStore((s) => s.updateSlide)
  const slideIndex = useSlideDataStore((s) => s.slideIndex)
  const [localValue, setLocalValue] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Sync local value when slide changes
  useEffect(() => {
    setLocalValue(currentSlide?.remark || '')
  }, [currentSlide?.id, currentSlide?.remark, slideIndex])

  const handleBlur = useCallback(() => {
    if (!currentSlide) return
    if (localValue !== (currentSlide.remark || '')) {
      updateSlide({ remark: localValue }, currentSlide.id)
    }
  }, [localValue, currentSlide, updateSlide])

  if (collapsed) {
    return (
      <div
        style={{
          borderTop: '1px solid var(--color-border)',
          padding: '4px 12px',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          cursor: 'pointer',
          backgroundColor: 'var(--color-background-soft)',
          flexShrink: 0
        }}
        onClick={onToggle}>
        <span style={{ fontSize: 11, color: 'var(--color-text-2)', display: 'flex', alignItems: 'center', gap: 4 }}>
          <CaretRight size={11} weight="bold" /> {t('report.notes.label')}
        </span>
        {currentSlide?.remark && (
          <span
            style={{
              fontSize: 11,
              color: 'var(--color-text-3)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              flex: 1
            }}>
            {currentSlide.remark.substring(0, 60)}...
          </span>
        )}
      </div>
    )
  }

  return (
    <div
      style={{
        borderTop: '1px solid var(--color-border)',
        flexShrink: 0,
        backgroundColor: 'var(--color-background-soft)'
      }}>
      <div
        style={{
          padding: '4px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: 'pointer'
        }}
        onClick={onToggle}>
        <span style={{ fontSize: 11, color: 'var(--color-text-2)', display: 'flex', alignItems: 'center', gap: 4 }}>
          <CaretDown size={11} weight="bold" /> {t('report.notes.label_with_page', { page: slideIndex + 1 })}
        </span>
      </div>
      <div style={{ padding: '0 12px 8px' }}>
        <textarea
          ref={textareaRef}
          style={{
            width: '100%',
            minHeight: 60,
            maxHeight: 120,
            padding: '6px 8px',
            border: '1px solid var(--color-border)',
            borderRadius: 4,
            fontSize: 12,
            lineHeight: 1.5,
            resize: 'vertical',
            outline: 'none',
            fontFamily: 'inherit',
            backgroundColor: 'var(--color-background)',
            color: 'var(--color-text)'
          }}
          placeholder={t('report.notes.placeholder')}
          value={localValue}
          onChange={(e) => setLocalValue(e.target.value)}
          onBlur={handleBlur}
        />
      </div>
    </div>
  )
}

export default SpeakerNotesPanel
