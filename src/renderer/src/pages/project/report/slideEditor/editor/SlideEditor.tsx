/**
 * SlideEditor - Main editor component with collapsible panels
 * Left: ThumbnailPanel (collapsible), Center: Canvas + Toolbar, Right: ToolbarPanel (overlay)
 */
import React, { useState } from 'react'

import type { SlideAnnotation } from '../../annotationComponents'
import { useHotkeys } from '../hooks/useHotkeys'
import CanvasToolbar from './CanvasToolbar'
import EditorHeader from './EditorHeader'
import SlideCanvas from './SlideCanvas'
import SpeakerNotesPanel from './SpeakerNotesPanel'
import ThumbnailPanel from './ThumbnailPanel'
import ToolbarPanel from './toolbar/ToolbarPanel'

export interface SlideEditorProps {
  onExport?: () => void
  annotations?: SlideAnnotation[]
  showAnnotations?: boolean
  onAddAnnotation?: (content: string) => void
  onDeleteAnnotation?: (id: string) => void
}

const SlideEditor: React.FC<SlideEditorProps> = ({
  onExport,
  annotations,
  showAnnotations,
  onAddAnnotation,
  onDeleteAnnotation
}) => {
  useHotkeys()
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [rightOpen, setRightOpen] = useState(false)
  const [notesCollapsed, setNotesCollapsed] = useState(true)

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: 'var(--color-background)'
      }}>
      <EditorHeader onExport={onExport} rightOpen={rightOpen} onToggleRight={() => setRightOpen((v) => !v)} />
      <CanvasToolbar />
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>
        <ThumbnailPanel collapsed={leftCollapsed} onToggle={() => setLeftCollapsed((v) => !v)} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <SlideCanvas
            annotations={annotations}
            showAnnotations={showAnnotations}
            onAddAnnotation={onAddAnnotation}
            onDeleteAnnotation={onDeleteAnnotation}
          />
          <SpeakerNotesPanel collapsed={notesCollapsed} onToggle={() => setNotesCollapsed((v) => !v)} />
        </div>
        {rightOpen && (
          <div
            style={{
              position: 'absolute',
              right: 0,
              top: 0,
              bottom: 0,
              zIndex: 10,
              boxShadow: '-6px 0 18px rgba(0,0,0,0.22)'
            }}>
            <ToolbarPanel onClose={() => setRightOpen(false)} />
          </div>
        )}
      </div>
    </div>
  )
}

export default SlideEditor
