import { loggerService } from '@logger'
import CodeEditor from '@renderer/components/CodeEditor'
import { CodeToolbar, useCodeBlockTools } from '@renderer/components/CodeToolbar'
import CodeViewer from '@renderer/components/CodeViewer'
import ImageViewer from '@renderer/components/ImageViewer'
import type { DiagramPreviewHandle } from '@renderer/components/Preview'
import { MAX_COLLAPSED_CODE_HEIGHT } from '@renderer/config/constant'
import { useSettings } from '@renderer/hooks/useSettings'
import { pyodideService } from '@renderer/services/PyodideService'
import { getExtensionByLanguage } from '@renderer/utils/code-language'
import { extractHtmlTitle, getFileNameFromHtmlTitle } from '@renderer/utils/formats'
import { Flex } from 'antd'
import dayjs from 'dayjs'
import { memo, startTransition, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { css } from 'styled-components'

import { fixMermaidSource } from './mermaidSource'
import { previewFor } from './previewKinds'
import type { ViewMode } from './types'

const logger = loggerService.withContext('CodeBlockView')

const COLLAPSED_HEIGHT = `${MAX_COLLAPSED_CODE_HEIGHT}px`

/** The block may still be streaming in: the editor updates in place instead of replacing its text. */
const STREAMED = { stream: true }

interface CodeBlockViewProps {
  /** The code of the block. */
  children: string
  language: string
  /** Shows the preview's pan/zoom pad even when the setting is off. */
  forceCodeImageTools?: boolean
}

interface RunResult {
  text: string
  image?: string
}

/**
 * The view mode with the mode to go back to when split view is left: split view remembers whether it was
 * entered from the source or from the preview.
 */
function useViewMode() {
  const [state, setState] = useState<{ mode: ViewMode; beforeSplit: ViewMode }>({
    mode: 'special',
    beforeSplit: 'special'
  })
  const setMode = useCallback(
    (mode: ViewMode) => setState(({ beforeSplit }) => ({ mode, beforeSplit: mode === 'split' ? beforeSplit : mode })),
    []
  )
  const toggleSplit = useCallback(
    () =>
      setState(({ mode, beforeSplit }) =>
        mode === 'split' ? { mode: beforeSplit, beforeSplit } : { mode: 'split', beforeSplit: mode }
      ),
    []
  )
  return { mode: state.mode, setMode, toggleSplit }
}

/**
 * A user's toggle on top of a setting: it starts from `initial` and starts over whenever `initial` changes.
 */
function useResettingToggle(initial: boolean) {
  const [value, setValue] = useState(initial)
  useEffect(() => setValue(initial), [initial])
  const toggle = useCallback(() => setValue((now) => !now), [])
  return [value, setValue, toggle] as const
}

/**
 * A fenced code block of a chat answer or another markdown view.
 *
 * Diagram languages (see previewKinds.ts) open on their preview; the toolbar switches to the source or to
 * both side by side. The source is read-only: highlighted, or in the code editor when that setting is on
 * (nothing would keep an edit). A header line names the language, except over a preview alone. Python can be run in the
 * browser (Pyodide) when code execution is on; its output appears below the block.
 */
export const CodeBlockView = memo(function CodeBlockView({
  children: code,
  language,
  forceCodeImageTools = false
}: CodeBlockViewProps) {
  const { t } = useTranslation()
  const settings = useSettings()
  const { codeCollapsible, codeWrappable } = settings
  const inEditor = settings.codeEditor.enabled
  const { mode, setMode, toggleSplit } = useViewMode()

  const Preview = previewFor(language)
  const previewOnly = Boolean(Preview) && mode === 'special'
  const runnable = settings.codeExecution.enabled && language === 'python'
  const timeoutMs = settings.codeExecution.timeoutMinutes * 60_000

  const previewRef = useRef<DiagramPreviewHandle>(null)

  // folding: only offered when the setting is on and the source is taller than the folded height
  const [unfolded, setUnfolded, toggleFold] = useResettingToggle(!codeCollapsible)
  const expanded = !codeCollapsible || unfolded
  const [sourceHeight, setSourceHeight] = useState(0)
  const foldable = codeCollapsible && sourceHeight > MAX_COLLAPSED_CODE_HEIGHT
  const onHeightChange = useCallback((height: number) => startTransition(() => setSourceHeight(height)), [])

  const [wrapOn, , toggleWrap] = useResettingToggle(codeWrappable)
  const wrapped = codeWrappable && wrapOn

  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<RunResult | null>(null)

  const copySource = useCallback(() => {
    navigator.clipboard.writeText(code.trimEnd())
    window.toast.success(t('code_block.copy.success'))
  }, [code, t])

  // an HTML page is named after its title; anything else after the time
  const downloadSource = useCallback(() => {
    const titled = language === 'html' ? getFileNameFromHtmlTitle(extractHtmlTitle(code)) : ''
    const name = titled || dayjs().format('YYYYMMDDHHmm')
    window.api.file.save(`${name}${getExtensionByLanguage(language)}`, code)
  }, [code, language])

  const run = useCallback(() => {
    setRunning(true)
    setResult(null)
    pyodideService
      .runScript(code, {}, timeoutMs)
      .then(setResult)
      .catch((failure) => {
        logger.error('Unexpected error:', failure)
        setResult({ text: `Unexpected error: ${failure.message || 'Unknown error'}` })
      })
      .finally(() => setRunning(false))
  }, [code, timeoutMs])

  const toolbar = useCodeBlockTools({
    viewMode: mode,
    hasPreview: Boolean(Preview),
    previewRef,
    runnable,
    running,
    expanded,
    foldable,
    wrapped,
    wrappable: settings.codeWrappable,
    copySource,
    downloadSource,
    setViewMode: setMode,
    toggleSplit,
    run,
    toggleFold,
    toggleWrap
  })

  const showPreview = Boolean(Preview) && mode !== 'source'
  const showSource = !Preview || mode !== 'special'

  // the source view, read-only with highlighting or in the editor
  const shared = {
    className: 'source-view',
    value: code,
    language,
    onHeightChange,
    maxHeight: COLLAPSED_HEIGHT,
    expanded,
    wrapped
  }
  const source = inEditor ? (
    <CodeEditor {...shared} readOnly options={STREAMED} />
  ) : (
    <CodeViewer {...shared} onRequestExpand={codeCollapsible ? () => setUnfolded(true) : undefined} />
  )

  return (
    <Block className="code-block" $bare={previewOnly}>
      <LanguageLine $bare={previewOnly}>{previewOnly ? '' : `<${language.toUpperCase()}>`}</LanguageLine>
      <CodeToolbar tools={toolbar} />
      <Views className="split-view-wrapper" $alone={showPreview && !showSource} $split={showPreview && showSource}>
        {showPreview && Preview && (
          <Preview ref={previewRef} enableToolbar={forceCodeImageTools || settings.codeImageTools}>
            {language === 'mermaid' ? fixMermaidSource(code) : code}
          </Preview>
        )}
        {showSource && source}
      </Views>
      {runnable && result && (
        <RunOutput>
          {result.text}
          {result.image && <ImageViewer src={result.image} alt="Matplotlib plot" style={{ cursor: 'pointer' }} />}
        </RunOutput>
      )}
    </Block>
  )
})

// `$bare`: a preview on its own shows no header line and no toolbar background
const Block = styled.div<{ $bare: boolean }>`
  position: relative;
  width: 100%;
  /* wide enough that the toolbar does not cover the language name and a bubble does not squeeze the viewer */
  min-width: 35ch;

  .code-toolbar {
    background-color: ${({ $bare }) => ($bare ? 'transparent' : 'var(--color-background-mute)')};
    border-radius: ${({ $bare }) => ($bare ? '0' : '4px')};
    opacity: 0; transition: opacity 0.2s ease; transform: translateZ(0); will-change: opacity;
  }
  .code-toolbar.show, &:hover .code-toolbar { opacity: 1; }
`

const LanguageLine = styled.div<{ $bare: boolean }>`
  display: flex; align-items: center; padding: 0 10px;
  color: var(--color-text); font-size: 14px; font-weight: bold; line-height: 1;
  border-top-left-radius: 8px; border-top-right-radius: 8px;
  ${({ $bare }) =>
    $bare
      ? css`margin-top: 6px; height: 16px; background-color: transparent;`
      : css`margin-top: 0; height: 34px; background-color: var(--color-background-mute);`}
`

const Views = styled.div<{ $alone: boolean; $split: boolean }>`
  display: flex;
  border-radius: ${({ $alone }) => ($alone ? '8px' : '0 0 8px 8px')};
  > * { flex: 1 1 auto; width: 100%; }
  .code-viewer { border-radius: inherit; }

  /* a thin line between the preview and the source */
  ${({ $split }) =>
    $split &&
    css`
      position: relative;
      &::before {
        content: ''; position: absolute; top: 0; bottom: 0; left: 50%; z-index: 1;
        width: 1px; transform: translateX(-50%); background-color: var(--color-background-mute);
      }
    `}
`

const RunOutput = styled(Flex)`
  display: flex; flex-direction: column; gap: 8px; padding: 12px;
  overflow-y: auto; text-wrap: wrap;
  background-color: var(--color-background-mute); border-radius: 0 0 8px 8px;
`
