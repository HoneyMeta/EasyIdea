import { MagnifyingGlass, X } from '@phosphor-icons/react'
import { CodingWorkspaceGateway } from '@renderer/services/CodingWorkspaceGateway'
import type { CodingWorkspaceKind } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import type { InputRef } from 'antd'
import { Button, Empty, Input, Tooltip } from 'antd'
import type { FC, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import {
  createWorkspaceSearchMatcher,
  flattenWorkspaceFiles,
  isProbablyTextFile,
  searchFileContent,
  type WorkspaceSearchMatch
} from './workspaceSearch'

interface WorkspaceSearchPanelProps {
  projectId: string
  projectDataPath: string
  fileTree: NotesTreeNode[]
  workspaceKind?: CodingWorkspaceKind | 'local'
  onClose: () => void
  onOpenMatch: (match: WorkspaceSearchMatch) => void | Promise<void>
}

interface SearchProgressState {
  scannedFiles: number
  totalFiles: number
  truncated: boolean
}

const MAX_TOTAL_MATCHES = 200
const MAX_MATCHES_PER_FILE = 20

function groupMatches(matches: WorkspaceSearchMatch[]) {
  const groups = new Map<
    string,
    { filePath: string; treePath: string; fileName: string; matches: WorkspaceSearchMatch[] }
  >()

  for (const match of matches) {
    if (!groups.has(match.filePath)) {
      groups.set(match.filePath, {
        filePath: match.filePath,
        treePath: match.treePath,
        fileName: match.fileName,
        matches: []
      })
    }

    groups.get(match.filePath)!.matches.push(match)
  }

  return Array.from(groups.values())
}

function renderHighlightedSnippet(text: string, ranges: WorkspaceSearchMatch['ranges']) {
  if (!text || ranges.length === 0) {
    return text
  }

  const snippetWindow = 48
  const firstRange = ranges[0]
  const snippetStart = Math.max(0, firstRange.start - snippetWindow)
  const snippetEnd = Math.min(text.length, firstRange.end + snippetWindow)
  const visibleRanges = ranges
    .filter((range) => range.end > snippetStart && range.start < snippetEnd)
    .map((range) => ({
      start: Math.max(range.start, snippetStart) - snippetStart,
      end: Math.min(range.end, snippetEnd) - snippetStart
    }))

  const snippetText = text.slice(snippetStart, snippetEnd)
  const parts: ReactNode[] = []
  let cursor = 0

  visibleRanges.forEach((range, index) => {
    if (range.start > cursor) {
      parts.push(snippetText.slice(cursor, range.start))
    }

    parts.push(
      <ResultHighlight key={`${range.start}-${range.end}-${index}`}>
        {snippetText.slice(range.start, range.end)}
      </ResultHighlight>
    )

    cursor = range.end
  })

  if (cursor < snippetText.length) {
    parts.push(snippetText.slice(cursor))
  }

  return (
    <>
      {snippetStart > 0 ? '…' : null}
      {parts}
      {snippetEnd < text.length ? '…' : null}
    </>
  )
}

const WorkspaceSearchPanel: FC<WorkspaceSearchPanelProps> = ({
  projectId,
  projectDataPath,
  fileTree,
  workspaceKind = 'local',
  onClose,
  onOpenMatch
}) => {
  const { t } = useTranslation()
  const inputRef = useRef<InputRef>(null)
  const searchRunRef = useRef(0)
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [regexp, setRegexp] = useState(false)
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [matches, setMatches] = useState<WorkspaceSearchMatch[]>([])
  const [progress, setProgress] = useState<SearchProgressState>({ scannedFiles: 0, totalFiles: 0, truncated: false })

  const searchableFiles = useMemo(
    () => flattenWorkspaceFiles(fileTree).filter((file) => isProbablyTextFile(file.path)),
    [fileTree]
  )

  const groupedResults = useMemo(() => groupMatches(matches), [matches])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)

    return () => {
      window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    const trimmedQuery = query.trim()
    const runId = searchRunRef.current + 1
    searchRunRef.current = runId

    if (!trimmedQuery) {
      setStatus('idle')
      setErrorKey(null)
      setMatches([])
      setProgress({ scannedFiles: 0, totalFiles: searchableFiles.length, truncated: false })
      return () => undefined
    }

    const debounceTimer = window.setTimeout(() => {
      const matcher = createWorkspaceSearchMatcher({
        query: trimmedQuery,
        caseSensitive,
        wholeWord,
        regexp
      })

      if (!matcher.valid) {
        setStatus('error')
        setErrorKey(matcher.error || 'search-error')
        setMatches([])
        setProgress({ scannedFiles: 0, totalFiles: searchableFiles.length, truncated: false })
        return
      }

      setStatus('loading')
      setErrorKey(null)
      setMatches([])
      setProgress({ scannedFiles: 0, totalFiles: searchableFiles.length, truncated: false })

      void (async () => {
        const concurrency = workspaceKind === 'remote' ? 3 : 6
        const resultsByFile: WorkspaceSearchMatch[][] = Array.from({ length: searchableFiles.length }, () => [])
        let nextFileIndex = 0
        let scannedFiles = 0
        let totalMatches = 0
        let truncated = false
        let lastProgressAt = 0

        const pushProgress = (force = false) => {
          const now = Date.now()
          if (!force && now - lastProgressAt < 120) {
            return
          }
          lastProgressAt = now
          setProgress({
            scannedFiles,
            totalFiles: searchableFiles.length,
            truncated
          })
        }

        const readNextFile = async () => {
          while (nextFileIndex < searchableFiles.length) {
            const currentIndex = nextFileIndex
            nextFileIndex += 1

            if (searchRunRef.current !== runId) {
              return
            }

            if (totalMatches >= MAX_TOTAL_MATCHES) {
              truncated = true
              pushProgress(true)
              return
            }

            const file = searchableFiles[currentIndex]
            try {
              const content = await CodingWorkspaceGateway.readFile(projectId, projectDataPath, file.path)
              if (searchRunRef.current !== runId) {
                return
              }

              const remainingLimit = Math.max(0, MAX_TOTAL_MATCHES - totalMatches)
              if (remainingLimit <= 0) {
                truncated = true
                pushProgress(true)
                return
              }

              const fileMatches = searchFileContent(content, file, matcher, {
                maxMatchesPerFile: MAX_MATCHES_PER_FILE,
                maxMatches: remainingLimit
              })

              resultsByFile[currentIndex] = fileMatches
              totalMatches += fileMatches.length
              if (totalMatches >= MAX_TOTAL_MATCHES) {
                truncated = true
              }
            } catch {
              resultsByFile[currentIndex] = []
            }

            scannedFiles += 1
            pushProgress()
          }
        }

        await Promise.all(
          Array.from({ length: Math.min(concurrency, searchableFiles.length || 1) }, () => readNextFile())
        )

        if (searchRunRef.current !== runId) {
          return
        }

        const nextMatches = resultsByFile.flat().slice(0, MAX_TOTAL_MATCHES)
        setMatches(nextMatches)
        setStatus('done')
        setProgress({
          scannedFiles,
          totalFiles: searchableFiles.length,
          truncated
        })
      })()
    }, 220)

    return () => {
      window.clearTimeout(debounceTimer)
    }
  }, [caseSensitive, projectDataPath, projectId, query, regexp, searchableFiles, wholeWord, workspaceKind])

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }

    if (event.key === 'Enter' && groupedResults[0]?.matches[0]) {
      event.preventDefault()
      void onOpenMatch(groupedResults[0].matches[0])
    }
  }

  const summaryText = useMemo(() => {
    if (status === 'idle') {
      return t('coding.searchWorkspaceHint', '输入关键词后，在当前工作区内搜索文件内容。')
    }

    if (status === 'error') {
      return errorKey === 'invalid-regexp'
        ? t('coding.searchInvalidRegexp', '正则表达式无效，请调整后重试。')
        : t('common.error', '发生错误')
    }

    const fileCount = groupedResults.length
    const resultCount = matches.length
    const baseText = t('coding.searchWorkspaceSummary', {
      resultCount,
      fileCount,
      defaultValue: '找到 {{resultCount}} 条结果，分布在 {{fileCount}} 个文件中。'
    })

    if (status === 'loading') {
      return `${t('common.search', '搜索')}… ${progress.scannedFiles}/${progress.totalFiles}`
    }

    if (progress.truncated) {
      return `${baseText} ${t('coding.searchWorkspaceTruncated', '结果较多，仅显示前 200 条。')}`
    }

    return baseText
  }, [
    errorKey,
    groupedResults.length,
    matches.length,
    progress.scannedFiles,
    progress.totalFiles,
    progress.truncated,
    status,
    t
  ])

  return (
    <PanelRoot>
      <Toolbar>
        <SearchInput
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder={t('common.search', '搜索')}
          prefix={<MagnifyingGlass size={14} />}
          allowClear
          size="small"
          spellCheck={false}
        />
        <ToolbarActions>
          <Tooltip title={t('button.case_sensitive', '区分大小写')}>
            <ToggleButton $active={caseSensitive} onClick={() => setCaseSensitive((value) => !value)}>
              Aa
            </ToggleButton>
          </Tooltip>
          <Tooltip title={t('button.whole_word', '全字匹配')}>
            <ToggleButton $active={wholeWord} onClick={() => setWholeWord((value) => !value)}>
              ab
            </ToggleButton>
          </Tooltip>
          <Tooltip title={t('coding.searchRegexp', '正则表达式')}>
            <ToggleButton $active={regexp} onClick={() => setRegexp((value) => !value)}>
              .*
            </ToggleButton>
          </Tooltip>
          <Button type="text" size="small" icon={<X size={14} />} onClick={onClose} />
        </ToolbarActions>
      </Toolbar>

      <SummaryBar>{summaryText}</SummaryBar>

      <ResultsContainer>
        {status !== 'loading' && groupedResults.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              query.trim()
                ? t('coding.searchNoResults', '没有找到匹配结果')
                : t('coding.searchWorkspaceEmpty', '请输入关键词开始搜索')
            }
          />
        ) : (
          groupedResults.map((group) => (
            <ResultGroup key={group.filePath}>
              <ResultGroupHeader>
                <ResultFileName>{group.fileName}</ResultFileName>
                <ResultCount>{group.matches.length}</ResultCount>
              </ResultGroupHeader>
              <ResultFilePath title={group.treePath}>{group.treePath}</ResultFilePath>
              {group.matches.map((match) => (
                <ResultItem
                  key={`${match.filePath}:${match.lineNumber}:${match.columnNumber}`}
                  onClick={() => void onOpenMatch(match)}>
                  <ResultLineNumber>{match.lineNumber}</ResultLineNumber>
                  <ResultLineText>{renderHighlightedSnippet(match.lineText, match.ranges)}</ResultLineText>
                </ResultItem>
              ))}
            </ResultGroup>
          ))
        )}
      </ResultsContainer>
    </PanelRoot>
  )
}

const PanelRoot = styled.div`
  display: flex; flex-direction: column; min-height: 0; height: 100%;
  background: color-mix(in srgb, var(--color-background) 94%, rgba(255, 255, 255, 0.02) 6%);
`

const Toolbar = styled.div`
  display: flex; align-items: center; gap: 8px; padding: 10px 10px 8px;
  border-bottom: 0.5px solid var(--color-border);
  background: color-mix(in srgb, var(--color-background) 96%, rgba(255, 255, 255, 0.02) 4%);
`

const SearchInput = styled(Input)`
  flex: 1;

  &.ant-input-affix-wrapper {
    border-radius: 10px; border-color: transparent; background: var(--color-background-soft);
    box-shadow: none;
  }
`

const ToolbarActions = styled.div`
  display: inline-flex; align-items: center; gap: 4px;
`

const ToggleButton = styled.button<{ $active: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; min-width: 28px; height: 28px;
  padding: 0 8px; border: none; border-radius: 6px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-3)')};
  cursor: pointer; font-size: 12px; font-weight: 600;

  &:hover { background: var(--color-background-soft); color: var(--color-text); }
`

const SummaryBar = styled.div`
  padding: 8px 12px; border-bottom: 0.5px solid var(--color-border); color: var(--color-text-3);
  font-size: 12px; background: color-mix(in srgb, var(--color-background-soft) 70%, transparent 30%);
`

const ResultsContainer = styled.div`
  flex: 1; min-height: 0; overflow: auto; padding: 10px 8px 12px;
`

const ResultGroup = styled.div`
  margin-bottom: 10px; padding: 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 85%, transparent 15%); border-radius: 12px;
  background: color-mix(in srgb, var(--color-background) 92%, rgba(255, 255, 255, 0.03) 8%);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.05);
`

const ResultGroupHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
`

const ResultFileName = styled.div`
  min-width: 0; font-size: 13px; font-weight: 600; color: var(--color-text); overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap;
`

const ResultFilePath = styled.div`
  margin-top: 3px; margin-bottom: 6px; font-size: 11px; color: var(--color-text-3); overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap;
`

const ResultCount = styled.div`
  min-width: 22px; padding: 1px 7px; border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary-bg) 75%, var(--color-background-soft) 25%);
  color: var(--color-primary); font-size: 11px; font-weight: 600; text-align: center;
`

const ResultItem = styled.button`
  display: grid; grid-template-columns: 32px minmax(0, 1fr); align-items: start; gap: 8px; width: 100%;
  margin-top: 4px; padding: 7px 8px; border: 1px solid transparent; border-radius: 8px;
  background: color-mix(in srgb, var(--color-background-soft) 55%, transparent 45%); text-align: left;
  cursor: pointer; transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 20%, var(--color-border) 80%);
    background: color-mix(in srgb, var(--color-primary-bg) 55%, var(--color-background-soft) 45%);
    transform: translateY(-1px);
  }
`

const ResultLineNumber = styled.div`
  color: var(--color-text-2); font-size: 11px; line-height: 1.6; text-align: right;
  font-variant-numeric: tabular-nums;
`

const ResultLineText = styled.div`
  color: var(--color-text); font-size: 12px; line-height: 1.6; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
`

const ResultHighlight = styled.mark`
  padding: 1px 0; border-radius: 3px; background: rgba(255, 186, 124, 0.62); color: inherit;
`

export default WorkspaceSearchPanel
