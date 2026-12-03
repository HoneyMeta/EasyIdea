import { loggerService } from '@logger'
import { CaretDown, CaretRight } from '@phosphor-icons/react'
import {
  normalizeReadingNoteMarkdownForMath,
  renderReadingNoteMarkdownHtml
} from '@renderer/components/Notes/readingNoteMarkdown'
import RichEditor from '@renderer/components/RichEditor'
import type { ReadingNoteBlockLink, ReadingNoteEditorMode } from '@renderer/types/readingNote'
import { Empty } from 'antd'
import type { TFunction } from 'i18next'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const logger = loggerService.withContext('AffineNoteEditor')

type SourcePanelPlacement = 'hidden' | 'top' | 'side'

export interface AffineNoteEditorProps {
  editorKey?: string
  noteId?: string
  title?: string
  markdown: string
  snapshotJson?: string | null
  blockLinks?: ReadingNoteBlockLink[]
  readonly?: boolean
  mode?: ReadingNoteEditorMode
  sourcePanelPlacement?: SourcePanelPlacement
  placeholder?: string
  emptyDescription?: string
  imageAssetDirectory?: string
  onChange?: (markdown: string, affineSnapshotJson: string) => void
  onSnapshotChange?: (snapshotJson: string, markdown: string) => void
  onModeChange?: (mode: ReadingNoteEditorMode) => void
  onNavigateBlock?: (link: ReadingNoteBlockLink) => void
  onSelectionMenuAction?: (action: 'add-to-chat', text: string) => void
}

interface NoteSnapshotPayload {
  provider: 'easyidea-tiptap-note'
  version: 1
  markdown: string
  mode: ReadingNoteEditorMode
  updatedAt: string
}

function normalizeEditorMode(mode?: ReadingNoteEditorMode | null): ReadingNoteEditorMode {
  return mode === 'edgeless' ? 'edgeless' : 'page'
}

function buildEditorSnapshot(markdown: string, mode: ReadingNoteEditorMode): string {
  const snapshot: NoteSnapshotPayload = {
    provider: 'easyidea-tiptap-note',
    version: 1,
    markdown,
    mode,
    updatedAt: new Date().toISOString()
  }
  return JSON.stringify(snapshot)
}

function extractModeFromSnapshot(snapshotJson?: string | null): ReadingNoteEditorMode | null {
  if (!snapshotJson) {
    return null
  }
  try {
    const snapshot = JSON.parse(snapshotJson)
    return normalizeEditorMode(snapshot?.mode || snapshot?.blocksuite?.json?.mode)
  } catch (error) {
    logger.warn('Failed to parse note editor snapshot mode', {
      error: error instanceof Error ? error.message : String(error)
    })
    return null
  }
}

function renderSourceBlockList(
  t: TFunction,
  blockLinks: ReadingNoteBlockLink[],
  onNavigateBlock?: (link: ReadingNoteBlockLink) => void,
  inline = false,
  collapsed = false,
  onToggle?: () => void
) {
  if (!blockLinks.length) {
    return null
  }

  return (
    <SourceBlockList data-inline={inline ? 'true' : undefined} data-collapsed={collapsed ? 'true' : undefined}>
      <SourcePanelToggle type="button" onClick={onToggle}>
        {collapsed ? <CaretRight size={14} /> : <CaretDown size={14} />}
        <span>{inline ? t('affineNote.sourceSnippet') : t('affineNote.sourceOriginal')}</span>
        <SourcePanelCount>{t('affineNote.sourceCount', { num: blockLinks.length })}</SourcePanelCount>
      </SourcePanelToggle>
      {collapsed ? null : (
        <SourceBlockItems>
          {blockLinks.map((link, index) => (
            <SourceBlockButton
              key={`${link.referenceId}:${link.blockId}:${index}`}
              type="button"
              onClick={() => onNavigateBlock?.(link)}>
              <SourceBlockMeta>
                {t('affineNote.sourceSnippetIndex', { num: index + 1 })}
                {link.pageNumber ? ` · P${link.pageNumber}` : ''}
                {link.sectionTitle ? ` · ${link.sectionTitle}` : ''}
              </SourceBlockMeta>
              <SourceBlockText
                dangerouslySetInnerHTML={{
                  __html: renderReadingNoteMarkdownHtml(link.text || t('affineNote.locateInPdf'))
                }}
              />
            </SourceBlockButton>
          ))}
        </SourceBlockItems>
      )}
    </SourceBlockList>
  )
}

export default function AffineNoteEditor({
  editorKey,
  noteId,
  markdown,
  snapshotJson,
  blockLinks = [],
  readonly = false,
  mode,
  sourcePanelPlacement = 'top',
  placeholder,
  emptyDescription,
  imageAssetDirectory,
  onChange,
  onSnapshotChange,
  onNavigateBlock,
  onSelectionMenuAction
}: AffineNoteEditorProps) {
  const { t } = useTranslation()
  const resolvedPlaceholder = placeholder ?? t('affineNote.placeholder')
  const resolvedEmptyDescription = emptyDescription ?? t('affineNote.emptyDescription')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [selectionMenu, setSelectionMenu] = useState<{ text: string; x: number; y: number } | null>(null)
  const [sourceCollapsed, setSourceCollapsed] = useState(false)
  const effectiveMode = useMemo(
    () => normalizeEditorMode(mode || extractModeFromSnapshot(snapshotJson) || 'page'),
    [mode, snapshotJson]
  )
  const editorMarkdown = useMemo(() => normalizeReadingNoteMarkdownForMath(markdown || ''), [markdown])
  const showSourcePanel = sourcePanelPlacement !== 'hidden' && blockLinks.length > 0

  useEffect(() => {
    setSelectionMenu(null)
  }, [markdown])

  useEffect(() => {
    setSourceCollapsed(false)
  }, [editorKey, noteId])

  const emitChange = useCallback(
    (nextMarkdown: string, nextMode: ReadingNoteEditorMode = effectiveMode) => {
      const snapshot = buildEditorSnapshot(nextMarkdown, nextMode)
      onChange?.(nextMarkdown, snapshot)
      onSnapshotChange?.(snapshot, nextMarkdown)
    },
    [effectiveMode, onChange, onSnapshotChange]
  )

  const showSelectionMenu = useCallback((event?: ReactMouseEvent<HTMLElement>) => {
    const selection = window.getSelection()
    const selectedText = String(selection?.toString() || '').trim()
    if (!selectedText) {
      setSelectionMenu(null)
      return
    }
    const range = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null
    const x = event?.clientX || (range ? range.left : 0)
    const y = event?.clientY || (range ? range.bottom + 8 : 0)
    setSelectionMenu({
      text: selectedText,
      x: Math.max(12, x),
      y: Math.max(12, y)
    })
  }, [])

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const selection = window.getSelection()
      const selectedText = String(selection?.toString() || '').trim()
      if (!selectedText) {
        setSelectionMenu(null)
        return
      }
      event.preventDefault()
      showSelectionMenu(event)
    },
    [showSelectionMenu]
  )

  if (!markdown && readonly && sourcePanelPlacement === 'hidden') {
    return (
      <EditorEmptyState>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={resolvedEmptyDescription} />
      </EditorEmptyState>
    )
  }

  const sourcePanel = showSourcePanel
    ? renderSourceBlockList(t, blockLinks, onNavigateBlock, sourcePanelPlacement === 'top', sourceCollapsed, () =>
        setSourceCollapsed((current) => !current)
      )
    : null
  const editorBody = (
    <EditorMain>
      <RichEditorWrap data-readonly={readonly ? 'true' : 'false'}>
        <RichEditor
          key={editorKey || noteId || (readonly ? 'readonly' : 'editable')}
          initialContent={editorMarkdown}
          placeholder={resolvedPlaceholder}
          editable={!readonly}
          showToolbar={!readonly}
          isMarkdown
          isFullWidth
          imageAssetDirectory={imageAssetDirectory}
          imageAssetNoteId={noteId}
          onMarkdownChange={(nextMarkdown) => emitChange(nextMarkdown)}
        />
      </RichEditorWrap>
    </EditorMain>
  )

  return (
    <EditorShell
      ref={containerRef}
      data-source-placement={sourcePanelPlacement}
      onMouseUp={() => showSelectionMenu()}
      onClick={() => setSelectionMenu(null)}
      onContextMenu={handleContextMenu}>
      {sourcePanelPlacement === 'top' ? sourcePanel : null}
      {sourcePanelPlacement === 'side' ? (
        <SideLayout>
          <SideEditor>{editorBody}</SideEditor>
          <SideSource>{sourcePanel}</SideSource>
        </SideLayout>
      ) : (
        editorBody
      )}
      {selectionMenu && onSelectionMenuAction ? (
        <NoteSelectionMenu
          style={{ left: selectionMenu.x, top: selectionMenu.y }}
          onMouseDown={(event) => event.preventDefault()}>
          <NoteSelectionMenuButton
            type="button"
            onClick={() => {
              onSelectionMenuAction?.('add-to-chat', selectionMenu.text)
              setSelectionMenu(null)
              window.getSelection()?.removeAllRanges()
            }}>
            {t('affineNote.addToChat')}
          </NoteSelectionMenuButton>
        </NoteSelectionMenu>
      ) : null}
    </EditorShell>
  )
}

const EditorShell = styled.div`
  position: relative; display: flex; flex: 1; min-width: 0; min-height: 0;
  flex-direction: column; overflow: hidden; background: var(--color-background);
`

const EditorMain = styled.div`
  display: flex; flex: 1; min-width: 0; min-height: 0; flex-direction: column;
`

const SideLayout = styled.div`
  display: grid; flex: 1; min-height: 0;
  grid-template-columns: minmax(0, 1fr) minmax(220px, 28%); overflow: hidden;
`

const SideEditor = styled.div`
  display: flex; min-width: 0; min-height: 0;
`

const SideSource = styled.aside`
  display: flex; min-width: 0; min-height: 0;
  border-left: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  overflow: hidden;
`

const SourceBlockList = styled.div`
  display: flex; width: 100%; min-height: 0; flex-direction: column;
  gap: 8px; padding: 10px 14px 12px; overflow: auto;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  background: color-mix(in srgb, var(--color-background-soft) 96%, var(--color-primary) 4%);

  &[data-inline='true'] {
    max-height: 220px; flex: 0 0 auto; padding: 10px 40px 8px;
    border-bottom: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
    background: color-mix(in srgb, var(--color-background) 96%, var(--color-primary) 4%);
  }

  &[data-collapsed='true'] { max-height: none; padding-bottom: 10px; }
`

const SourcePanelToggle = styled.button`
  display: inline-flex; width: fit-content; max-width: 100%; align-items: center;
  gap: 6px; padding: 4px 6px; border: 0; border-radius: 6px; background: transparent;
  color: var(--color-text); font-size: 12px; font-weight: 700; cursor: pointer;

  span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  &:hover { background: color-mix(in srgb, var(--color-background-soft) 84%, var(--color-border) 16%); }
`

const SourcePanelCount = styled.em`
  flex: 0 0 auto; color: var(--color-text-3); font-size: 11px; font-style: normal; font-weight: 600;
`

const SourceBlockItems = styled.div`
  display: flex; min-height: 0; flex-direction: column; gap: 8px;
`

const SourceBlockButton = styled.button`
  display: flex; flex-direction: column; gap: 5px; width: 100%; padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 84%, var(--color-primary) 16%);
  border-radius: 8px; background: var(--color-background);
  color: var(--color-text); text-align: left; cursor: pointer;

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 46%, var(--color-border) 54%);
    background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary) 12%);
  }
`

const SourceBlockMeta = styled.div`
  font-size: 11px; font-weight: 700; color: var(--color-primary);
`

const SourceBlockText = styled.div`
  display: block; max-height: 96px; overflow: hidden;
  font-size: 12px; line-height: 1.6; color: var(--color-text-2);

  p { margin: 0 0 4px; }

  p:last-child { margin-bottom: 0; }

  .katex-display { max-width: 100%; overflow-x: auto; overflow-y: hidden; }

  code {
    padding: 1px 4px; border-radius: 4px;
    background: color-mix(in srgb, var(--color-background-soft) 72%, var(--color-border) 28%);
  }
`

const RichEditorWrap = styled.div`
  display: flex; flex: 1; min-height: 0; flex-direction: column; overflow: hidden;

  .rich-editor-wrapper { height: 100%; min-height: 0; }

  &[data-readonly='true'] {
    .ProseMirror { cursor: text; }
  }
`

const NoteSelectionMenu = styled.div`
  position: fixed; z-index: 1050; display: inline-flex; gap: 6px; padding: 6px;
  border: 1px solid color-mix(in srgb, var(--color-border) 78%, var(--color-primary) 22%);
  border-radius: 999px; background: var(--color-background); box-shadow: 0 12px 28px rgba(15, 23, 42, 0.18);
`

const NoteSelectionMenuButton = styled.button`
  padding: 7px 12px;
  border: 1px solid color-mix(in srgb, var(--color-border) 76%, var(--color-primary) 24%);
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary) 12%);
  color: var(--color-text); font-size: 12px; font-weight: 600; cursor: pointer;

  &:hover { background: color-mix(in srgb, var(--color-background-soft) 72%, var(--color-primary) 28%); }
`

const EditorEmptyState = styled.div`
  display: flex; flex: 1; min-height: 260px; align-items: center; justify-content: center;
`
