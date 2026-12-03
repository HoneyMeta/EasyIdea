/**
 * Top toolbar with undo/redo, zoom, export, property panel toggle
 */
import { ArrowUUpLeft, ArrowUUpRight, List } from '@phosphor-icons/react'
import React from 'react'
import { useTranslation } from 'react-i18next'

import { useEditorStateStore } from '../editorStateStore'
import { useHistorySnapshot } from '../hooks/useHistorySnapshot'
import { useSlideDataStore } from '../slideDataStore'

interface EditorHeaderProps {
  onExport?: () => void
  rightOpen?: boolean
  onToggleRight?: () => void
}

const btnStyle: React.CSSProperties = {
  padding: '6px 14px',
  border: '1px solid var(--color-border)',
  borderRadius: 6,
  backgroundColor: 'var(--color-background)',
  cursor: 'pointer',
  fontSize: 13,
  color: 'var(--color-text)',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  fontWeight: 500
}

const disabledBtnStyle: React.CSSProperties = {
  ...btnStyle,
  opacity: 0.4,
  cursor: 'not-allowed'
}

const activeBtnStyle: React.CSSProperties = {
  ...btnStyle,
  backgroundColor: 'var(--color-primary-mute)',
  border: '1px solid var(--color-primary-soft)',
  color: 'var(--color-primary)'
}

const EditorHeader: React.FC<EditorHeaderProps> = ({ onExport, rightOpen, onToggleRight }) => {
  const { t } = useTranslation()
  const { undo, redo, canUndo, canRedo } = useHistorySnapshot()
  const canvasPercentage = useEditorStateStore((s) => s.canvasPercentage)
  const setCanvasPercentage = useEditorStateStore((s) => s.setCanvasPercentage)
  const slideIndex = useSlideDataStore((s) => s.slideIndex)
  const slideCount = useSlideDataStore((s) => s.slides.length)

  return (
    <div
      style={{
        height: 48,
        borderBottom: '1px solid var(--color-border)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 16px',
        backgroundColor: 'var(--color-background)',
        flexShrink: 0
      }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button
          type="button"
          style={canUndo ? btnStyle : disabledBtnStyle}
          onClick={undo}
          disabled={!canUndo}
          title={t('report.header.undo')}>
          <ArrowUUpLeft size={16} weight="bold" /> {t('report.header.undo')}
        </button>
        <button
          type="button"
          style={canRedo ? btnStyle : disabledBtnStyle}
          onClick={redo}
          disabled={!canRedo}
          title={t('report.header.redo')}>
          <ArrowUUpRight size={16} weight="bold" /> {t('report.header.redo')}
        </button>
        <div style={{ width: 1, height: 20, backgroundColor: 'var(--color-border)', margin: '0 8px' }} />
        <span style={{ fontSize: 13, color: 'var(--color-text-2)', marginLeft: 4 }}>
          {slideIndex + 1} / {slideCount}
        </span>
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button type="button" style={btnStyle} onClick={() => setCanvasPercentage(Math.max(50, canvasPercentage - 10))}>
          -
        </button>
        <span style={{ fontSize: 12, color: 'var(--color-text-2)', minWidth: 40, textAlign: 'center' }}>
          {canvasPercentage}%
        </span>
        <button
          type="button"
          style={btnStyle}
          onClick={() => setCanvasPercentage(Math.min(150, canvasPercentage + 10))}>
          +
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        {onToggleRight && (
          <button
            type="button"
            style={rightOpen ? activeBtnStyle : btnStyle}
            onClick={onToggleRight}
            title={t('report.header.property_panel')}>
            <List size={16} /> {t('report.header.properties')}
          </button>
        )}
        {onExport && (
          <button type="button" style={btnStyle} onClick={onExport}>
            {t('report.header.export_pptx')}
          </button>
        )}
      </div>
    </div>
  )
}

export default EditorHeader
