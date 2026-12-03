import {
  CaretDoubleDown,
  CaretUpDown,
  Check,
  CodeBlock,
  Columns,
  Download,
  Eye,
  FileCode,
  Image,
  PlayCircle,
  Square,
  TextAlignJustify,
  TextAlignLeft
} from '@phosphor-icons/react'
import type { ActionTool } from '@renderer/components/ActionTools'
import { byPosition, slot, type ToolId } from '@renderer/components/ActionTools'
import type { ViewMode } from '@renderer/components/CodeBlockView/types'
import { CopyIcon, FilePngIcon, FileSvgIcon, LoadingIcon } from '@renderer/components/Icons'
import type { DiagramPreviewHandle } from '@renderer/components/Preview'
import { useTemporaryValue } from '@renderer/hooks/useTemporaryValue'
import type { ComponentType, ReactNode, RefObject } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** What the toolbar of a code block depends on. */
export interface CodeBlockToolsState {
  viewMode: ViewMode
  /** The language has a diagram preview (Mermaid, PlantUML, SVG, Graphviz). */
  hasPreview: boolean
  previewRef: RefObject<DiagramPreviewHandle | null>
  runnable: boolean
  running: boolean
  expanded: boolean
  /** The block is long enough to fold and folding is on. */
  foldable: boolean
  wrapped: boolean
  /** Wrapping can be switched (setting). */
  wrappable: boolean
  copySource: () => void
  downloadSource: () => void
  setViewMode: (mode: ViewMode) => void
  toggleSplit: () => void
  run: () => void
  toggleFold: () => void
  toggleWrap: () => void
}

const done = <Check className="tool-icon" color="var(--color-status-success)" />

type Icon = ComponentType<{ className?: string }>

/**
 * The tools of a code block's toolbar, left to right. The list is rebuilt after each render in which
 * something it shows changed, so the preview handle is read once the preview has mounted.
 *
 * - copy and download, always; a preview also offers copying its image and downloading SVG or PNG;
 * - view source / preview to switch between the preview and the source, except in split view, and the
 *   split view toggle, for preview languages;
 * - run, for runnable code; fold and wrap, outside the preview.
 *
 * Copy and copy image show a check for two seconds after a click.
 */
export function useCodeBlockTools(state: CodeBlockToolsState): ActionTool[] {
  const { t } = useTranslation()
  const [copied, flashCopied] = useTemporaryValue(false)
  const [imageCopied, flashImageCopied] = useTemporaryValue(false)
  const [toolbar, setToolbar] = useState<ActionTool[]>([])

  const {
    viewMode,
    hasPreview,
    previewRef,
    runnable,
    running,
    expanded,
    foldable,
    wrapped,
    wrappable,
    copySource,
    downloadSource,
    setViewMode,
    toggleSplit,
    run,
    toggleFold,
    toggleWrap
  } = state

  useEffect(() => {
    const inSource = viewMode === 'source'
    const previewOnly = hasPreview && viewMode === 'special'
    const preview = hasPreview && !inSource ? previewRef.current : null
    const list: ActionTool[] = []

    /** A tool in its slot, labelled with the translation of `labelKey`. */
    const entry = (id: ToolId, labelKey: string | null, icon: ReactNode, onClick?: () => unknown): ActionTool => ({
      ...slot(id),
      icon,
      tooltip: labelKey === null ? undefined : t(labelKey),
      onClick: onClick && (() => void onClick())
    })
    const flashing = (action: () => unknown, flash: (on: boolean) => void) => () => {
      try {
        action()
        flash(true)
      } catch (failure) {
        flash(false)
        throw failure
      }
    }
    const icon = (Icon: Icon) => <Icon className="tool-icon" />

    list.push(
      entry(
        'copy',
        'code_block.copy.source',
        copied ? done : <CopyIcon className="tool-icon" />,
        flashing(copySource, flashCopied)
      )
    )
    if (preview) {
      const copyImage = flashing(() => previewRef.current?.copy(), flashImageCopied)
      list.push(entry('copy-image', 'preview.copy.image', imageCopied ? done : icon(Image), copyImage))
      list.push({
        ...entry('download', null, icon(Download)),
        children: [
          entry('download', 'code_block.download.source', <FileCode size="1rem" />, downloadSource),
          entry('download-svg', 'code_block.download.svg', <FileSvgIcon size="1rem" className="lucide" />, () =>
            previewRef.current?.download('svg')
          ),
          entry('download-png', 'code_block.download.png', <FilePngIcon size="1rem" className="lucide" />, () =>
            previewRef.current?.download('png')
          )
        ]
      })
    } else {
      list.push(entry('download', 'code_block.download.source', icon(Download), downloadSource))
    }

    if (hasPreview && viewMode !== 'split') {
      const turn = () => setViewMode(inSource ? 'special' : 'source')
      if (inSource) list.push(entry('view-source', 'preview.label', icon(Eye), turn))
      else list.push(entry('view-source', 'preview.source', icon(CodeBlock), turn))
    }
    if (hasPreview) {
      const split = viewMode === 'split'
      list.push(
        entry(
          'split-view',
          split ? 'code_block.split.restore' : 'code_block.split.label',
          icon(split ? Square : Columns),
          toggleSplit
        )
      )
    }
    if (runnable) {
      list.push(entry('run', 'code_block.run', icon(running ? LoadingIcon : PlayCircle), () => !running && run()))
    }
    if (!previewOnly) {
      const fold = entry(
        'expand',
        expanded ? 'code_block.collapse' : 'code_block.expand',
        icon(expanded ? CaretDoubleDown : CaretUpDown),
        toggleFold
      )
      const wrap = entry(
        'wrap',
        wrapped ? 'code_block.wrap.off' : 'code_block.wrap.on',
        icon(wrapped ? TextAlignLeft : TextAlignJustify),
        toggleWrap
      )
      list.push({ ...fold, visible: () => foldable }, { ...wrap, visible: () => wrappable })
    }

    setToolbar(byPosition(list))
  }, [
    t,
    viewMode,
    hasPreview,
    previewRef,
    runnable,
    running,
    expanded,
    foldable,
    wrapped,
    wrappable,
    copySource,
    downloadSource,
    setViewMode,
    toggleSplit,
    run,
    toggleFold,
    toggleWrap,
    copied,
    imageCopied,
    flashCopied,
    flashImageCopied
  ])

  return toolbar
}
