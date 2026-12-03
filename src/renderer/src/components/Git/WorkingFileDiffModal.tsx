import { RangeSetBuilder } from '@codemirror/state'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import { ArrowDown, ArrowUp } from '@phosphor-icons/react'
import { dispatchWorkingFileDiffSaved } from '@renderer/pages/project/shared/workingFileDiffEvents'
import CodeMirror, { type Extension } from '@uiw/react-codemirror'
import { Button, Modal, Spin, Tooltip } from 'antd'
import { diffLines } from 'diff'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'

interface WorkingFileDiffProps {
  repoRoot: string
  relPath: string
  absolutePath: string
  fileName: string
  untracked: boolean
  onChanged?: () => void
}

interface EditorDiffState {
  addedLines: Set<number>
  changedLeftLines: Set<number>
  changedRightLines: Set<number>
  deletedLines: Set<number>
  changeBlocks: DiffChangeBlock[]
  addedCount: number
  changedCount: number
  deletedCount: number
}

interface DiffChangeBlock {
  leftLine: number
  rightLine: number
}

const EMPTY_DIFF_STATE: EditorDiffState = {
  addedLines: new Set(),
  changedLeftLines: new Set(),
  changedRightLines: new Set(),
  deletedLines: new Set(),
  changeBlocks: [],
  addedCount: 0,
  changedCount: 0,
  deletedCount: 0
}

const DIFF_HIGHLIGHT_MAX_CHARS = 320_000
const DIFF_HIGHLIGHT_MAX_LINES = 8000

function splitPartLines(value: string): string[] {
  const lines = value.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

function countLinesFast(value: string): number {
  if (!value) {
    return 0
  }
  let count = 1
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) === 10) {
      count += 1
    }
  }
  return count
}

function shouldBuildInlineDiff(leftContent: string, rightContent: string): boolean {
  if (leftContent.length + rightContent.length > DIFF_HIGHLIGHT_MAX_CHARS) {
    return false
  }
  return countLinesFast(leftContent) + countLinesFast(rightContent) <= DIFF_HIGHLIGHT_MAX_LINES
}

function scrollEditorToLine(view: EditorView | null, lineNumber: number): void {
  if (!view || view.state.doc.lines <= 0) {
    return
  }

  const targetLineNumber = Math.min(Math.max(1, lineNumber), view.state.doc.lines)
  const targetLine = view.state.doc.line(targetLineNumber)
  view.dispatch({
    effects: EditorView.scrollIntoView(targetLine.from, { y: 'center' })
  })
}

function buildEditorDiffState(leftContent: string, rightContent: string): EditorDiffState {
  const parts = diffLines(leftContent ?? '', rightContent ?? '')
  const addedLines = new Set<number>()
  const changedLeftLines = new Set<number>()
  const changedRightLines = new Set<number>()
  const deletedLines = new Set<number>()
  const changeBlocks: DiffChangeBlock[] = []
  let addedCount = 0
  let changedCount = 0
  let deletedCount = 0
  let leftLine = 1
  let rightLine = 1
  let index = 0

  while (index < parts.length) {
    const part = parts[index]
    if (!part.added && !part.removed) {
      const count = splitPartLines(part.value).length
      leftLine += count
      rightLine += count
      index += 1
      continue
    }

    const blockLeftLine = leftLine
    const blockRightLine = rightLine
    const removedLines = part.removed ? splitPartLines(part.value) : []
    let addedPartLines: string[] = []
    if (part.removed && parts[index + 1]?.added) {
      addedPartLines = splitPartLines(parts[index + 1].value)
      index += 2
    } else if (part.added) {
      addedPartLines = splitPartLines(part.value)
      index += 1
    } else {
      index += 1
    }

    if (removedLines.length > 0 || addedPartLines.length > 0) {
      changeBlocks.push({
        leftLine: blockLeftLine,
        rightLine: blockRightLine
      })
    }

    const pairCount = Math.max(removedLines.length, addedPartLines.length)
    for (let offset = 0; offset < pairCount; offset += 1) {
      const hasRemoved = offset < removedLines.length
      const hasAdded = offset < addedPartLines.length
      if (hasRemoved && hasAdded) {
        changedLeftLines.add(leftLine)
        changedRightLines.add(rightLine)
        changedCount += 1
        leftLine += 1
        rightLine += 1
        continue
      }
      if (hasRemoved) {
        deletedLines.add(leftLine)
        deletedCount += 1
        leftLine += 1
        continue
      }
      if (hasAdded) {
        addedLines.add(rightLine)
        addedCount += 1
        rightLine += 1
      }
    }
  }

  return {
    addedLines,
    changedLeftLines,
    changedRightLines,
    deletedLines,
    changeBlocks,
    addedCount,
    changedCount,
    deletedCount
  }
}

const diffDecorationTheme = EditorView.theme({
  '& .cm-working-diff-added-line': {
    background: 'rgba(26, 156, 107, 0.12)',
    borderLeft: '3px solid rgba(26, 156, 107, 0.72)'
  },
  '& .cm-working-diff-changed-line': {
    background: 'rgba(47, 111, 237, 0.1)',
    borderLeft: '3px solid rgba(47, 111, 237, 0.72)'
  },
  '& .cm-working-diff-deleted-line': {
    background: 'rgba(192, 57, 43, 0.1)',
    borderLeft: '3px solid rgba(192, 57, 43, 0.72)',
    textDecoration: 'line-through'
  },
  '& .cm-working-diff-active-line': {
    boxShadow: 'inset 0 0 0 1px rgba(245, 158, 11, 0.95), inset 4px 0 0 rgba(245, 158, 11, 0.95)'
  },
  '& .cm-line': {
    paddingLeft: '6px'
  }
})

const addedLineDecoration = Decoration.line({ class: 'cm-working-diff-added-line' })
const changedLineDecoration = Decoration.line({ class: 'cm-working-diff-changed-line' })
const deletedLineDecoration = Decoration.line({ class: 'cm-working-diff-deleted-line' })
const activeChangeDecoration = Decoration.line({ class: 'cm-working-diff-active-line' })

function createLineDecorationExtension(lines: {
  added?: Set<number>
  changed?: Set<number>
  deleted?: Set<number>
  active?: number
}): Extension {
  return EditorView.decorations.compute(['doc'], (state) => {
    const builder = new RangeSetBuilder<Decoration>()
    const entries: Array<{ from: number; decoration: Decoration; rank: number }> = []

    for (const lineNumber of lines.deleted ?? []) {
      if (lineNumber >= 1 && lineNumber <= state.doc.lines) {
        entries.push({ from: state.doc.line(lineNumber).from, decoration: deletedLineDecoration, rank: 1 })
      }
    }
    for (const lineNumber of lines.changed ?? []) {
      if (lineNumber >= 1 && lineNumber <= state.doc.lines) {
        entries.push({ from: state.doc.line(lineNumber).from, decoration: changedLineDecoration, rank: 2 })
      }
    }
    for (const lineNumber of lines.added ?? []) {
      if (lineNumber >= 1 && lineNumber <= state.doc.lines) {
        entries.push({ from: state.doc.line(lineNumber).from, decoration: addedLineDecoration, rank: 3 })
      }
    }
    if (lines.active && lines.active >= 1 && lines.active <= state.doc.lines) {
      entries.push({ from: state.doc.line(lines.active).from, decoration: activeChangeDecoration, rank: 4 })
    }

    entries.sort((left, right) => left.from - right.from || left.rank - right.rank)
    for (const entry of entries) {
      builder.add(entry.from, entry.from, entry.decoration)
    }

    return builder.finish()
  })
}

/**
 * IntelliJ style working tree diff viewer:
 * left = HEAD (read-only), right = Local (editable, Ctrl+S saves).
 */
const WorkingFileDiff: FC<WorkingFileDiffProps> = ({
  repoRoot,
  relPath,
  absolutePath,
  fileName,
  untracked,
  onChanged
}) => {
  const localContentRef = useRef('')
  const leftEditorViewRef = useRef<EditorView | null>(null)
  const rightEditorViewRef = useRef<EditorView | null>(null)
  const [loading, setLoading] = useState(true)
  const [baseContent, setBaseContent] = useState('')
  const [localContent, setLocalContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [diffState, setDiffState] = useState<EditorDiffState>(EMPTY_DIFF_STATE)
  const [diffPending, setDiffPending] = useState(false)
  const [activeChangeIndex, setActiveChangeIndex] = useState(0)
  const dirty = localContent !== savedContent
  const diffHighlightEnabled = useMemo(
    () => shouldBuildInlineDiff(baseContent, localContent),
    [baseContent, localContent]
  )
  const changeBlockCount = diffState.changeBlocks.length
  const visibleChangeIndex = changeBlockCount > 0 ? Math.min(activeChangeIndex, changeBlockCount - 1) : 0
  const activeChangeBlock = diffState.changeBlocks[visibleChangeIndex] ?? null
  const leftDecorations = useMemo(
    () => [
      diffDecorationTheme,
      createLineDecorationExtension({
        changed: diffState.changedLeftLines,
        deleted: diffState.deletedLines,
        active: activeChangeBlock?.leftLine
      })
    ],
    [activeChangeBlock?.leftLine, diffState.changedLeftLines, diffState.deletedLines]
  )
  const rightDecorations = useMemo(
    () => [
      diffDecorationTheme,
      createLineDecorationExtension({
        added: diffState.addedLines,
        changed: diffState.changedRightLines,
        active: activeChangeBlock?.rightLine
      })
    ],
    [activeChangeBlock?.rightLine, diffState.addedLines, diffState.changedRightLines]
  )

  useEffect(() => {
    if (loading || loadError) {
      setDiffPending(false)
      setDiffState(EMPTY_DIFF_STATE)
      return
    }

    if (!diffHighlightEnabled) {
      setDiffPending(false)
      setDiffState(EMPTY_DIFF_STATE)
      return
    }

    let cancelled = false
    setDiffPending(true)
    const timer = window.setTimeout(() => {
      const nextDiffState = buildEditorDiffState(baseContent, localContent)
      if (!cancelled) {
        setDiffState(nextDiffState)
        setDiffPending(false)
      }
    }, 80)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [baseContent, diffHighlightEnabled, loadError, loading, localContent])

  useEffect(() => {
    setActiveChangeIndex((index) => {
      if (diffState.changeBlocks.length === 0) {
        return 0
      }
      return Math.min(index, diffState.changeBlocks.length - 1)
    })
  }, [diffState.changeBlocks.length])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setLoadError(null)
      try {
        const [base, local] = await Promise.all([
          untracked ? Promise.resolve('') : window.api.git.getFileAtRef(repoRoot, 'HEAD', relPath),
          window.api.fs.readText(absolutePath).catch(() => '')
        ])
        if (!cancelled) {
          const nextLocal = local ?? ''
          setBaseContent(base ?? '')
          setLocalContent(nextLocal)
          setSavedContent(nextLocal)
          localContentRef.current = nextLocal
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [absolutePath, relPath, repoRoot, untracked])

  const handleSave = useCallback(
    async (content = localContentRef.current): Promise<boolean> => {
      if (saving) {
        return false
      }

      setSaving(true)
      try {
        await window.api.file.write(absolutePath, content)
        const stat = await window.api.file.statExternal(absolutePath).catch(() => null)
        const mtimeMs = stat?.exists && !stat.isDirectory ? stat.mtimeMs : undefined
        const size = stat?.exists && !stat.isDirectory ? stat.size : undefined
        setLocalContent(content)
        setSavedContent(content)
        localContentRef.current = content
        dispatchWorkingFileDiffSaved({
          content,
          filePath: absolutePath,
          mtimeMs,
          size
        })
        window.toast?.success?.(`已保存 ${fileName}`)
        onChanged?.()
        return true
      } catch (error) {
        window.toast?.error?.(error instanceof Error ? error.message : String(error))
        return false
      } finally {
        setSaving(false)
      }
    },
    [absolutePath, fileName, onChanged, saving]
  )

  const rightExtensions = useMemo(
    () => [
      ...rightDecorations,
      keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: (view) => {
            void handleSave(view.state.doc.toString())
            return true
          }
        }
      ])
    ],
    [handleSave, rightDecorations]
  )

  const handleLocalContentChange = useCallback((value: string) => {
    localContentRef.current = value
    setLocalContent(value)
  }, [])

  const revealChangeBlock = useCallback(
    (index: number) => {
      const count = diffState.changeBlocks.length
      if (count === 0) {
        return
      }

      const nextIndex = (index + count) % count
      const block = diffState.changeBlocks[nextIndex]
      setActiveChangeIndex(nextIndex)
      window.requestAnimationFrame(() => {
        scrollEditorToLine(leftEditorViewRef.current, block.leftLine)
        scrollEditorToLine(rightEditorViewRef.current, block.rightLine)
      })
    },
    [diffState.changeBlocks]
  )

  const localSaveStateText = dirty ? 'Local 未保存' : 'Local 已保存'
  const diffStatusText = !diffHighlightEnabled
    ? `大文件快速模式 · ${localSaveStateText}`
    : diffPending
      ? '正在计算差异...'
      : localSaveStateText
  const diffNavigationText = changeBlockCount > 0 ? `${visibleChangeIndex + 1}/${changeBlockCount}` : '0/0'

  if (loading) {
    return <Spin style={{ margin: '48px auto', display: 'block' }} />
  }

  if (loadError) {
    return <ErrorState>{loadError}</ErrorState>
  }

  return (
    <DiffContent>
      <ToolBar>
        <DiffSummary>
          <DiffStat $tone="added">+{diffState.addedCount}</DiffStat>
          <DiffStat $tone="changed">~{diffState.changedCount}</DiffStat>
          <DiffStat $tone="deleted">-{diffState.deletedCount}</DiffStat>
          <SaveState>{diffStatusText}</SaveState>
        </DiffSummary>
        <ToolActions>
          <DiffNavigator>
            <Tooltip title="上一处差异">
              <Button
                size="small"
                icon={<ArrowUp size={13} />}
                disabled={diffPending || changeBlockCount === 0}
                onClick={() => revealChangeBlock(visibleChangeIndex - 1)}>
                上一处
              </Button>
            </Tooltip>
            <DiffPosition>{diffNavigationText}</DiffPosition>
            <Tooltip title="下一处差异">
              <Button
                size="small"
                icon={<ArrowDown size={13} />}
                disabled={diffPending || changeBlockCount === 0}
                onClick={() => revealChangeBlock(visibleChangeIndex + 1)}>
                下一处
              </Button>
            </Tooltip>
          </DiffNavigator>
          <Tooltip title="也可以在 Local 编辑器中按 Ctrl+S 保存">
            <Button
              size="small"
              type="primary"
              loading={saving}
              disabled={!dirty}
              onClick={() => void handleSave(localContentRef.current)}>
              保存
            </Button>
          </Tooltip>
        </ToolActions>
      </ToolBar>
      <DiffFrame>
        <HeaderRow>
          <PaneTitle>{untracked ? '（新文件，无历史版本）' : '上次提交 (HEAD)'}</PaneTitle>
          <PaneTitle $accent>
            本地 (Local)
            <PaneHint>可编辑，Ctrl+S 保存</PaneHint>
          </PaneTitle>
        </HeaderRow>
        <EditorGrid>
          <EditorPane>
            <CodeMirror
              value={baseContent}
              editable={false}
              readOnly
              height="100%"
              style={{ height: '100%', minHeight: 0 }}
              basicSetup={{ lineNumbers: true, foldGutter: false, searchKeymap: false }}
              extensions={leftDecorations}
              onCreateEditor={(view) => {
                leftEditorViewRef.current = view
              }}
            />
          </EditorPane>
          <EditorPane $active>
            <CodeMirror
              value={localContent}
              height="100%"
              style={{ height: '100%', minHeight: 0 }}
              basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true, searchKeymap: false }}
              extensions={rightExtensions}
              onCreateEditor={(view) => {
                rightEditorViewRef.current = view
              }}
              onChange={handleLocalContentChange}
            />
          </EditorPane>
        </EditorGrid>
      </DiffFrame>
    </DiffContent>
  )
}

const DiffContent = styled.div`
  height: min(660px, calc(100vh - 260px)); min-height: 0;
  display: flex; flex-direction: column; overflow: hidden;
`

const ToolBar = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px;
`

const DiffSummary = styled.div`
  display: flex; align-items: center; gap: 6px; min-width: 0;
`

const ToolActions = styled.div`
  display: flex; align-items: center; gap: 8px; flex-shrink: 0;
`

const DiffNavigator = styled.div`
  display: inline-flex; align-items: center; gap: 4px;
`

const DiffPosition = styled.span`
  min-width: 38px; padding: 0 4px; text-align: center; color: var(--color-text-3);
  font-family: var(--code-font-family, monospace); font-size: 12px;
`

const SaveState = styled.span`
  margin-left: 4px; color: var(--color-text-3); font-size: 12px;
`

const DiffStat = styled.span<{ $tone: 'added' | 'changed' | 'deleted' }>`
  min-width: 34px; padding: 2px 7px; border-radius: 6px; text-align: center;
  font-family: var(--code-font-family, monospace); font-size: 12px;
  color: ${(props) => (props.$tone === 'added' ? '#157a53' : props.$tone === 'deleted' ? '#a83226' : '#1f5cc9')};
  background: ${(props) =>
    props.$tone === 'added'
      ? 'rgba(26, 156, 107, 0.1)'
      : props.$tone === 'deleted'
        ? 'rgba(192, 57, 43, 0.1)'
        : 'rgba(47, 111, 237, 0.1)'};
`

const DiffFrame = styled.div`
  border: 1px solid var(--color-border); border-radius: 10px; overflow: hidden;
  font-size: 12.5px; min-height: 0; flex: 1; display: flex; flex-direction: column;
`

const HeaderRow = styled.div`
  display: grid; grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid var(--color-border); background: var(--color-list-item);
`

const PaneTitle = styled.div<{ $accent?: boolean }>`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  min-width: 0; padding: 6px 12px; font-size: 12px; font-weight: 600;
  color: ${(props) => (props.$accent ? 'var(--color-primary)' : 'var(--color-text-2)')};

  &:first-child { border-right: 1px solid var(--color-border); }
`

const PaneHint = styled.span`
  flex-shrink: 0; font-size: 11px; font-weight: 400; color: var(--color-text-3);
`

const EditorGrid = styled.div`
  display: grid; grid-template-columns: 1fr 1fr; min-height: 0; flex: 1;
`

const EditorPane = styled.div<{ $active?: boolean }>`
  min-width: 0; min-height: 0; height: 100%; display: flex; flex-direction: column; overflow: hidden;
  border-right: ${(props) => (props.$active ? 'none' : '1px solid var(--color-border)')};

  > div { min-height: 0; height: 100%; flex: 1; overflow: hidden; }

  .cm-editor { min-height: 0; height: 100%; }

  .cm-scroller { min-height: 0; height: 100%; overflow: auto; }

  .cm-content { min-width: max-content; }
`

const ErrorState = styled.div`
  margin: 24px 0; color: var(--color-error, #c0392b); font-size: 12px;
`

export interface OpenWorkingFileDiffOptions {
  repoRoot: string
  relPath: string
  absolutePath: string
  untracked: boolean
  onChanged?: () => void
}

/** Open working tree diff: HEAD is read-only, Local is editable and supports Ctrl+S. */
export function openWorkingFileDiff(options: OpenWorkingFileDiffOptions): void {
  const fileName = options.relPath.split('/').pop() || options.relPath
  Modal.info({
    title: fileName,
    icon: null,
    width: 'min(1200px, 92vw)',
    style: { top: 20 },
    closable: true,
    okText: '关闭',
    maskClosable: true,
    styles: {
      content: {
        maxHeight: 'calc(100vh - 40px)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      },
      body: {
        minHeight: 0,
        overflow: 'hidden',
        paddingBottom: 0
      }
    },
    content: (
      <WorkingFileDiff
        repoRoot={options.repoRoot}
        relPath={options.relPath}
        absolutePath={options.absolutePath}
        fileName={fileName}
        untracked={options.untracked}
        onChanged={options.onChanged}
      />
    )
  })
}
