/**
 * Coding Page - 一秒编程 (AI IDE)
 * 文件管理 + 代码编辑 + AI辅助编码
 */
import { loggerService } from '@logger'
import {
  ArrowsClockwise,
  ArrowsInLineVertical,
  CaretDown,
  CaretLeft,
  CaretRight,
  ChatCircle,
  File,
  FileCode,
  FileJs,
  FilePlus,
  FileText,
  Flask,
  FloppyDisk,
  Folder,
  FolderOpen,
  FolderPlus,
  GearSix,
  GitDiff,
  Graph,
  MagnifyingGlass,
  Play,
  SidebarSimple,
  Sparkle,
  Terminal,
  X
} from '@phosphor-icons/react'
import type { CodeEditorHandles, CodeEditorViewState } from '@renderer/components/CodeEditor'
import CodeEditor from '@renderer/components/CodeEditor'
import { useOpenCodeReviewDecorations } from '@renderer/components/CodeEditor/useOpenCodeReviewDecorations'
import { resolveGitFileStatus, useGitFileStatuses } from '@renderer/hooks/useGitFileStatuses'
import { useProject } from '@renderer/hooks/useProjects'
import { useSettings } from '@renderer/hooks/useSettings'
import { useShortcut } from '@renderer/hooks/useShortcuts'
import { useTour } from '@renderer/hooks/useTour'
import { buildGitFileMenuItems } from '@renderer/pages/project/shared/gitFileMenu'
import {
  getWorkingFileDiffSavedDetail,
  WORKING_FILE_DIFF_SAVED_EVENT
} from '@renderer/pages/project/shared/workingFileDiffEvents'
import { toFileRenderUri } from '@renderer/services/AssetReferenceService'
import CodingWorkspaceGateway from '@renderer/services/CodingWorkspaceGateway'
import { type CodingRemoteFileWrittenEvent, EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import { recordExperimentRun } from '@renderer/services/ExperimentRunLogService'
import { ProjectService } from '@renderer/services/ProjectService'
import { getCodingTourSteps } from '@renderer/services/tour'
import { getBuiltinMCPServerId, setMCPServerActive } from '@renderer/store/mcp'
import { BuiltinMCPServerNames } from '@renderer/types'
import type { ActiveCodingWorkspace, CodingWorkspaceKind, CodingWorkspaceProfile } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import { isTextFile } from '@renderer/utils/file'
import type { OpenCodeReview, OpenCodeReviewDiff } from '@renderer/utils/opencodeMessageParts'
import { resolveOpenCodeReviewTargetLine } from '@renderer/utils/openCodeReviewNavigation'
import { extractOpenCodeReviewFromParts } from '@renderer/utils/opencodeToolMetadata'
import {
  CODE_GRAPH_OPEN_CODE_ONLY_RULE,
  type CodeGraphImpactResult,
  type CodeGraphNode,
  type CodeGraphPatchFileEntry,
  type CodeGraphPatchMutation,
  type CodeGraphStatus,
  type CodeGraphViewModel
} from '@shared/codeGraph'
import { CODE_GRAPH_NO_CODE_FILES_MESSAGE } from '@shared/codeGraphFileRules'
import type { FileChangeEvent } from '@shared/config/types'
import type { GraphNode } from '@understand-anything/core/types'
import type { MenuProps } from 'antd'
import { App, Button, Dropdown, Input, Modal, Segmented, Space, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import styled from 'styled-components'
import { v4 as uuid } from 'uuid'

import { CrossGenerateButton, type CrossGeneratePromptRequest } from '../cross-generate'
import { addToDataHub, getFirstLineContent, updateDataHub } from '../datahub/datahubContextMenu'
import type { OpenCodeMessagePart } from '../plan-mode/openCodeMessageParts'
import type { ChatMode } from '../plan-mode/planTypes'
import { pasteClipboardEntriesIntoDirectory, usePasteConflictDialog } from '../shared/filePaste'
import ImageFilePreview from '../shared/ImageFilePreview'
import ModuleChatPanel, { MODULE_CHAT_COLLAPSED_WIDTH, type ModuleChatPanelHandle } from '../shared/ModuleChatPanel'
import ProjectEditorTabs from '../shared/ProjectEditorTabs'
import { shouldFocusProjectExplorerPanel } from '../shared/projectExplorerFocus'
import ProjectExplorerPane from '../shared/ProjectExplorerPane'
import ProjectExplorerTree from '../shared/ProjectExplorerTree'
import TerminalPanel from '../shared/TerminalPanel'
import { ensureExpandedForPath, getFileNameFromPath, type TreeSelectionOptions } from '../shared/treeUtils'
import { useDeferredModuleChatSend } from '../shared/useDeferredModuleChatSend'
import WorkspaceSearchPanel from '../shared/WorkspaceSearchPanel'
import type { CodeMapBridge, CodeMapSourceFile } from './code-map-dashboard/CodeMapBridgeContext'
import EasyIdeaCodeMapDashboard, { type CodeMapAnalyzeMode } from './code-map-dashboard/EasyIdeaCodeMapDashboard'
import { useDashboardStore } from './code-map-dashboard/store'
import CodeGraphAnalyzeDialog, { type CodeGraphAnalyzeDialogMode } from './CodeGraphAnalyzeDialog'
import {
  formatCodeGraphContextForPrompt,
  getCodeGraphNodePath,
  getCodeGraphStatusText,
  getCodeGraphStatusTone
} from './codeGraphViewHelpers'
import { CODE_MAP_CODE_FILE_SCAN_LIMIT, hasCodeMapCodeFileCandidate } from './codeMapCodeFileCheck'
import { CodingDocumentStore, type CodingTextDocument } from './codingDocumentStore'
import {
  openCodingEditorTab,
  pickNextCodingEditorTabId,
  pinCodingEditorTab,
  reorderCodingEditorTabs,
  touchCodingEditorTab
} from './codingEditorSession'
import {
  type CodingEnvironmentReport,
  type CodingEnvironmentToolReport,
  detectCodingEnvironment
} from './codingEnvironmentDoctor'
import { canOpenLocalCodingFile, getCodingSupportedOpenTypeDescriptions } from './codingFileOpenSupport'
import { type CodingRunnerExtension, getCodingRunnerExtension } from './codingRunnerState'
import {
  buildCodingRunCommand,
  buildFileRunnerProfile,
  type CodingRunConfig,
  type CodingRunProfile,
  expandCodingRunVariables,
  getCodingRunConfigPath,
  loadCodingRunConfig,
  mergeCodingRunProfiles,
  saveCodingRunConfig
} from './codingRunProfiles'
import { extractFinishedBashRuns } from './experimentRunCapture'
import ExperimentRunsPanel from './ExperimentRunsPanel'
import RemoteIdePane from './RemoteIdePane'
import RemoteWorkspaceWizard from './RemoteWorkspaceWizard'

const logger = loggerService.withContext('CodingPage')

const EXT_LANG_MAP: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  json: 'json',
  md: 'markdown',
  html: 'html',
  css: 'css',
  tex: 'latex',
  bib: 'bibtex',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'shell',
  bash: 'shell',
  rs: 'rust',
  go: 'go',
  java: 'java',
  cpp: 'cpp',
  c: 'c',
  h: 'c',
  hpp: 'cpp'
}

const RECOMMENDED_CODE_EXTENSIONS = new Set(['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'java', 'cpp', 'c'])
const RECOMMENDED_FILE_BASENAMES = ['main', 'index', 'app', 'server', 'train', 'run', 'cli']
const SOURCE_FOLDER_NAMES = ['src', 'app', 'lib', 'server', 'backend', 'frontend', 'api', 'scripts']
const QUICK_OPEN_MAX_ITEMS = 80
const TERMINAL_DEFAULT_HEIGHT = 250
const TERMINAL_MIN_HEIGHT = 120
const TERMINAL_MAX_HEIGHT = 500
const TERMINAL_RESIZE_HANDLE_HEIGHT = 4
const EDITOR_MIN_HEIGHT_WITH_TERMINAL = 120
const CODE_MAP_TAB_ID = '__easyidea_code_map__'

// 取当前编辑器的 CodeMirror EditorView（右键菜单等场景使用，沿用既有 DOM 访问模式）
function getActiveCodeMirrorView(): any {
  const cmEl = document.querySelector('.cm-editor')
  return (cmEl && (cmEl as any).cmView?.view) || null
}

const LAZY_TREE_IGNORED_DIR_NAMES = new Set([
  '.git',
  // EasyIdea/AI 内部目录，不向用户展示
  '.claude',
  '.easyidea',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache'
])
const PREFETCH_TEXT_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'rs',
  'go',
  'java',
  'cpp',
  'c',
  'h',
  'hpp',
  'json',
  'md',
  'txt',
  'yml',
  'yaml',
  'toml',
  'sh',
  'ps1',
  'css',
  'html'
])

interface OpenFile {
  kind?: 'text' | 'image'
  id: string
  path: string
  name: string
  content: string
  modified: boolean
  pinned?: boolean
  preview?: boolean
  lastActiveAt?: number
  mtimeMs?: number
  size?: number
  viewState?: CodeEditorViewState
  url?: string
}

interface QuickOpenCandidate {
  path: string
  name: string
  relativePath: string
  source: 'cached' | 'open' | 'workspace'
  lastActiveAt?: number
}

interface FileTreeClipboardState {
  sourcePaths: string[]
  sourceWorkspaceKind: 'local' | 'remote'
  projectId: string
  projectDataPath: string
}

type CodingLeftPanelMode = 'files' | 'search' | 'experiments'

type CodeMapGitChangeSnapshot = {
  available: boolean
  changedFiles: string[]
  diffText: string
  repoPath?: string
  error?: string
}

interface CodingGitStatusDetail {
  path: string
  indexStatus: string
  workTreeStatus: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  renamedFrom?: string
  summary: string
}

function normalizeCodeMapAnalyzeMode(
  mode: CodeMapAnalyzeMode | CodeGraphAnalyzeDialogMode | undefined,
  hasExistingMap: boolean
): CodeGraphAnalyzeDialogMode {
  if (!hasExistingMap) {
    return 'generate'
  }
  return mode === 'update-with-ai' || mode === 'regenerate' || mode === 'update' ? mode : 'update'
}

function normalizeCodingPath(value?: string | null): string {
  return value?.replace(/\\/g, '/') || ''
}

function normalizeCodingContent(value: string): string {
  return value.replace(/\r\n/g, '\n')
}

function getPathExtension(filePath: string): string {
  return filePath.split('.').pop()?.toLowerCase() || ''
}

const PREVIEWABLE_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'])

function isPreviewableImageFile(filePath: string): boolean {
  return PREVIEWABLE_IMAGE_EXTENSIONS.has(getPathExtension(filePath))
}

function getPathBaseName(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() || ''
  return fileName.replace(/\.[^.]+$/, '').toLowerCase()
}

function getPathName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath
}

function getQuickOpenSourceRank(source: QuickOpenCandidate['source']): number {
  if (source === 'open') return 0
  if (source === 'cached') return 1
  return 2
}

function scoreQuickOpenCandidate(candidate: QuickOpenCandidate, rawQuery: string): number {
  const query = rawQuery.trim().toLowerCase()
  if (!query) {
    return 1
  }

  const name = candidate.name.toLowerCase()
  const relativePath = candidate.relativePath.toLowerCase()
  if (name === query || relativePath === query) return 100
  if (name.startsWith(query)) return 80
  if (relativePath.startsWith(query)) return 70
  if (name.includes(query)) return 55
  if (relativePath.includes(query)) return 40
  return 0
}

/** How the run button names a profile; the "run current file" runners are named in the UI language. */
function getRunProfileDisplayName(
  profile: CodingRunProfile | null | undefined,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  if (!profile) {
    return ''
  }
  if (profile.source === 'fileRunner') {
    const extension = profile.id.replace(/^file-/, '')
    return extension ? t('coding.runCurrentFile', { extension }) : profile.name
  }
  return profile.name
}

function getPreferredPythonRunnerCommand(
  report: CodingEnvironmentReport | null | undefined,
  workspaceKind: CodingWorkspaceKind
): string {
  const fallbackCommand = workspaceKind === 'remote' ? 'python3' : 'python'
  const commandPreference = workspaceKind === 'remote' ? ['python3', 'python'] : ['python', 'python3']
  const pythonTools = report?.languages.find((language) => language.language === 'python')?.tools || []
  return (
    commandPreference.find((command) =>
      pythonTools.some((tool) => tool.command === command && tool.status === 'available')
    ) || fallbackCommand
  )
}

function omitTemporaryFileRunnerProfiles(config: CodingRunConfig | null): CodingRunConfig | null {
  if (!config) {
    return null
  }
  const profiles = config.profiles.filter((profile) => profile.source !== 'fileRunner')
  return {
    version: 1,
    defaultProfileId: profiles.some((profile) => profile.id === config.defaultProfileId)
      ? config.defaultProfileId
      : profiles[0]?.id,
    profiles
  }
}

interface RunProfileExecuteOptions {
  refreshConfig?: boolean
  preferConfiguredDefault?: boolean
}

function flattenTreeNodes(nodes: NotesTreeNode[]): NotesTreeNode[] {
  return nodes.flatMap((node) => [node, ...(node.children ? flattenTreeNodes(node.children) : [])])
}

function flattenVisibleTreeNodes(nodes: NotesTreeNode[], expandedPaths: string[]): NotesTreeNode[] {
  const expandedSet = new Set(expandedPaths.map((entryPath) => normalizeTreePath(entryPath)))

  return nodes.flatMap((node) => {
    const normalizedPath = normalizeTreePath(node.externalPath)
    const visibleChildren =
      node.children && expandedSet.has(normalizedPath) ? flattenVisibleTreeNodes(node.children, expandedPaths) : []
    return [node, ...visibleChildren]
  })
}

function getRangeSelectionPaths(
  nodes: NotesTreeNode[],
  expandedPaths: string[],
  anchorPath: string,
  targetPath: string
): string[] {
  const visibleNodes = flattenVisibleTreeNodes(nodes, expandedPaths)
  const visibleIndexByPath = new Map(
    visibleNodes.map((node, index) => [normalizeTreePath(node.externalPath), index] as const)
  )
  const anchorIndex = visibleIndexByPath.get(normalizeTreePath(anchorPath))
  const targetIndex = visibleIndexByPath.get(normalizeTreePath(targetPath))

  if (anchorIndex === undefined || targetIndex === undefined) {
    return [targetPath]
  }

  const [startIndex, endIndex] = anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex]
  return visibleNodes.slice(startIndex, endIndex + 1).map((node) => node.externalPath)
}

function sortSelectionPaths(paths: string[], nodes: NotesTreeNode[], expandedPaths: string[]): string[] {
  const visibleNodes = flattenVisibleTreeNodes(nodes, expandedPaths)
  const indexByPath = new Map(visibleNodes.map((node, index) => [normalizeTreePath(node.externalPath), index] as const))

  return Array.from(new Set(paths)).sort((left, right) => {
    const leftIndex = indexByPath.get(normalizeTreePath(left)) ?? Number.MAX_SAFE_INTEGER
    const rightIndex = indexByPath.get(normalizeTreePath(right)) ?? Number.MAX_SAFE_INTEGER
    if (leftIndex !== rightIndex) {
      return leftIndex - rightIndex
    }
    return left.localeCompare(right)
  })
}

function collapseNestedSelectionPaths(paths: string[]): string[] {
  const orderedPaths = Array.from(new Set(paths)).sort(
    (left, right) => getTreePathDepth(left) - getTreePathDepth(right) || left.localeCompare(right)
  )
  const keptPaths: string[] = []

  for (const currentPath of orderedPaths) {
    const normalizedCurrentPath = normalizeTreePath(currentPath)
    const coveredByParent = keptPaths.some((keptPath) => {
      const normalizedKeptPath = normalizeTreePath(keptPath)
      return normalizedCurrentPath === normalizedKeptPath || normalizedCurrentPath.startsWith(`${normalizedKeptPath}/`)
    })

    if (!coveredByParent) {
      keptPaths.push(currentPath)
    }
  }

  return keptPaths
}

function buildSiblingPath(filePath: string, newName: string): string {
  const separator = filePath.includes('\\') && !filePath.includes('/') ? '\\' : '/'
  const parentPath = filePath.replace(/[\\/][^\\/]+$/, '')
  return parentPath ? `${parentPath}${separator}${newName}` : newName
}

function replacePathPrefix(pathValue: string, sourcePath: string, targetPath: string): string {
  const normalizedPathValue = normalizeTreePath(pathValue)
  const normalizedSourcePath = normalizeTreePath(sourcePath)

  if (normalizedPathValue === normalizedSourcePath) {
    return targetPath
  }

  if (!normalizedPathValue.startsWith(`${normalizedSourcePath}/`)) {
    return pathValue
  }

  const suffix = normalizedPathValue.slice(normalizedSourcePath.length)
  const targetSeparator = targetPath.includes('\\') && !targetPath.includes('/') ? '\\' : '/'
  const normalizedTargetPath = normalizeTreePath(targetPath)
  const nextPath = `${normalizedTargetPath}${suffix}`
  return targetSeparator === '\\' ? nextPath.replace(/\//g, '\\') : nextPath
}

function findPreferredSourceFolderNode(nodes: NotesTreeNode[]): NotesTreeNode | null {
  const folders = flattenTreeNodes(nodes).filter((node) => node.type === 'folder')
  const candidates = folders
    .map((node) => {
      const normalizedPath = normalizeCodingPath(node.externalPath).toLowerCase()
      const folderName = normalizedPath.split('/').pop() || node.name.toLowerCase()
      const folderIndex = SOURCE_FOLDER_NAMES.indexOf(folderName)

      if (folderIndex === -1) {
        return null
      }

      return {
        node,
        normalizedPath,
        score: 120 - folderIndex * 10 + (normalizedPath.endsWith('/src') ? 10 : 0)
      }
    })
    .filter((candidate): candidate is { node: NotesTreeNode; normalizedPath: string; score: number } =>
      Boolean(candidate)
    )
    .sort((a, b) => b.score - a.score || a.normalizedPath.localeCompare(b.normalizedPath))

  return candidates[0]?.node || null
}

function findPreferredCodeNode(nodes: NotesTreeNode[]): NotesTreeNode | null {
  const files = flattenTreeNodes(nodes).filter((node) => node.type === 'file')
  const candidates = files
    .map((node) => {
      const normalizedPath = normalizeCodingPath(node.externalPath).toLowerCase()
      const extension = getPathExtension(normalizedPath)

      if (!RECOMMENDED_CODE_EXTENSIONS.has(extension)) {
        return null
      }

      const baseName = getPathBaseName(normalizedPath)
      const baseNameIndex = RECOMMENDED_FILE_BASENAMES.indexOf(baseName)
      let score = 30

      if (normalizedPath.includes('/src/')) score += 40
      if (normalizedPath.includes('/app/')) score += 30
      if (normalizedPath.includes('/lib/')) score += 24
      if (normalizedPath.includes('/server/')) score += 22
      if (normalizedPath.includes('/api/')) score += 18
      if (normalizedPath.includes('/scripts/')) score += 14
      if (baseNameIndex !== -1) score += 36 - baseNameIndex * 4
      if (normalizedPath.includes('/test/') || normalizedPath.includes('/tests/')) score -= 12

      return { node, normalizedPath, score }
    })
    .filter((candidate): candidate is { node: NotesTreeNode; normalizedPath: string; score: number } =>
      Boolean(candidate)
    )
    .sort((a, b) => b.score - a.score || a.normalizedPath.localeCompare(b.normalizedPath))

  return candidates[0]?.node || null
}

function getRelativeWorkspacePath(filePath: string, workspaceRoot?: string | null): string {
  const normalizedPath = normalizeCodingPath(filePath)
  const normalizedRoot = normalizeCodingPath(workspaceRoot)

  if (!normalizedRoot) {
    return normalizedPath
  }

  return normalizedPath.startsWith(`${normalizedRoot}/`)
    ? normalizedPath.slice(normalizedRoot.length + 1)
    : normalizedPath
}

function getFileIcon(fileName: string, isFolder: boolean, expanded?: boolean) {
  if (isFolder) return expanded ? <FolderOpen size={14} /> : <Folder size={14} />
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  if (['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'java', 'cpp', 'c'].includes(ext)) return <FileCode size={14} />
  if (ext === 'json') return <FileJs size={14} />
  if (['md', 'txt', 'tex'].includes(ext)) return <FileText size={14} />
  return <File size={14} />
}

function getLanguage(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || ''
  return EXT_LANG_MAP[ext] || ext || 'text'
}

function normalizeTreePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/\/+/g, '/')
}

function normalizeCodeGraphToolToken(value?: string | null): string {
  return String(value || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase()
}

function isCodeGraphApplySemanticsToolName(toolName?: string | null): boolean {
  const normalized = normalizeCodeGraphToolToken(toolName)
  return new Set(['codinggraphapplysemantics', 'easyideadomaincodinggraphapplysemantics']).has(normalized)
}

function isEasyIdeaDomainMcpCallToolName(toolName?: string | null): boolean {
  const normalized = normalizeCodeGraphToolToken(toolName)
  return normalized === 'mcpcalltool' || normalized === 'easyideadomainmcpcalltool'
}

function isCodeGraphApplySemanticsToolId(value: unknown): boolean {
  const text = String(value || '').trim()
  if (!text) return false
  if (text === 'domain:easyidea-domain:coding_graph_apply_semantics') return true
  const lastSegment = text.split(':').pop() || text
  return isCodeGraphApplySemanticsToolName(lastSegment)
}

function asJsonRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  return value as Record<string, unknown>
}

function parseJsonRecord(value: string): Record<string, unknown> | undefined {
  const text = value.trim()
  if (!text) return undefined
  try {
    return asJsonRecord(JSON.parse(text))
  } catch {
    return undefined
  }
}

function collectToolOutputText(value: unknown, depth = 0): string[] {
  if (depth > 4 || value === null || value === undefined) {
    return []
  }
  if (typeof value === 'string') {
    return value.trim() ? [value] : []
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return [String(value)]
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectToolOutputText(item, depth + 1))
  }

  const record = asJsonRecord(value)
  if (!record) return []
  return ['text', 'content', 'output', 'result', 'message']
    .flatMap((key) => collectToolOutputText(record[key], depth + 1))
    .filter(Boolean)
}

function getToolOutputRecord(output: unknown): Record<string, unknown> | undefined {
  const directRecord = asJsonRecord(output)
  if (directRecord) {
    return directRecord
  }

  if (typeof output === 'string') {
    return parseJsonRecord(output)
  }

  for (const text of collectToolOutputText(output)) {
    const record = parseJsonRecord(text)
    if (record) {
      return record
    }
  }

  return undefined
}

function getCodeGraphApplySemanticsResultRecord(
  record: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!record) return undefined
  if (record.success === true) {
    return record
  }

  for (const key of ['text', 'content', 'output', 'message']) {
    const nestedRecord = getToolOutputRecord(record[key])
    if (nestedRecord?.success === true) {
      return nestedRecord
    }
  }

  const valueRecord = getToolOutputRecord(record.value)
  if (record.ok === true && valueRecord?.success === true) {
    return valueRecord
  }

  const payloadRecord = getToolOutputRecord(record.payload)
  if (payloadRecord?.success === true) {
    return payloadRecord
  }

  const resultRecord = getToolOutputRecord(record.result)
  if (resultRecord?.success === true) {
    return resultRecord
  }

  return undefined
}

function isSuccessfulCodeGraphApplySemanticsPart(part: OpenCodeMessagePart): boolean {
  if (part.type !== 'tool' || part.status !== 'done') {
    return false
  }

  const outputRecord = getToolOutputRecord(part.output)
  const directApplyTool = isCodeGraphApplySemanticsToolName(part.toolName)
  const registryApplyTool =
    isEasyIdeaDomainMcpCallToolName(part.toolName) &&
    (isCodeGraphApplySemanticsToolId(part.input?.toolId) || isCodeGraphApplySemanticsToolId(outputRecord?.toolId))

  if (!directApplyTool && !registryApplyTool) {
    return false
  }

  const result = getCodeGraphApplySemanticsResultRecord(outputRecord)
  return result?.success === true
}

function getSuccessfulCodeGraphApplySemanticsToolCallIds(parts?: OpenCodeMessagePart[]): string[] {
  return (parts || [])
    .filter(isSuccessfulCodeGraphApplySemanticsPart)
    .map((part) => (part.type === 'tool' ? part.toolCallId || part.id : ''))
    .filter(Boolean)
}

function hasSuccessfulCodeGraphApplySemantics(parts?: OpenCodeMessagePart[]): boolean {
  return getSuccessfulCodeGraphApplySemanticsToolCallIds(parts).length > 0
}

function isAbsoluteCodingPath(filePath: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('/') || filePath.startsWith('\\\\')
}

function joinCodingPath(rootPath: string, relativePath: string): string {
  if (!relativePath) {
    return rootPath
  }
  if (isAbsoluteCodingPath(relativePath)) {
    return relativePath
  }
  const separator = rootPath.includes('\\') && !rootPath.includes('/') ? '\\' : '/'
  return `${rootPath.replace(/[\\/]+$/, '')}${separator}${relativePath.replace(/^[\\/]+/, '')}`
}

function getGitPathScope(repoPath?: string | null, workspaceRoot?: string | null): string {
  const normalizedRepo = normalizeCodingPath(repoPath).replace(/\/+$/, '')
  const normalizedWorkspace = normalizeCodingPath(workspaceRoot).replace(/\/+$/, '')
  if (!normalizedRepo || !normalizedWorkspace) {
    return '.'
  }
  if (normalizedRepo.toLowerCase() === normalizedWorkspace.toLowerCase()) {
    return '.'
  }
  if (normalizedWorkspace.toLowerCase().startsWith(`${normalizedRepo.toLowerCase()}/`)) {
    return normalizedWorkspace.slice(normalizedRepo.length + 1) || '.'
  }
  return normalizedWorkspace
}

function isGitStatusPathInScope(filePath: string | undefined, scopePath: string): boolean {
  const normalizedPath = normalizeCodingPath(filePath).replace(/^\/+|\/+$/g, '')
  const normalizedScope = normalizeCodingPath(scopePath).replace(/^\/+|\/+$/g, '')
  if (!normalizedPath) {
    return false
  }
  if (!normalizedScope || normalizedScope === '.') {
    return true
  }
  const lowerPath = normalizedPath.toLowerCase()
  const lowerScope = normalizedScope.toLowerCase()
  return lowerPath === lowerScope || lowerPath.startsWith(`${lowerScope}/`)
}

function filterGitStatusDetailsForWorkspace(
  files: CodingGitStatusDetail[],
  repoPath: string,
  workspaceRoot: string
): CodingGitStatusDetail[] {
  const scopePath = getGitPathScope(repoPath, workspaceRoot)
  return files.filter(
    (item) => isGitStatusPathInScope(item.path, scopePath) || isGitStatusPathInScope(item.renamedFrom, scopePath)
  )
}

function getCodeMapUserMessage(message?: string | null): string {
  const text = String(message || '').trim()
  if (!text) {
    return '还没有生成代码地图，先生成后再查看改动影响。'
  }
  if (/code graph missing|graph missing|code graph not found|knowledge graph missing/i.test(text)) {
    return '代码地图不存在，请先生成代码地图。'
  }
  if (/unsupported/i.test(text)) {
    return '远端工作区暂不支持完整代码地图。'
  }
  return text.replace(/代码图谱/g, '代码地图').replace(/图谱影响/g, '改动影响')
}

function getCodeMapSemanticEnhanceTaskPrompt(): string {
  return [
    '请在当前右侧 EasyIdea AI 助手会话中为代码地图补充说明。',
    '流程：先调用 coding_graph_status，然后使用 coding_graph_search / coding_graph_get_node 抽样读取入口文件、关键节点、测试和配置证据。',
    '根据证据生成结构化 JSON：nodes(summary/description/tags/layer/importance)、layers、tour。',
    '推荐阅读路径必须写入 coding_graph_apply_semantics 的 tour 数组；tour.nodeIds 优先使用工具返回的真实 node.id，不要只在最终回复里写自然语言路线。',
    '最后调用 coding_graph_apply_semantics 写回。apply_semantics 只接受结构化结果，不会调用 AI。',
    '调用 coding_graph_apply_semantics 成功后，必须继续输出一段中文完成说明，至少包含：更新了哪些分层、更新了多少节点、推荐阅读路径变化。',
    '不要以“我将总结结果”或英文过渡语作为最终回复；必须真正输出最终中文结果。',
    '不要让 MCP/domain tool 执行总结或推理；总结和判断必须在这条可见 EasyIdea AI 助手会话中完成。'
  ].join('\n')
}

function trimTreePath(filePath: string): string {
  return normalizeTreePath(filePath).replace(/^\/+|\/+$/g, '')
}

function isSameOpenCodeReviewFilePath(candidatePath: string, filePath: string): boolean {
  const normalizedCandidatePath = trimTreePath(candidatePath)
  const normalizedFilePath = trimTreePath(filePath)
  if (!normalizedCandidatePath || !normalizedFilePath) {
    return false
  }

  if (normalizedCandidatePath === normalizedFilePath) {
    return true
  }

  const candidateHasScope = normalizedCandidatePath.includes('/')
  const fileHasScope = normalizedFilePath.includes('/')
  return (
    (candidateHasScope && normalizedFilePath.endsWith(`/${normalizedCandidatePath}`)) ||
    (fileHasScope && normalizedCandidatePath.endsWith(`/${normalizedFilePath}`))
  )
}

function findOpenCodeReviewDiffForFile(review?: OpenCodeReview | null, filePath?: string | null) {
  const normalizedFilePath = filePath ? trimTreePath(filePath) : ''
  if (!review || !normalizedFilePath) {
    return undefined
  }

  const exactMatch = review.diffs.find((diff) => trimTreePath(diff.file) === normalizedFilePath)
  if (exactMatch) {
    return exactMatch
  }

  const scopedMatches = review.diffs.filter((diff) => isSameOpenCodeReviewFilePath(diff.file, normalizedFilePath))
  return scopedMatches.length === 1 ? scopedMatches[0] : undefined
}

function isSameOrNestedTreePath(candidatePath: string, scopePath: string): boolean {
  const normalizedCandidatePath = normalizeTreePath(candidatePath)
  const normalizedScopePath = normalizeTreePath(scopePath)
  return (
    normalizedCandidatePath === normalizedScopePath || normalizedCandidatePath.startsWith(`${normalizedScopePath}/`)
  )
}

function getTreePathDepth(filePath: string): number {
  return normalizeTreePath(filePath).split('/').filter(Boolean).length
}

function createShallowTreeNode(rootPath: string, entryPath: string, isDirectory: boolean): NotesTreeNode {
  const normalizedRoot = normalizeTreePath(rootPath)
  const normalizedEntryPath = normalizeTreePath(entryPath)
  const baseRoot = normalizedRoot === '/' ? '/' : normalizedRoot.replace(/\/$/, '')
  const relativePath =
    baseRoot === '/'
      ? normalizedEntryPath.replace(/^\//, '')
      : normalizedEntryPath.startsWith(`${baseRoot}/`)
        ? normalizedEntryPath.slice(baseRoot.length + 1)
        : normalizedEntryPath.startsWith(baseRoot)
          ? normalizedEntryPath.slice(baseRoot.length).replace(/^\//, '')
          : normalizedEntryPath.split('/').pop() || normalizedEntryPath
  const treePathSource = isDirectory ? relativePath : relativePath.replace(/\.[^/.]+$/, '')
  const timestamp = new Date().toISOString()

  return {
    id: normalizedEntryPath,
    name: normalizedEntryPath.split('/').pop() || normalizedEntryPath,
    type: isDirectory ? 'folder' : 'file',
    treePath: `/${treePathSource}`.replace(/\/+/g, '/'),
    externalPath: normalizedEntryPath,
    children: isDirectory ? [] : undefined,
    createdAt: timestamp,
    updatedAt: timestamp
  }
}

function sortTreeNodes(nodes: NotesTreeNode[]): NotesTreeNode[] {
  return [...nodes].sort((left, right) => {
    if (left.type !== right.type) {
      return left.type === 'folder' ? -1 : 1
    }
    return left.name.localeCompare(right.name, 'zh-CN')
  })
}

function replaceTreeChildren(nodes: NotesTreeNode[], targetPath: string, children: NotesTreeNode[]): NotesTreeNode[] {
  const normalizedTargetPath = normalizeTreePath(targetPath)
  return nodes.map((node) => {
    if (normalizeTreePath(node.externalPath) === normalizedTargetPath) {
      return { ...node, children: children.map((child) => ({ ...child })) }
    }
    if (!node.children?.length) {
      return node
    }
    return {
      ...node,
      children: replaceTreeChildren(node.children, normalizedTargetPath, children)
    }
  })
}

function isTerminalBufferLikelyIdle(output: string): boolean {
  const normalized = output.replace(/\r\n/g, '\n').trimEnd()
  if (!normalized) {
    return true
  }
  if (/\[进程已退出\]\s*$/.test(normalized)) {
    return true
  }
  return /(?:^|\n)(?:PS\s.+?>|.+?[>$#])\s*$/.test(normalized)
}

function getCodeMapAwareFallbackCodingEditorTabId(files: OpenFile[], codeMapTabOpen: boolean): string | null {
  return files[files.length - 1]?.id || (codeMapTabOpen ? CODE_MAP_TAB_ID : null)
}

function pickNextCodeMapAwareCodingEditorTabId(
  files: OpenFile[],
  closingId: string,
  activeId: string | null | undefined,
  codeMapTabOpen: boolean
): string | null {
  return pickNextCodingEditorTabId(files, closingId, activeId) || (codeMapTabOpen ? CODE_MAP_TAB_ID : null)
}

const CodingPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const projectId = id ?? ''
  const { project } = useProject(id)
  const { t } = useTranslation()
  const { message: messageApi, modal } = App.useApp()
  const dispatch = useDispatch()
  const location = useLocation()
  const navigate = useNavigate()
  const supportedOpenTypeDescriptions = useMemo(() => getCodingSupportedOpenTypeDescriptions(), [])
  const { codeEditor } = useSettings()

  useTour({
    tourId: 'coding',
    steps: getCodingTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 1000
  })

  const projectDataPath = project?.dataPath || ''
  const localCodingDir = projectDataPath ? `${projectDataPath}/codes` : ''
  // 文件浏览器作用域：'module' = 仅当前模块目录(codes/)，'project' = 整个项目根(类似 Android Studio 的 Project 视图)
  const [explorerScope, setExplorerScope] = useState<'module' | 'project'>('module')
  const handleChangeExplorerScope = useCallback((scope: 'module' | 'project') => {
    setExplorerScope(scope)
  }, [])

  // 仅在切换到另一个项目时重置作用域；不能依赖 location.pathname——
  // 同项目内的任何路由变化（打开文件联动、快捷导航、子页跳转）都会把"完整工程"悄悄重置回"编程"，
  // 触发折叠+换根，用户看到的就是"文件树突然全折叠且点不开"
  useEffect(() => {
    setExplorerScope('module')
  }, [id])
  // 本地工作区在“项目”作用域下把根指向项目根，否则指向 codes/
  const localExplorerRoot = explorerScope === 'project' && projectDataPath ? projectDataPath : localCodingDir
  const [workspaceProfiles, setWorkspaceProfiles] = useState<CodingWorkspaceProfile[]>([])
  const [activeWorkspace, setActiveWorkspace] = useState<ActiveCodingWorkspace | null>(null)
  const [remoteWizardOpen, setRemoteWizardOpen] = useState(false)
  const [remoteWizardProfile, setRemoteWizardProfile] = useState<CodingWorkspaceProfile | null>(null)
  const [remoteIdeRefreshToken, setRemoteIdeRefreshToken] = useState(0)
  const [preferRemoteBuiltinEditor, setPreferRemoteBuiltinEditor] = useState(false)
  const remoteIdeErrorTextRef = useRef('')
  const workspaceRoot = activeWorkspace?.rootPath || localExplorerRoot
  const workspaceKind: CodingWorkspaceKind = activeWorkspace?.kind || 'local'
  const isRemoteWorkspace = workspaceKind === 'remote'
  const useRemoteBuiltinEditor = isRemoteWorkspace && preferRemoteBuiltinEditor
  const workspaceSelectionKey = `${workspaceKind}:${activeWorkspace?.profileId || 'local'}`
  const terminalAdapter = useMemo(
    () => (id && projectDataPath ? CodingWorkspaceGateway.createTerminalAdapter(id, projectDataPath) : undefined),
    [id, projectDataPath]
  )
  const remoteWorkspaceMcpId = useMemo(() => getBuiltinMCPServerId(BuiltinMCPServerNames.remoteWorkspace), [])

  const handleRetryRemoteIde = useCallback(() => {
    remoteIdeFallbackNoticeRef.current = false
    remoteIdeErrorTextRef.current = ''
    setPreferRemoteBuiltinEditor(false)
    setRemoteIdeRefreshToken((value) => value + 1)
  }, [])

  const handleRemoteIdeStartError = useCallback(
    (errorText: string) => {
      remoteIdeErrorTextRef.current = errorText
      if (!remoteIdeFallbackNoticeRef.current) {
        remoteIdeFallbackNoticeRef.current = true
        messageApi.warning({
          key: 'coding-remote-ide-fallback',
          content: t('coding.remoteIdeFallback', '远端工作区已切换，暂未连上远端 IDE，先使用内置编辑器继续工作')
        })
      }
      setPreferRemoteBuiltinEditor(true)
    },
    [messageApi, t]
  )

  // File tree state
  const [fileTree, setFileTree] = useState<NotesTreeNode[]>([])
  const [fileTreeLoading, setFileTreeLoading] = useState(false)
  const [fileTreeResolvedOnce, setFileTreeResolvedOnce] = useState(false)
  const [expandedKeys, setExpandedKeys] = useState<string[]>([])
  const [fileTreeWidth, setFileTreeWidth] = useState(240)
  const [fileTreeCollapsed, setFileTreeCollapsed] = useState(false)
  const [leftPanelMode, setLeftPanelMode] = useState<CodingLeftPanelMode>('files')
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [selectionAnchorPath, setSelectionAnchorPath] = useState<string | null>(null)
  const [fileTreeClipboard, setFileTreeClipboard] = useState<FileTreeClipboardState | null>(null)
  const [openingFilePath, setOpeningFilePath] = useState<string | null>(null)
  const [autoRevealPath, setAutoRevealPath] = useState<string | null>(null)
  // 编辑器右键时捕获的光标下符号（用于"在代码地图中查看「xxx」"）
  const [editorCtxSymbol, setEditorCtxSymbol] = useState<{ word: string; line: number } | null>(null)
  // IntelliJ 式文件树 git 状态着色（文件树重载或 git 操作后刷新）
  const [gitStatusTick, setGitStatusTick] = useState(0)
  const gitStatusRefreshKey = useMemo(() => ({ fileTree, gitStatusTick }), [fileTree, gitStatusTick])
  const gitFileStatusMap = useGitFileStatuses(projectDataPath, gitStatusRefreshKey)
  const handleGetGitStatus = useCallback(
    (path: string) => resolveGitFileStatus(gitFileStatusMap, path),
    [gitFileStatusMap]
  )
  const bumpGitStatus = useCallback(() => setGitStatusTick((value) => value + 1), [])
  const [codeGraphStatus, setCodeGraphStatus] = useState<CodeGraphStatus | null>(null)
  const [codeGraphView, setCodeGraphView] = useState<CodeGraphViewModel | null>(null)
  const [codeGraphLoading, setCodeGraphLoading] = useState(false)
  const [codeGraphAnalyzing, setCodeGraphAnalyzing] = useState(false)
  const [codeGraphAnalyzeDialogOpen, setCodeGraphAnalyzeDialogOpen] = useState(false)
  const [codeGraphAnalyzeMode, setCodeGraphAnalyzeMode] = useState<CodeGraphAnalyzeDialogMode>('generate')
  const [selectedGraphNodeId, setSelectedGraphNodeId] = useState<string | null>(null)
  const [codeGraphImpactResult, setCodeGraphImpactResult] = useState<CodeGraphImpactResult | null>(null)
  const [codeGraphImpactLoading, setCodeGraphImpactLoading] = useState(false)
  const [codeMapTabOpen, setCodeMapTabOpen] = useState(false)
  const expandedKeysRef = useRef<string[]>([])
  const fileTreeRequestRef = useRef(0)
  const codeGraphImpactRequestRef = useRef(0)
  const autoGitInitProjectRef = useRef<string | null>(null)
  const remoteWriteRefreshTimerRef = useRef<number | null>(null)

  // Multi-tab editor state
  const [openFiles, setOpenFiles] = useState<OpenFile[]>([])
  const [activeFileId, setActiveFileId] = useState<string | null>(null)

  // AI chat state
  const [showChat, setShowChat] = useState(true)
  const [showTerminal, setShowTerminal] = useState(false)
  const [terminalHeight, setTerminalHeight] = useState(TERMINAL_DEFAULT_HEIGHT)
  const [chatLoading, setChatLoading] = useState(false)
  const [chatMode, setChatMode] = useState<ChatMode>('vibe')
  const [chatCollapsed, setChatCollapsed] = useState(false)
  const [chatWidth, setChatWidth] = useState(420)
  const [latestEditorOpenCodeReview, setLatestEditorOpenCodeReview] = useState<OpenCodeReview | null>(null)
  const [activeEditorReviewDiff, setActiveEditorReviewDiff] = useState<OpenCodeReviewDiff | null>(null)
  const chatResizing = useRef(false)
  const terminalResizing = useRef(false)
  const fileTreeResizing = useRef(false)
  const remoteIdeFallbackNoticeRef = useRef(false)
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const activeChatSessionIdRef = useRef<string | null>(null)
  const refreshedCodeGraphSemanticToolIdsRef = useRef<Set<string>>(new Set())
  const recordedBashRunIdsRef = useRef<Set<string>>(new Set())
  const { hasPendingSend: hasPendingModuleChatSend, queueInternalTask: queueInternalModuleTask } =
    useDeferredModuleChatSend({
      chatPanelRef,
      onModeChange: setChatMode,
      onShowChat: () => setShowChat(true),
      ready: Boolean(showChat && id)
    })
  const editorRef = useRef<CodeEditorHandles>(null)
  const editorPanelRef = useRef<HTMLDivElement | null>(null)
  const documentStoreRef = useRef(new CodingDocumentStore())
  const fileTreePanelRef = useRef<HTMLDivElement | null>(null)
  const { dialogNode: pasteConflictDialog, chooseConflictStrategy } = usePasteConflictDialog(t)

  // Modal state
  const [newFileOpen, setNewFileOpen] = useState(false)
  const [newFileName, setNewFileName] = useState('')
  const [newFileIsFolder, setNewFileIsFolder] = useState(false)
  const [newFileSubmitting, setNewFileSubmitting] = useState(false)
  const [runnerExecuting, setRunnerExecuting] = useState(false)
  const [runnerTerminalVersion, setRunnerTerminalVersion] = useState(0)
  const [terminalAutoCreateDefault, setTerminalAutoCreateDefault] = useState(true)
  const [runConfig, setRunConfig] = useState<CodingRunConfig | null>(null)
  const [runConfigLoading, setRunConfigLoading] = useState(false)
  const [environmentReport, setEnvironmentReport] = useState<CodingEnvironmentReport | null>(null)
  const [environmentLoading, setEnvironmentLoading] = useState(false)
  const [activeRunProfileId, setActiveRunProfileId] = useState<string | null>(null)
  const [quickOpenOpen, setQuickOpenOpen] = useState(false)
  const [quickOpenQuery, setQuickOpenQuery] = useState('')
  const [quickOpenActiveIndex, setQuickOpenActiveIndex] = useState(0)
  const [preferredRunnerTerminalId, setPreferredRunnerTerminalId] = useState<string | undefined>(() =>
    id ? `coding-runner-${id}` : undefined
  )

  const applySingleTreeSelection = useCallback((path: string | null) => {
    setSelectedPath(path)
    setSelectedPaths(path ? [path] : [])
    setSelectionAnchorPath(path)
  }, [])

  // Get active file
  const activeOpenFile =
    activeFileId && activeFileId !== CODE_MAP_TAB_ID ? openFiles.find((f) => f.id === activeFileId) : undefined
  const fallbackOpenFile = openFiles[0]
  const isCodeMapActive = activeFileId === CODE_MAP_TAB_ID ? codeMapTabOpen : !activeOpenFile && codeMapTabOpen
  const activeFile = isCodeMapActive
    ? undefined
    : activeOpenFile || (activeFileId === CODE_MAP_TAB_ID ? fallbackOpenFile : undefined)
  const effectiveActiveFileId = isCodeMapActive ? CODE_MAP_TAB_ID : activeFile?.id || activeFileId
  const editorTabsActiveKey =
    effectiveActiveFileId || (isRemoteWorkspace && !useRemoteBuiltinEditor ? '__remote__' : undefined)
  const moduleChatAssistantBusy = chatLoading || hasPendingModuleChatSend
  const moduleChatAssistantBusyRef = useRef(moduleChatAssistantBusy)

  useEffect(() => {
    moduleChatAssistantBusyRef.current = moduleChatAssistantBusy
  }, [moduleChatAssistantBusy])

  const codeGraphPromptContext = useMemo(
    () =>
      formatCodeGraphContextForPrompt({
        graphView: codeGraphView,
        status: codeGraphStatus,
        selectedNodeId: selectedGraphNodeId,
        activeFilePath: activeFile?.path,
        impact: codeGraphImpactResult
      }),
    [activeFile?.path, codeGraphImpactResult, codeGraphStatus, codeGraphView, selectedGraphNodeId]
  )

  const queueCodeGraphOpenCodeTask = useCallback(
    (visiblePrompt: string, taskPrompt: string): boolean => {
      if (moduleChatAssistantBusyRef.current) {
        messageApi.info(t('coding.codeMap.assistantBusy'))
        return false
      }
      const internalPrompt = [CODE_GRAPH_OPEN_CODE_ONLY_RULE, codeGraphPromptContext, '', taskPrompt]
        .filter(Boolean)
        .join('\n\n')
      queueInternalModuleTask(visiblePrompt, internalPrompt, {
        mode: 'vibe',
        includeCurrentContext: true
      })
      return true
    },
    [codeGraphPromptContext, messageApi, queueInternalModuleTask]
  )

  const clearCodeGraphImpact = useCallback(() => {
    codeGraphImpactRequestRef.current += 1
    setCodeGraphImpactLoading(false)
    setCodeGraphImpactResult(null)
  }, [])

  useEffect(() => {
    if (!isCodeMapActive && (codeGraphImpactLoading || codeGraphImpactResult)) {
      clearCodeGraphImpact()
    }
  }, [clearCodeGraphImpact, codeGraphImpactLoading, codeGraphImpactResult, isCodeMapActive])

  const activeFileReviewDecorations = useOpenCodeReviewDecorations(activeEditorReviewDiff)
  useEffect(() => {
    if (!activeFile?.path) {
      if (activeEditorReviewDiff) {
        setActiveEditorReviewDiff(null)
      }
      return
    }

    if (activeEditorReviewDiff && isSameOpenCodeReviewFilePath(activeEditorReviewDiff.file, activeFile.path)) {
      return
    }

    setActiveEditorReviewDiff(findOpenCodeReviewDiffForFile(latestEditorOpenCodeReview, activeFile.path) || null)
  }, [activeEditorReviewDiff, activeFile?.path, latestEditorOpenCodeReview])
  const activeRunnerExtension = useMemo<CodingRunnerExtension | null>(
    () => getCodingRunnerExtension(activeFile?.name || activeFile?.path),
    [activeFile?.name, activeFile?.path]
  )
  const preferredPythonRunnerCommand = useMemo(
    () => getPreferredPythonRunnerCommand(environmentReport, workspaceKind),
    [environmentReport, workspaceKind]
  )
  const activeFileRunnerProfiles = useMemo(
    () =>
      activeRunnerExtension && activeFile?.kind !== 'image'
        ? [buildFileRunnerProfile(activeRunnerExtension, { pythonCommand: preferredPythonRunnerCommand })]
        : [],
    [activeFile?.kind, activeRunnerExtension, preferredPythonRunnerCommand]
  )
  const buildEffectiveRunConfig = useCallback(
    (config: CodingRunConfig | null) =>
      mergeCodingRunProfiles(omitTemporaryFileRunnerProfiles(config), [
        ...(environmentReport?.recommendedProfiles || []),
        ...activeFileRunnerProfiles
      ]),
    [activeFileRunnerProfiles, environmentReport?.recommendedProfiles]
  )
  const effectiveRunConfig = useMemo(() => buildEffectiveRunConfig(runConfig), [buildEffectiveRunConfig, runConfig])
  const runProfiles = effectiveRunConfig.profiles
  const activeRunProfile = useMemo(() => {
    const preferredId = activeRunProfileId || effectiveRunConfig.defaultProfileId
    return runProfiles.find((profile) => profile.id === preferredId) || runProfiles[0] || null
  }, [activeRunProfileId, effectiveRunConfig.defaultProfileId, runProfiles])
  const activeRunProfileLabel = getRunProfileDisplayName(activeRunProfile, t)
  const runnerActionLoading = runnerExecuting

  // 启动项按钮窄空间自适应：它在 Tabs 的 extra 区（flex 不收缩），窄时整条工具栏会
  // 溢出被截断。检测到工具栏溢出就把文字收成仅图标，宽度恢复越过阈值后再展开。
  const runProfileContentRef = useRef<HTMLSpanElement>(null)
  const runProfileLabelRef = useRef<HTMLSpanElement>(null)
  const runProfileReExpandWidthRef = useRef(0)
  const [runProfileIconOnly, setRunProfileIconOnly] = useState(false)

  useEffect(() => {
    const nav = runProfileContentRef.current?.closest('.ant-tabs-nav') as HTMLElement | null
    if (!nav) return

    const evaluate = () => {
      const label = runProfileLabelRef.current
      if (label) {
        if (nav.scrollWidth > nav.clientWidth + 1) {
          runProfileReExpandWidthRef.current = nav.clientWidth + label.offsetWidth + 17
          setRunProfileIconOnly(true)
        }
      } else if (nav.clientWidth >= runProfileReExpandWidthRef.current) {
        setRunProfileIconOnly(false)
      }
    }

    const observer = new ResizeObserver(evaluate)
    observer.observe(nav)
    // 工具栏按钮增减/标签页变化不会改变 nav 自身尺寸，观察 extra 区与标签区补上这类触发
    const extra = nav.querySelector('.ant-tabs-extra-content')
    const wrap = nav.querySelector('.ant-tabs-nav-wrap')
    if (extra) observer.observe(extra)
    if (wrap) observer.observe(wrap)
    evaluate()
    return () => observer.disconnect()
  }, [runProfileIconOnly, activeRunProfileLabel, openFiles.length, codeMapTabOpen, isRemoteWorkspace])
  useEffect(() => {
    setPreferredRunnerTerminalId(id ? `coding-runner-${id}` : undefined)
  }, [id])

  useEffect(() => {
    if (!id || !projectDataPath || !workspaceRoot) {
      setRunConfig(null)
      setEnvironmentReport(null)
      return
    }

    let cancelled = false
    setRunConfigLoading(true)
    void loadCodingRunConfig(id, projectDataPath, workspaceRoot)
      .then((config) => {
        if (cancelled) return
        setRunConfig(config)
        setActiveRunProfileId(config?.defaultProfileId || null)
      })
      .finally(() => {
        if (!cancelled) {
          setRunConfigLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [id, projectDataPath, workspaceRoot, workspaceSelectionKey])

  // Chat panel resize handler
  const handleChatResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      chatResizing.current = true
      const startX = e.clientX
      const startWidth = chatWidth
      const onMouseMove = (ev: MouseEvent) => {
        if (!chatResizing.current) return
        const maxWidth = Math.min(800, Math.round(window.innerWidth * 0.45))
        const newWidth = Math.min(maxWidth, Math.max(300, startWidth - (ev.clientX - startX)))
        setChatWidth(newWidth)
      }
      const onMouseUp = () => {
        chatResizing.current = false
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)
      }
      document.addEventListener('mousemove', onMouseMove)
      document.addEventListener('mouseup', onMouseUp)
    },
    [chatWidth]
  )

  const handleFileTreeResizeStart = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault()
      fileTreeResizing.current = true
      const startX = event.clientX
      const startWidth = fileTreeWidth

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!fileTreeResizing.current) return
        const nextWidth = Math.min(420, Math.max(180, startWidth + (moveEvent.clientX - startX)))
        setFileTreeWidth(nextWidth)
      }

      const onMouseUp = () => {
        fileTreeResizing.current = false
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)
      }

      document.addEventListener('mousemove', onMouseMove)
      document.addEventListener('mouseup', onMouseUp)
    },
    [fileTreeWidth]
  )

  const getTerminalMaxHeight = useCallback(() => {
    const editorPanelHeight = editorPanelRef.current?.clientHeight || window.innerHeight
    return Math.max(
      TERMINAL_MIN_HEIGHT,
      Math.min(TERMINAL_MAX_HEIGHT, editorPanelHeight - EDITOR_MIN_HEIGHT_WITH_TERMINAL - TERMINAL_RESIZE_HANDLE_HEIGHT)
    )
  }, [])

  const handleTerminalResizeStart = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault()
      terminalResizing.current = true
      const startY = event.clientY
      const startHeight = terminalHeight
      const previousCursor = document.body.style.cursor
      const previousUserSelect = document.body.style.userSelect

      document.body.style.cursor = 'row-resize'
      document.body.style.userSelect = 'none'

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!terminalResizing.current) return
        const deltaY = startY - moveEvent.clientY
        const nextHeight = Math.round(
          Math.min(getTerminalMaxHeight(), Math.max(TERMINAL_MIN_HEIGHT, startHeight + deltaY))
        )
        setTerminalHeight(nextHeight)
      }

      const onMouseUp = () => {
        terminalResizing.current = false
        document.body.style.cursor = previousCursor
        document.body.style.userSelect = previousUserSelect
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)
      }

      document.addEventListener('mousemove', onMouseMove)
      document.addEventListener('mouseup', onMouseUp)
    },
    [getTerminalMaxHeight, terminalHeight]
  )

  useEffect(() => {
    const handleResize = () => {
      setTerminalHeight((height) => Math.min(height, getTerminalMaxHeight()))
    }

    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [getTerminalMaxHeight])

  useShortcut(
    'project_editor_search',
    () => {
      if (!activeFile || (isRemoteWorkspace && !useRemoteBuiltinEditor)) {
        return
      }

      const activeElement = document.activeElement as HTMLElement | null
      const isInsideCodeMirror = Boolean(activeElement?.closest('.cm-editor'))
      const isPlainInput =
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        activeElement instanceof HTMLSelectElement ||
        activeElement?.isContentEditable

      if (isPlainInput && !isInsideCodeMirror) {
        return
      }

      editorRef.current?.openSearch?.()
    },
    {
      enableOnFormTags: true,
      // the code editor is a contenteditable; without this Ctrl+F only worked with the focus outside it
      enableOnContentEditable: true,
      enabled: !!activeFile && (!isRemoteWorkspace || useRemoteBuiltinEditor),
      description: 'project_editor_search'
    }
  )

  const resetWorkspaceView = useCallback(() => {
    codeGraphImpactRequestRef.current += 1
    setFileTree([])
    setFileTreeResolvedOnce(false)
    setExpandedKeys([])
    applySingleTreeSelection(null)
    setOpenFiles([])
    setActiveFileId(null)
    documentStoreRef.current.clear()
    setRunConfig(null)
    setEnvironmentReport(null)
    setQuickOpenOpen(false)
    setQuickOpenQuery('')
    setShowTerminal(false)
    setLeftPanelMode('files')
    setCodeGraphStatus(null)
    setCodeGraphView(null)
    setCodeGraphImpactLoading(false)
    setCodeGraphImpactResult(null)
    setSelectedGraphNodeId(null)
    setCodeMapTabOpen(false)
  }, [applySingleTreeSelection])

  const loadWorkspaceState = useCallback(async () => {
    if (!id || !projectDataPath) {
      setWorkspaceProfiles([])
      setActiveWorkspace(null)
      return
    }

    try {
      const [profiles, workspace] = await Promise.all([
        CodingWorkspaceGateway.listProfiles(id),
        CodingWorkspaceGateway.getActiveWorkspace(id, projectDataPath)
      ])
      setWorkspaceProfiles(profiles)
      setActiveWorkspace(workspace)
    } catch {
      setWorkspaceProfiles([])
      setActiveWorkspace(null)
    }
  }, [id, projectDataPath])

  useEffect(() => {
    void loadWorkspaceState()
  }, [loadWorkspaceState])

  useEffect(() => {
    if (!id || !projectDataPath || workspaceKind === 'remote') {
      return
    }
    if (autoGitInitProjectRef.current === projectDataPath) {
      return
    }

    autoGitInitProjectRef.current = projectDataPath
    let cancelled = false

    void ProjectService.ensureGitReady({ id, dataPath: projectDataPath })
      .then(() => {
        if (cancelled) {
          return
        }
      })
      .catch((error) => {
        logger.warn('Failed to auto initialize Git repository for project', error as Error, {
          projectId: id,
          projectDataPath
        })
        if (autoGitInitProjectRef.current === projectDataPath) {
          autoGitInitProjectRef.current = null
        }
      })

    return () => {
      cancelled = true
    }
  }, [id, projectDataPath, workspaceKind])

  const loadCodeGraph = useCallback(
    async (options?: { silent?: boolean; ensureFilePaths?: string[] }) => {
      if (!id || !projectDataPath || !workspaceRoot) {
        setCodeGraphStatus(null)
        setCodeGraphView(null)
        setSelectedGraphNodeId(null)
        return
      }

      if (!options?.silent) {
        setCodeGraphLoading(true)
      }

      try {
        const status = await CodingWorkspaceGateway.codeGraphStatus(id, projectDataPath)
        setCodeGraphStatus(status)

        if (!status.supported || !status.exists) {
          setCodeGraphView(null)
          setSelectedGraphNodeId(null)
          return
        }

        const graphResult = await CodingWorkspaceGateway.codeGraphGetGraph(id, projectDataPath, {
          includeDetails: true,
          maxNodes: 900,
          maxEdges: 1800,
          ensureFilePaths: options?.ensureFilePaths
        })
        setCodeGraphView(graphResult)
        setCodeGraphStatus(graphResult.status)
        setSelectedGraphNodeId((current) => {
          if (current && graphResult.graph.nodes.some((node) => node.id === current)) {
            return current
          }
          return (
            graphResult.graph.summary.entryNodeIds[0] ||
            graphResult.graph.summary.keyNodeIds[0] ||
            graphResult.graph.nodes[0]?.id ||
            null
          )
        })
      } catch (error) {
        logger.warn('Failed to load code graph', error as Error, { projectId: id, workspaceRoot })
        setCodeGraphView(null)
        setCodeGraphStatus({
          status: 'failed',
          supported: workspaceKind !== 'remote',
          exists: false,
          workspaceRoot,
          error: error instanceof Error ? error.message : String(error)
        })
      } finally {
        if (!options?.silent) {
          setCodeGraphLoading(false)
        }
      }
    },
    [id, projectDataPath, workspaceKind, workspaceRoot]
  )

  useEffect(() => {
    setCodeGraphView(null)
    setCodeGraphStatus(null)
    clearCodeGraphImpact()
    setSelectedGraphNodeId(null)
    if (!id || !projectDataPath || !workspaceRoot) {
      return
    }
    void loadCodeGraph({ silent: true })
  }, [clearCodeGraphImpact, id, loadCodeGraph, projectDataPath, workspaceRoot, workspaceSelectionKey])

  const patchCodeGraphAfterFiles = useCallback(
    async (files: Array<string | CodeGraphPatchFileEntry>, mutation: CodeGraphPatchMutation) => {
      if (!id || !projectDataPath || !workspaceRoot || workspaceKind === 'remote' || files.length === 0) {
        return
      }

      try {
        const status = codeGraphStatus?.workspaceRoot
          ? codeGraphStatus
          : await CodingWorkspaceGateway.codeGraphStatus(id, projectDataPath)
        setCodeGraphStatus(status)
        if (!status.supported || !status.exists) {
          return
        }

        const result = await CodingWorkspaceGateway.codeGraphPatchFiles(id, projectDataPath, {
          files,
          mutation
        })
        setCodeGraphStatus(result.status)
        if (result.graphUpdated) {
          await loadCodeGraph({ silent: true })
        }
        if (result.error) {
          logger.warn('Code graph patch completed with warning', {
            mutation,
            files,
            error: result.error
          })
        }
      } catch (error) {
        logger.warn('Code graph patch failed after file mutation', error as Error, { mutation, files })
      }
    },
    [codeGraphStatus, id, loadCodeGraph, projectDataPath, workspaceKind, workspaceRoot]
  )

  useEffect(() => {
    remoteIdeFallbackNoticeRef.current = false
    setPreferRemoteBuiltinEditor(false)
    remoteIdeErrorTextRef.current = ''
  }, [workspaceSelectionKey])

  useEffect(() => {
    dispatch(
      setMCPServerActive({
        id: remoteWorkspaceMcpId,
        isActive: isRemoteWorkspace
      })
    )
  }, [dispatch, isRemoteWorkspace, remoteWorkspaceMcpId])

  const loadDirectoryChildren = useCallback(
    async (rootPath: string, dirPath: string): Promise<NotesTreeNode[]> => {
      if (!id || !projectDataPath) {
        return []
      }

      const entryPaths = await CodingWorkspaceGateway.listDirectory(id, projectDataPath, dirPath)
      const uniqueEntryPaths = Array.from(new Set(entryPaths.map((entryPath) => normalizeTreePath(entryPath)))).filter(
        (entryPath) => !LAZY_TREE_IGNORED_DIR_NAMES.has(getPathName(entryPath))
      )
      const settledEntries = await Promise.allSettled(
        uniqueEntryPaths.map(async (entryPath) => {
          const isDirectory = await CodingWorkspaceGateway.isDirectory(id, projectDataPath, entryPath)
          return createShallowTreeNode(rootPath, entryPath, isDirectory)
        })
      )

      return sortTreeNodes(settledEntries.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])))
    },
    [id, projectDataPath]
  )

  const loadFileTree = useCallback(
    async (workspaceOverride?: ActiveCodingWorkspace | null, expandedPathsOverride?: string[]) => {
      if (!id || !projectDataPath) {
        return
      }

      const requestId = ++fileTreeRequestRef.current
      setFileTreeLoading(true)
      const workspace =
        workspaceOverride || activeWorkspace || (await CodingWorkspaceGateway.getActiveWorkspace(id, projectDataPath))
      // 本地工作区按当前作用域决定根目录（模块 codes/ 或整个项目根）
      const effectiveRootPath = workspace.kind === 'local' ? localExplorerRoot : workspace.rootPath

      try {
        if (workspace.kind === 'local') {
          await CodingWorkspaceGateway.ensureWorkspaceRoot(id, projectDataPath)
        }

        let nodes = await loadDirectoryChildren(effectiveRootPath, effectiveRootPath)
        const expandedFolderPaths = Array.from(
          new Set((expandedPathsOverride || expandedKeysRef.current).map((entryPath) => normalizeTreePath(entryPath)))
        ).sort((left, right) => getTreePathDepth(left) - getTreePathDepth(right))

        for (const folderPath of expandedFolderPaths) {
          const folderName = getPathName(folderPath)
          if (LAZY_TREE_IGNORED_DIR_NAMES.has(folderName)) {
            continue
          }
          // 单个目录列举失败（已删除/无权限/残留的过期展开键）只跳过该目录，
          // 不能让整棵树跌回"只有根目录"的降级态——那会表现为所有文件夹点开全是空的
          try {
            const children = await loadDirectoryChildren(effectiveRootPath, folderPath)
            nodes = replaceTreeChildren(nodes, folderPath, children)
          } catch (error) {
            logger.warn('Failed to load children for expanded folder, skipping', {
              folderPath,
              error: error instanceof Error ? error.message : String(error)
            })
          }
        }

        if (requestId === fileTreeRequestRef.current) {
          setFileTree(nodes)
        }
      } catch {
        if (workspace.kind === 'local') {
          try {
            const nodes = await loadDirectoryChildren(effectiveRootPath, effectiveRootPath)
            if (requestId === fileTreeRequestRef.current) {
              setFileTree(nodes)
            }
            return
          } catch {
            // ignore fallback failure
          }
        }
        if (requestId === fileTreeRequestRef.current) {
          setFileTree([])
        }
      } finally {
        if (requestId === fileTreeRequestRef.current) {
          setFileTreeLoading(false)
          setFileTreeResolvedOnce(true)
        }
      }
    },
    [activeWorkspace, id, loadDirectoryChildren, localExplorerRoot, projectDataPath]
  )

  useEffect(() => {
    void loadFileTree()
  }, [loadFileTree])

  // 切换文件浏览器作用域（模块/项目）时，折叠已展开节点并重新加载，避免残留跨作用域的展开态
  const prevExplorerScopeRef = useRef(explorerScope)
  useEffect(() => {
    if (prevExplorerScopeRef.current === explorerScope) return
    prevExplorerScopeRef.current = explorerScope
    setExpandedKeys([])
  }, [explorerScope])

  useEffect(() => {
    const existingPaths = new Set(flattenTreeNodes(fileTree).map((node) => normalizeTreePath(node.externalPath)))
    const nextSelectedPaths = selectedPaths.filter((path) => existingPaths.has(normalizeTreePath(path)))
    const selectionChanged =
      nextSelectedPaths.length !== selectedPaths.length ||
      nextSelectedPaths.some((path, index) => path !== selectedPaths[index])

    if (selectionChanged) {
      setSelectedPaths(nextSelectedPaths)
    }

    if (selectedPath && !existingPaths.has(normalizeTreePath(selectedPath))) {
      setSelectedPath(nextSelectedPaths[nextSelectedPaths.length - 1] || null)
    }

    if (selectionAnchorPath && !existingPaths.has(normalizeTreePath(selectionAnchorPath))) {
      setSelectionAnchorPath(nextSelectedPaths[nextSelectedPaths.length - 1] || null)
    }
  }, [fileTree, selectedPath, selectedPaths, selectionAnchorPath])

  // File watcher: 实时刷新文件树和已打开文件内容
  const openFilesRef = useRef(openFiles)
  const activeFileIdRef = useRef(activeFileId)
  const codeMapTabOpenRef = useRef(codeMapTabOpen)
  const pendingOpenFileRequestTokenRef = useRef<string | null>(null)
  openFilesRef.current = openFiles
  activeFileIdRef.current = activeFileId
  codeMapTabOpenRef.current = codeMapTabOpen
  expandedKeysRef.current = expandedKeys

  useEffect(() => {
    if (activeFileId === CODE_MAP_TAB_ID) {
      if (!codeMapTabOpen) {
        setActiveFileId(openFiles[0]?.id || null)
      }
      return
    }

    if (activeFileId && !openFiles.some((file) => file.id === activeFileId)) {
      setActiveFileId(getCodeMapAwareFallbackCodingEditorTabId(openFiles, codeMapTabOpen))
      return
    }

    if (!activeFileId && codeMapTabOpen) {
      setActiveFileId(CODE_MAP_TAB_ID)
    }
  }, [activeFileId, codeMapTabOpen, openFiles])

  const captureActiveEditorViewState = useCallback(() => {
    const currentActiveFileId = activeFileIdRef.current
    if (!currentActiveFileId) {
      return
    }
    const currentFile = openFilesRef.current.find((file) => file.id === currentActiveFileId)
    if (!currentFile || currentFile.kind === 'image') {
      return
    }
    const viewState = editorRef.current?.captureViewState?.()
    if (!viewState) {
      return
    }
    documentStoreRef.current.saveViewState(workspaceSelectionKey, currentFile.path, viewState)
    setOpenFiles((files) => files.map((file) => (file.id === currentActiveFileId ? { ...file, viewState } : file)))
  }, [workspaceSelectionKey])

  const activateEditorFile = useCallback(
    (fileId: string) => {
      captureActiveEditorViewState()
      if (fileId !== CODE_MAP_TAB_ID) {
        clearCodeGraphImpact()
      }
      setActiveFileId(fileId)
      setOpenFiles((files) => touchCodingEditorTab(files, fileId))
    },
    [captureActiveEditorViewState, clearCodeGraphImpact]
  )

  // 在代码地图中定位并居中某个节点：写入 store 的 pendingFocusNodeId，
  // 由 dashboard 在图就绪(setGraph)后消费——直接 navigateToNode 会被 setGraph 的选中重置冲掉
  const focusCodeMapNode = useCallback((nodeId: string) => {
    useDashboardStore.getState().requestNodeFocus(nodeId)
  }, [])

  // 按绝对路径找当前文件对应的代码地图文件节点
  const findFileNodeInCodeGraph = useCallback(
    (filePath: string) => {
      const nodes = codeGraphView?.graph?.nodes
      if (!nodes || !filePath) return null
      const normalized = filePath.replace(/\\/g, '/')
      return (
        nodes.find((node) => node.type === 'file' && node.absolutePath?.replace(/\\/g, '/') === normalized) ||
        nodes.find((node) => node.type === 'file' && node.path && normalized.endsWith(node.path.replace(/\\/g, '/'))) ||
        null
      )
    },
    [codeGraphView]
  )

  // 按 符号名 + 文件 + 最近行号 找符号节点（function/class 等）
  const findSymbolNodeInCodeGraph = useCallback(
    (filePath: string, symbolName: string, line?: number) => {
      const nodes = codeGraphView?.graph?.nodes
      if (!nodes || !symbolName) return null
      const normalized = filePath.replace(/\\/g, '/')
      const candidates = nodes.filter(
        (node) =>
          node.symbolName === symbolName &&
          (node.absolutePath?.replace(/\\/g, '/') === normalized ||
            (node.path && normalized.endsWith(node.path.replace(/\\/g, '/'))))
      )
      if (candidates.length === 0) return null
      if (typeof line === 'number') {
        return candidates
          .slice()
          .sort((left, right) => Math.abs((left.startLine ?? 0) - line) - Math.abs((right.startLine ?? 0) - line))[0]
      }
      return candidates[0]
    },
    [codeGraphView]
  )

  const handleOpenCodeMap = useCallback(
    (options?: { load?: boolean; focusNodeId?: string }) => {
      captureActiveEditorViewState()
      setCodeMapTabOpen(true)
      setActiveFileId(CODE_MAP_TAB_ID)
      const shouldLoad = options?.load ?? !codeGraphView
      if (shouldLoad) {
        void loadCodeGraph()
      }
      if (options?.focusNodeId) {
        focusCodeMapNode(options.focusNodeId)
      }
    },
    [captureActiveEditorViewState, codeGraphView, focusCodeMapNode, loadCodeGraph]
  )

  // 编辑器顶部"代码地图"按钮：打开地图并定位到当前文件对应节点。
  // 图未加载、或该文件节点被 maxNodes 截断掉时，携带 ensureFilePaths 重新加载并按路径聚焦。
  const handleOpenCodeMapForActiveFile = useCallback(() => {
    const filePath = activeFile?.path
    if (!filePath) {
      handleOpenCodeMap()
      return
    }
    const fileNode = findFileNodeInCodeGraph(filePath)
    if (fileNode) {
      handleOpenCodeMap({ focusNodeId: fileNode.id })
      return
    }
    captureActiveEditorViewState()
    setCodeMapTabOpen(true)
    setActiveFileId(CODE_MAP_TAB_ID)
    useDashboardStore.getState().requestNodeFocusByPath(filePath)
    void loadCodeGraph({ silent: Boolean(codeGraphView), ensureFilePaths: [filePath] })
  }, [
    activeFile?.path,
    captureActiveEditorViewState,
    codeGraphView,
    findFileNodeInCodeGraph,
    handleOpenCodeMap,
    loadCodeGraph
  ])

  const handleCloseCodeMapTab = useCallback(() => {
    captureActiveEditorViewState()
    clearCodeGraphImpact()
    setCodeMapTabOpen(false)
    if (activeFileIdRef.current === CODE_MAP_TAB_ID) {
      setActiveFileId(openFilesRef.current[0]?.id || null)
    }
  }, [captureActiveEditorViewState, clearCodeGraphImpact])

  const pinOpenFile = useCallback((fileId: string) => {
    setOpenFiles((files) => pinCodingEditorTab(files, fileId))
  }, [])

  useEffect(() => {
    const file = openFilesRef.current.find((candidate) => candidate.id === activeFileId)
    if (!file || file.kind === 'image') {
      return
    }
    const viewState = file.viewState || documentStoreRef.current.get(workspaceSelectionKey, file.path)?.viewState
    let cancelled = false
    let secondFrame: number | undefined
    const firstFrame = requestAnimationFrame(() => {
      if (cancelled) {
        return
      }
      window.dispatchEvent(new Event('resize'))
      if (viewState) {
        editorRef.current?.restoreViewState?.(viewState)
      }
      editorRef.current?.focus?.()
      secondFrame = requestAnimationFrame(() => {
        if (!cancelled) {
          window.dispatchEvent(new Event('resize'))
        }
      })
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(firstFrame)
      if (secondFrame !== undefined) {
        cancelAnimationFrame(secondFrame)
      }
    }
  }, [activeFileId, workspaceSelectionKey])

  useEffect(() => {
    if (!id || !projectDataPath || !localCodingDir || isRemoteWorkspace) return

    let cancelled = false
    // 目录可能尚未创建（如从选题下载/AI 初始化新建、缺 codes/ 目录），先确保存在再监听，
    // 否则 startFileWatcher 会抛 "Directory does not exist" 并成为未捕获的 promise 异常。
    void (async () => {
      try {
        await window.api.file.mkdir(localCodingDir)
      } catch {
        // ignore：目录已存在或无法创建都不应阻断
      }
      if (cancelled) return
      try {
        await window.api.file.startFileWatcher(localCodingDir, {
          watchExtensions: [],
          debounceMs: 500,
          maxDepth: 10
        })
        if (!cancelled) {
          void loadFileTree()
        }
      } catch (error) {
        logger.warn('Failed to start coding file watcher', error as Error)
      }
    })()

    const handleFileChange = (data: FileChangeEvent) => {
      const { eventType, filePath } = data

      if (['add', 'unlink', 'addDir', 'unlinkDir', 'refresh'].includes(eventType)) {
        void loadFileTree()
      }

      if (eventType === 'change') {
        void loadFileTree()
        const normalizedPath = filePath.replace(/\\/g, '/')
        const openFile = openFilesRef.current.find((f) => f.path.replace(/\\/g, '/') === normalizedPath)
        if (openFile && !openFile.modified) {
          const readToken = documentStoreRef.current.beginRead(workspaceSelectionKey, openFile.path)
          void CodingWorkspaceGateway.readTextDocument(id, projectDataPath, openFile.path)
            .then((result) => {
              const document = documentStoreRef.current.applyRead(readToken, result)
              if (document && document.content !== openFile.content) {
                setOpenFiles((files) =>
                  files.map((f) =>
                    f.id === openFile.id
                      ? {
                          ...f,
                          content: document.content,
                          modified: false,
                          mtimeMs: document.mtimeMs,
                          size: document.size
                        }
                      : f
                  )
                )
              }
            })
            .catch(() => {
              documentStoreRef.current.failRead(readToken, 'file may have been deleted')
              /* file may have been deleted */
            })
        }
      }
    }

    const cleanup = window.api.file.onFileChange(handleFileChange)

    return () => {
      cancelled = true
      cleanup()
      window.api.file.stopFileWatcher()
    }
  }, [id, isRemoteWorkspace, loadFileTree, localCodingDir, projectDataPath, workspaceSelectionKey])

  useEffect(() => {
    const handleWorkingFileDiffSaved = (event: Event) => {
      const detail = getWorkingFileDiffSavedDetail(event)
      if (!detail) {
        return
      }

      const normalizedTargetPath = normalizeTreePath(detail.filePath)
      const openFile = openFilesRef.current.find((file) => normalizeTreePath(file.path) === normalizedTargetPath)
      if (!openFile || openFile.kind === 'image') {
        return
      }

      void loadFileTree()

      if (openFile.modified) {
        messageApi.warning({
          key: `coding-working-diff-saved-${openFile.id}`,
          content: t('coding.externalChangeKeptEdits', '文件已在差异窗口保存；当前标签有未保存修改，已保留编辑器内容。')
        })
        return
      }

      documentStoreRef.current.updateContent(workspaceSelectionKey, openFile.path, detail.content)
      documentStoreRef.current.markSaved(workspaceSelectionKey, openFile.path, {
        mtimeMs: detail.mtimeMs,
        size: detail.size,
        version: detail.mtimeMs
      })
      setOpenFiles((files) =>
        files.map((file) =>
          normalizeTreePath(file.path) === normalizedTargetPath
            ? {
                ...file,
                content: detail.content,
                modified: false,
                mtimeMs: detail.mtimeMs ?? file.mtimeMs,
                size: detail.size ?? file.size
              }
            : file
        )
      )
    }

    window.addEventListener(WORKING_FILE_DIFF_SAVED_EVENT, handleWorkingFileDiffSaved)
    return () => {
      window.removeEventListener(WORKING_FILE_DIFF_SAVED_EVENT, handleWorkingFileDiffSaved)
    }
  }, [loadFileTree, messageApi, t, workspaceSelectionKey])

  useEffect(() => {
    if (!id || !projectDataPath || !isRemoteWorkspace || activeWorkspace?.kind !== 'remote') {
      return
    }

    const unsubscribe = EventEmitter.on(
      EVENT_NAMES.CODING_REMOTE_FILE_WRITTEN,
      (payload: CodingRemoteFileWrittenEvent) => {
        if (
          payload.projectId !== id ||
          payload.projectDataPath !== projectDataPath ||
          payload.profileId !== activeWorkspace.profileId
        ) {
          return
        }

        if (remoteWriteRefreshTimerRef.current) {
          window.clearTimeout(remoteWriteRefreshTimerRef.current)
        }
        remoteWriteRefreshTimerRef.current = window.setTimeout(() => {
          remoteWriteRefreshTimerRef.current = null
          void loadFileTree(activeWorkspace)
        }, 180)

        const normalizedTargetPath = normalizeTreePath(payload.filePath)
        const openFile = openFilesRef.current.find((file) => normalizeTreePath(file.path) === normalizedTargetPath)
        if (!openFile || openFile.modified) {
          return
        }

        const readToken = documentStoreRef.current.beginRead(workspaceSelectionKey, openFile.path)
        void CodingWorkspaceGateway.readTextDocument(id, projectDataPath, openFile.path)
          .then((result) => {
            const document = documentStoreRef.current.applyRead(readToken, result)
            if (document && document.content !== openFile.content) {
              setOpenFiles((files) =>
                files.map((file) =>
                  file.id === openFile.id
                    ? {
                        ...file,
                        content: document.content,
                        modified: false,
                        mtimeMs: document.mtimeMs,
                        size: document.size
                      }
                    : file
                )
              )
            }
          })
          .catch(() => {
            documentStoreRef.current.failRead(readToken, 'remote refresh failed')
            // ignore remote refresh errors while file is being rewritten
          })
      }
    )

    return () => {
      unsubscribe()
      if (remoteWriteRefreshTimerRef.current) {
        window.clearTimeout(remoteWriteRefreshTimerRef.current)
        remoteWriteRefreshTimerRef.current = null
      }
    }
  }, [activeWorkspace, id, isRemoteWorkspace, loadFileTree, projectDataPath, workspaceSelectionKey])

  const handleTreeExpand = useCallback(
    (nextExpandedKeys: string[]) => {
      setExpandedKeys(nextExpandedKeys)
      void loadFileTree(undefined, nextExpandedKeys)
    },
    [loadFileTree]
  )

  const revealPathInTree = useCallback(
    (path?: string | null, options?: { includeSelf?: boolean }) => {
      if (!path) {
        return
      }
      const nextExpandedKeys = ensureExpandedForPath(expandedKeysRef.current, path, {
        workspaceRoot,
        includeSelf: options?.includeSelf
      })
      handleTreeExpand(nextExpandedKeys)
      const normalizedPath = normalizeTreePath(path)
      setAutoRevealPath(null)
      requestAnimationFrame(() => {
        setAutoRevealPath(normalizedPath)
      })
    },
    [handleTreeExpand, workspaceRoot]
  )

  const prefetchSiblingTextDocuments = useCallback(
    async (filePath: string) => {
      if (!id || !projectDataPath) {
        return
      }
      const parentPath = filePath.replace(/[\\/][^\\/]+$/, '')
      if (!parentPath) {
        return
      }

      const siblingPaths = await CodingWorkspaceGateway.listDirectory(id, projectDataPath, parentPath).catch(() => [])
      const candidates = siblingPaths
        .filter((entryPath) => normalizeTreePath(entryPath) !== normalizeTreePath(filePath))
        .filter((entryPath) => PREFETCH_TEXT_EXTENSIONS.has(getPathExtension(entryPath)))
        .slice(0, isRemoteWorkspace ? 3 : 6)

      await Promise.allSettled(
        candidates.map(async (entryPath) => {
          if (documentStoreRef.current.get(workspaceSelectionKey, entryPath)) {
            return
          }
          const isDirectory = await CodingWorkspaceGateway.isDirectory(id, projectDataPath, entryPath).catch(() => true)
          if (isDirectory) {
            return
          }
          const token = documentStoreRef.current.beginRead(workspaceSelectionKey, entryPath)
          try {
            const result = await CodingWorkspaceGateway.readTextDocument(id, projectDataPath, entryPath)
            documentStoreRef.current.applyRead(token, result)
          } catch (error) {
            documentStoreRef.current.failRead(token, error)
          }
        })
      )
    },
    [id, isRemoteWorkspace, projectDataPath, workspaceSelectionKey]
  )

  const refreshOpenFileFromWorkspace = useCallback(
    async (filePath: string, options?: { revealInIde?: boolean }): Promise<void> => {
      if (!id || !projectDataPath || !filePath) {
        return
      }

      try {
        const readToken = documentStoreRef.current.beginRead(workspaceSelectionKey, filePath)
        const refreshedDocument = documentStoreRef.current.applyRead(
          readToken,
          await CodingWorkspaceGateway.readTextDocument(id, projectDataPath, filePath)
        )
        if (!refreshedDocument) {
          return
        }
        setOpenFiles((files) =>
          files.map((file) =>
            file.path === filePath && !file.modified
              ? {
                  ...file,
                  content: refreshedDocument.content,
                  modified: false,
                  mtimeMs: refreshedDocument.mtimeMs,
                  size: refreshedDocument.size
                }
              : file
          )
        )

        if (options?.revealInIde && isRemoteWorkspace && !useRemoteBuiltinEditor) {
          await CodingWorkspaceGateway.openFileInIde(id, projectDataPath, filePath)
        }
      } catch (error) {
        console.debug('Failed to refresh file from workspace:', filePath, error)
      }
    },
    [id, isRemoteWorkspace, projectDataPath, useRemoteBuiltinEditor, workspaceSelectionKey]
  )

  // Open file in tab
  const handleOpenFile = useCallback(
    async (filePath: string, options?: { isDirectory?: boolean; pinned?: boolean; preview?: boolean }) => {
      if (!id || !projectDataPath) {
        return false
      }

      if (options?.isDirectory === true) {
        return false
      }

      if (options?.isDirectory !== false) {
        try {
          const isDir = await CodingWorkspaceGateway.isDirectory(id, projectDataPath, filePath)
          if (isDir) {
            return false
          }
        } catch {
          // ignore type probe failure
        }
      }

      const existing = openFiles.find((f) => f.path === filePath)
      if (existing) {
        if (options?.pinned) {
          pinOpenFile(existing.id)
        }
        activateEditorFile(existing.id)
        applySingleTreeSelection(filePath)
        revealPathInTree(filePath)
        if (isRemoteWorkspace) {
          setOpeningFilePath(filePath)
          try {
            await refreshOpenFileFromWorkspace(filePath, { revealInIde: !useRemoteBuiltinEditor })
          } finally {
            setOpeningFilePath((current) => (current === filePath ? null : current))
          }
        }
        void prefetchSiblingTextDocuments(filePath)
        return true
      }

      if (!isRemoteWorkspace) {
        if (isPreviewableImageFile(filePath)) {
          const name = filePath.split(/[\\/]/).pop() || ''
          const newFile: OpenFile = {
            id: uuid(),
            kind: 'image',
            path: filePath,
            name,
            content: '',
            modified: false,
            pinned: options?.pinned ?? !options?.preview,
            preview: options?.preview === true && !options?.pinned,
            url: toFileRenderUri(filePath)
          }
          const openResult = openCodingEditorTab(openFilesRef.current, newFile, {
            pinned: options?.pinned ?? !options?.preview,
            preview: options?.preview
          })
          captureActiveEditorViewState()
          setOpenFiles(openResult.tabs)
          setActiveFileId(openResult.activeId)
          applySingleTreeSelection(filePath)
          revealPathInTree(filePath)
          return true
        }

        const supported = await canOpenLocalCodingFile(filePath, isTextFile)
        if (!supported) {
          const relativePath = getRelativeWorkspacePath(filePath, workspaceRoot) || filePath
          const fileName = filePath.split(/[\\/]/).pop() || filePath
          modal.warning({
            title: t('coding.unsupportedFileTitle', '该文件暂不支持在一秒编程中直接打开'),
            width: 560,
            content: (
              <div>
                <div>
                  {t(
                    'coding.unsupportedFileDescription',
                    '当前文件看起来不是可直接编辑的纯文本文件，已阻止在编辑器中加载，避免出现长时间遮罩或无响应体感。'
                  )}
                </div>
                <div style={{ marginTop: 12 }}>
                  <strong>{t('coding.unsupportedFileName', '文件')}</strong>
                  {`：${fileName}`}
                </div>
                <div>
                  <strong>{t('coding.unsupportedFilePath', '路径')}</strong>
                  {`：${relativePath}`}
                </div>
                <div style={{ marginTop: 12 }}>
                  <strong>{t('coding.supportedFileTypes', '支持直接打开的常见类型')}</strong>
                </div>
                <ul style={{ margin: '8px 0 0', paddingInlineStart: 20 }}>
                  {supportedOpenTypeDescriptions.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            )
          })
          return false
        }
      }

      setOpeningFilePath(filePath)
      const cachedDocument = documentStoreRef.current.get(workspaceSelectionKey, filePath)
      const readToken = cachedDocument ? null : documentStoreRef.current.beginRead(workspaceSelectionKey, filePath)
      try {
        const resolvedDocument =
          cachedDocument ||
          documentStoreRef.current.applyRead(
            readToken!,
            await CodingWorkspaceGateway.readTextDocument(id, projectDataPath, filePath)
          )
        if (!resolvedDocument) {
          return false
        }
        const name = filePath.split(/[/]/).pop() || ''
        const newFile: OpenFile = {
          id: uuid(),
          path: filePath,
          name,
          content: resolvedDocument.content,
          modified: resolvedDocument.dirty,
          pinned: options?.pinned ?? !options?.preview,
          preview: options?.preview === true && !options?.pinned,
          mtimeMs: resolvedDocument.mtimeMs,
          size: resolvedDocument.size,
          viewState: resolvedDocument.viewState
        }
        const openResult = openCodingEditorTab(openFilesRef.current, newFile, {
          pinned: options?.pinned ?? !options?.preview,
          preview: options?.preview
        })
        captureActiveEditorViewState()
        setOpenFiles(openResult.tabs)
        setActiveFileId(openResult.activeId)
        applySingleTreeSelection(filePath)
        revealPathInTree(filePath)
        if (isRemoteWorkspace && !useRemoteBuiltinEditor) {
          await CodingWorkspaceGateway.openFileInIde(id, projectDataPath, filePath)
        }
        void prefetchSiblingTextDocuments(filePath)
        return true
      } catch (err) {
        if (readToken) {
          documentStoreRef.current.failRead(readToken, err)
        }
        console.debug('Cannot open file:', filePath, err)
        return false
      } finally {
        setOpeningFilePath((current) => (current === filePath ? null : current))
      }
    },
    [
      activateEditorFile,
      applySingleTreeSelection,
      captureActiveEditorViewState,
      id,
      isRemoteWorkspace,
      openFiles,
      pinOpenFile,
      prefetchSiblingTextDocuments,
      projectDataPath,
      refreshOpenFileFromWorkspace,
      supportedOpenTypeDescriptions,
      t,
      revealPathInTree,
      useRemoteBuiltinEditor,
      workspaceSelectionKey,
      workspaceRoot,
      modal
    ]
  )

  const scrollEditorToLineWhenReady = useCallback((line: number, expectedContent?: string) => {
    const normalizedExpected = expectedContent === undefined ? undefined : normalizeCodingContent(expectedContent)

    const attemptScroll = (attempt: number) => {
      const editorContent = editorRef.current?.getValue?.()
      const normalizedEditorContent = editorContent === undefined ? undefined : normalizeCodingContent(editorContent)
      const editorReady =
        normalizedExpected === undefined || normalizedEditorContent === normalizedExpected || attempt >= 16

      if (editorReady) {
        editorRef.current?.scrollToLine?.(line, { highlight: true })
        return
      }

      window.setTimeout(() => attemptScroll(attempt + 1), 50)
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => attemptScroll(0))
    })
  }, [])

  const handleOpenWorkspaceSearchMatch = useCallback(
    async (match: { filePath: string; lineNumber: number }) => {
      revealPathInTree(match.filePath)
      const opened = await handleOpenFile(match.filePath)

      if (!opened || (isRemoteWorkspace && !useRemoteBuiltinEditor)) {
        return
      }

      scrollEditorToLineWhenReady(match.lineNumber)
    },
    [handleOpenFile, isRemoteWorkspace, revealPathInTree, scrollEditorToLineWhenReady, useRemoteBuiltinEditor]
  )

  const loadCodeMapGitChangeSnapshot = useCallback(async (): Promise<CodeMapGitChangeSnapshot> => {
    if (!id || !projectDataPath || !workspaceRoot || workspaceKind === 'remote') {
      return {
        available: false,
        changedFiles: [],
        diffText: '',
        error: t('coding.codeMap.remoteGitUnsupported')
      }
    }

    try {
      let repoInfo = await window.api.git.getRepoInfo(projectDataPath)
      if (!repoInfo?.isRepo) {
        await ProjectService.ensureGitReady({ id, dataPath: projectDataPath })
        repoInfo = await window.api.git.getRepoInfo(projectDataPath)
      }
      const repoPath = repoInfo?.rootPath || projectDataPath
      const scopePath = getGitPathScope(repoPath, workspaceRoot)
      const statusFiles = filterGitStatusDetailsForWorkspace(
        (await window.api.git.statusDetailed(repoPath)) as CodingGitStatusDetail[],
        repoPath,
        workspaceRoot
      )
      const [worktreeDiff, stagedDiff] = await Promise.all([
        window.api.git.diff(repoPath, { filePath: scopePath }).catch(() => ''),
        window.api.git.diff(repoPath, { filePath: scopePath, staged: true }).catch(() => '')
      ])
      const changedFiles = statusFiles.flatMap((item) => {
        const currentPath = joinCodingPath(repoPath, item.path)
        return item.renamedFrom ? [joinCodingPath(repoPath, item.renamedFrom), currentPath] : [currentPath]
      })
      return {
        available: true,
        repoPath,
        changedFiles,
        diffText: [worktreeDiff, stagedDiff].filter(Boolean).join('\n')
      }
    } catch (error) {
      logger.warn('Failed to inspect Git changes before code map update', error as Error, {
        projectId: id,
        projectDataPath,
        workspaceRoot
      })
      return {
        available: false,
        changedFiles: [],
        diffText: '',
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }, [id, projectDataPath, t, workspaceKind, workspaceRoot])

  const confirmForceCodeMapUpdate = useCallback(
    (title: string, content: string): Promise<boolean> =>
      new Promise((resolve) => {
        modal.confirm({
          title,
          content,
          okText: t('coding.codeMap.forceUpdate'),
          cancelText: t('common.cancel'),
          centered: true,
          onOk: () => resolve(true),
          onCancel: () => resolve(false)
        })
      }),
    [modal, t]
  )

  const ensureWorkspaceHasCodeFilesBeforeCodeMapAnalyze = useCallback(async (): Promise<boolean> => {
    if (!workspaceRoot) {
      messageApi.warning(t('coding.codeMap.selectLocalWorkspace'))
      return false
    }

    try {
      const filePaths = await window.api.file.listDirectory(workspaceRoot, {
        recursive: true,
        includeHidden: true,
        includeFiles: true,
        includeDirectories: false,
        maxDepth: 20,
        maxEntries: CODE_MAP_CODE_FILE_SCAN_LIMIT,
        searchPattern: '.'
      })

      if (hasCodeMapCodeFileCandidate(filePaths)) {
        return true
      }
    } catch (error) {
      logger.warn('Failed to inspect code files before code map analyze', error as Error, { workspaceRoot })
      messageApi.error(t('coding.codeMap.checkCodeFilesFailed'))
      return false
    }

    modal.info({
      title: t('coding.codeMap.noCodeFilesTitle'),
      content: CODE_GRAPH_NO_CODE_FILES_MESSAGE,
      okText: t('coding.codeMap.gotIt'),
      centered: true
    })
    return false
  }, [messageApi, modal, t, workspaceRoot])

  const handleOpenAnalyzeCodeGraphDialog = useCallback(
    async (mode?: CodeMapAnalyzeMode) => {
      const hasExistingMap = Boolean(codeGraphStatus?.exists)
      const nextMode = normalizeCodeMapAnalyzeMode(mode, hasExistingMap)
      if (workspaceKind === 'remote') {
        handleOpenCodeMap({ load: false })
        messageApi.warning(t('coding.codeMap.remoteUnsupported'))
        return
      }
      if (nextMode === 'update-with-ai' && moduleChatAssistantBusyRef.current) {
        messageApi.info(t('coding.codeMap.assistantBusy'))
        return
      }
      const hasCodeFiles = await ensureWorkspaceHasCodeFilesBeforeCodeMapAnalyze()
      if (!hasCodeFiles) {
        return
      }

      handleOpenCodeMap({ load: false })
      setCodeGraphAnalyzeMode(nextMode)
      setCodeGraphAnalyzeDialogOpen(true)
    },
    [
      codeGraphStatus?.exists,
      ensureWorkspaceHasCodeFilesBeforeCodeMapAnalyze,
      handleOpenCodeMap,
      messageApi,
      t,
      workspaceKind
    ]
  )

  const handleAnalyzeCodeGraph = useCallback(async () => {
    if (!id || !projectDataPath || !workspaceRoot || codeGraphAnalyzing) {
      return
    }

    const hadExistingCodeMap = Boolean(codeGraphStatus?.exists)
    const mode = normalizeCodeMapAnalyzeMode(codeGraphAnalyzeMode, hadExistingCodeMap)
    if (workspaceKind === 'remote') {
      setCodeGraphAnalyzeDialogOpen(false)
      handleOpenCodeMap({ load: false })
      messageApi.warning(t('coding.codeMap.remoteUnsupported'))
      return
    }
    if (mode === 'update-with-ai' && moduleChatAssistantBusyRef.current) {
      messageApi.info(t('coding.codeMap.assistantBusy'))
      return
    }

    setCodeGraphAnalyzeDialogOpen(false)

    if (hadExistingCodeMap && mode !== 'regenerate') {
      const changes = await loadCodeMapGitChangeSnapshot()
      const hasGitChanges = changes.changedFiles.length > 0 || Boolean(changes.diffText.trim())
      if (!changes.available) {
        const force = await confirmForceCodeMapUpdate(
          t('coding.codeMap.gitUnreadableTitle'),
          t('coding.codeMap.gitUnreadableContent')
        )
        if (!force) return
      } else if (!hasGitChanges) {
        const force = await confirmForceCodeMapUpdate(
          t('coding.codeMap.noGitChangesTitle'),
          t('coding.codeMap.noGitChangesContent')
        )
        if (!force) return
      }
    }

    handleOpenCodeMap({ load: false })
    setCodeGraphAnalyzing(true)
    try {
      const result = await CodingWorkspaceGateway.codeGraphAnalyze(id, projectDataPath, {
        force: true,
        preserveSemantics: mode !== 'regenerate',
        reason:
          mode === 'regenerate'
            ? 'manual code map regenerate from coding page'
            : mode === 'update-with-ai'
              ? 'manual code map update with ai reading refresh from coding page'
              : hadExistingCodeMap
                ? 'manual code map update from coding page'
                : 'manual code map analyze from coding page'
      })
      setCodeGraphStatus(result.status)
      if (result.graph) {
        setCodeGraphView(result.graph)
        setSelectedGraphNodeId(
          result.graph.graph.summary.entryNodeIds[0] ||
            result.graph.graph.summary.keyNodeIds[0] ||
            result.graph.graph.nodes[0]?.id ||
            null
        )
      }
      if (result.success) {
        const stats = result.semanticPreserve
        if (mode === 'regenerate') {
          messageApi.success(t('coding.codeMap.regenerateSuccess'))
        } else if (hadExistingCodeMap && stats) {
          const staleHint =
            stats.staleNodeCount > 0 ? t('coding.codeMap.updateStaleHint', { count: stats.staleNodeCount }) : ''
          const droppedHint =
            stats.droppedNodeCount > 0 ? t('coding.codeMap.updateDroppedHint', { count: stats.droppedNodeCount }) : ''
          messageApi.success(
            t('coding.codeMap.updatePreservedSuccess', {
              count: stats.preservedNodeCount,
              staleHint,
              droppedHint
            })
          )
        } else {
          messageApi.success(
            hadExistingCodeMap ? t('coding.codeMap.updateSuccess') : t('coding.codeMap.generateSuccess')
          )
        }
        if (mode === 'update-with-ai') {
          queueCodeGraphOpenCodeTask('请让 EasyIdea AI 助手更新代码地图说明', getCodeMapSemanticEnhanceTaskPrompt())
        }
      } else {
        messageApi.error(
          getCodeMapUserMessage(result.error) ||
            (hadExistingCodeMap ? t('coding.codeMap.updateFailed') : t('coding.codeMap.generateFailed'))
        )
      }
    } catch (error) {
      logger.warn('Code graph analyze failed', error as Error, { projectId: id, workspaceRoot })
      messageApi.error(
        error instanceof Error
          ? getCodeMapUserMessage(error.message)
          : hadExistingCodeMap
            ? t('coding.codeMap.updateFailed')
            : t('coding.codeMap.generateFailed')
      )
    } finally {
      setCodeGraphAnalyzing(false)
    }
  }, [
    codeGraphAnalyzeMode,
    codeGraphAnalyzing,
    codeGraphStatus?.exists,
    confirmForceCodeMapUpdate,
    handleOpenCodeMap,
    id,
    loadCodeMapGitChangeSnapshot,
    messageApi,
    projectDataPath,
    queueCodeGraphOpenCodeTask,
    t,
    workspaceKind,
    workspaceRoot
  ])

  const handleDeleteCodeGraph = useCallback(async () => {
    if (!id || !projectDataPath) {
      return
    }
    try {
      const result = await CodingWorkspaceGateway.codeGraphDelete(id, projectDataPath)
      if (!result.success) {
        messageApi.error(t('coding.codeMap.deleteFailed'))
        return
      }
      setCodeGraphView(null)
      clearCodeGraphImpact()
      setSelectedGraphNodeId(null)
      await loadCodeGraph({ silent: true })
      messageApi.success(t('coding.codeMap.deleteSuccess'))
    } catch (error) {
      logger.warn('Code graph delete failed', error as Error, { projectId: id })
      messageApi.error(error instanceof Error ? getCodeMapUserMessage(error.message) : t('coding.codeMap.deleteFailed'))
    }
  }, [clearCodeGraphImpact, id, loadCodeGraph, messageApi, projectDataPath, t])

  const handleOpenGraphNode = useCallback(
    async (node: CodeGraphNode) => {
      const filePath = getCodeGraphNodePath(node)
      if (!filePath) {
        return
      }
      revealPathInTree(filePath)
      const opened = await handleOpenFile(filePath, { pinned: true })
      if (!opened || (isRemoteWorkspace && !useRemoteBuiltinEditor) || !node.startLine) {
        return
      }
      scrollEditorToLineWhenReady(node.startLine)
    },
    [handleOpenFile, isRemoteWorkspace, revealPathInTree, scrollEditorToLineWhenReady, useRemoteBuiltinEditor]
  )

  const handleAddGraphNodeToChat = useCallback((node: CodeGraphNode) => {
    const filePath = getCodeGraphNodePath(node)
    const lineText = node.startLine ? `:L${node.startLine}` : ''
    const text = [
      filePath ? `${filePath}${lineText}` : node.id,
      node.summary ? `摘要：${node.summary}` : '',
      node.tags?.length ? `标签：${node.tags.join(', ')}` : ''
    ]
      .filter(Boolean)
      .join('\n')
    setShowChat(true)
    setTimeout(() => {
      chatPanelRef.current?.appendToInput(text)
    }, 100)
  }, [])

  const handleExplainGraphNode = useCallback(
    (node: CodeGraphNode) => {
      queueCodeGraphOpenCodeTask(
        `请解读代码地图节点：${node.name}`,
        [
          '请在当前右侧 EasyIdea AI 助手会话中解释这个代码地图节点，不要假装后台已经分析。',
          `目标 nodeId：${node.id}`,
          '必须先调用 coding_graph_get_node(includeNeighbors:true) 读取确定性证据；必要时再调用 coding_graph_search 补充上下文。',
          '输出包括：职责、关键依赖、阅读建议、可能的修改风险和推荐下一步。'
        ].join('\n')
      )
    },
    [queueCodeGraphOpenCodeTask]
  )

  const handleSemanticEnhanceCodeGraph = useCallback(() => {
    queueCodeGraphOpenCodeTask('请让 EasyIdea AI 助手为代码地图补充说明', getCodeMapSemanticEnhanceTaskPrompt())
  }, [queueCodeGraphOpenCodeTask])

  const handleAskCodeGraphRoute = useCallback(() => {
    if (moduleChatAssistantBusyRef.current) {
      messageApi.info(t('coding.codeMap.assistantBusy'))
      return
    }

    modal.confirm({
      title: t('coding.codeMap.routeConfirmTitle'),
      content: (
        <div>
          <p>{t('coding.codeMap.visibleTaskNotice')}</p>
          <p>{t('coding.codeMap.routeConfirmDesc')}</p>
        </div>
      ),
      okText: t('coding.codeMap.sendToAssistant'),
      cancelText: t('common.cancel'),
      centered: true,
      onOk: () => {
        queueCodeGraphOpenCodeTask(
          '请根据代码地图给出上手路线',
          [
            '请在当前右侧 EasyIdea AI 助手会话中，根据一秒编程代码地图给出项目上手路线。',
            '必须调用 coding_graph_status，并按需要调用 coding_graph_search / coding_graph_get_node 读取入口、关键模块、配置、测试节点。',
            '请输出面向开发者的阅读顺序、每一步看什么、为什么看、可能运行哪些命令。',
            '不要调用后台模型或隐藏任务；所有推理留在当前 EasyIdea AI 助手会话中。'
          ].join('\n')
        )
      }
    })
  }, [messageApi, modal, queueCodeGraphOpenCodeTask, t])

  const handleLoadGitImpact = useCallback(async () => {
    if (!id || !projectDataPath || !workspaceRoot) {
      return
    }
    if (workspaceKind === 'remote') {
      handleOpenCodeMap({ load: false })
      messageApi.warning(t('coding.codeMap.remoteImpactUnsupported'))
      return
    }

    const requestId = codeGraphImpactRequestRef.current + 1
    codeGraphImpactRequestRef.current = requestId
    const isCurrentImpactRequest = () => codeGraphImpactRequestRef.current === requestId

    handleOpenCodeMap({ load: false })
    setCodeGraphImpactLoading(true)
    try {
      const changes = await loadCodeMapGitChangeSnapshot()

      const impact = await CodingWorkspaceGateway.codeGraphImpact(id, projectDataPath, {
        changedFiles: changes.changedFiles,
        diffText: changes.diffText,
        includeGitStatus: true,
        maxDepth: 2
      })
      if (!isCurrentImpactRequest()) {
        return
      }
      setCodeGraphImpactResult(impact)
      setCodeGraphStatus(impact.status)
      if (!impact.success) {
        messageApi.warning(
          getCodeMapUserMessage(impact.error || impact.summary || t('coding.codeMap.impactUnavailable'))
        )
      }
    } catch (error) {
      if (!isCurrentImpactRequest()) {
        return
      }
      logger.warn('Code graph impact failed', error as Error, { projectId: id, workspaceRoot })
      const fallback = await CodingWorkspaceGateway.codeGraphImpact(id, projectDataPath, {
        maxDepth: 2
      }).catch((fallbackError) => {
        logger.warn('Code graph patch-history impact fallback failed', fallbackError as Error, { projectId: id })
        return null
      })
      if (!isCurrentImpactRequest()) {
        return
      }
      if (fallback) {
        setCodeGraphImpactResult(fallback)
        setCodeGraphStatus(fallback.status)
      } else {
        messageApi.error(
          error instanceof Error ? getCodeMapUserMessage(error.message) : t('coding.codeMap.impactFailed')
        )
      }
    } finally {
      if (isCurrentImpactRequest()) {
        setCodeGraphImpactLoading(false)
      }
    }
  }, [
    handleOpenCodeMap,
    id,
    loadCodeMapGitChangeSnapshot,
    messageApi,
    projectDataPath,
    t,
    workspaceKind,
    workspaceRoot
  ])

  const handleImpactGraphNode = useCallback(
    async (node: CodeGraphNode) => {
      if (!id || !projectDataPath) {
        return
      }
      const filePath = getCodeGraphNodePath(node)
      if (!filePath) {
        return
      }
      const requestId = codeGraphImpactRequestRef.current + 1
      codeGraphImpactRequestRef.current = requestId
      const isCurrentImpactRequest = () => codeGraphImpactRequestRef.current === requestId

      setSelectedGraphNodeId(node.id)
      handleOpenCodeMap({ load: false })
      setCodeGraphImpactLoading(true)
      try {
        const impact = await CodingWorkspaceGateway.codeGraphImpact(id, projectDataPath, {
          changedFiles: [filePath],
          maxDepth: 2
        })
        if (!isCurrentImpactRequest()) {
          return
        }
        setCodeGraphImpactResult(impact)
        setCodeGraphStatus(impact.status)
      } catch (error) {
        if (!isCurrentImpactRequest()) {
          return
        }
        logger.warn('Code graph node impact failed', error as Error, { nodeId: node.id })
        messageApi.error(
          error instanceof Error ? getCodeMapUserMessage(error.message) : t('coding.codeMap.nodeImpactFailed')
        )
      } finally {
        if (isCurrentImpactRequest()) {
          setCodeGraphImpactLoading(false)
        }
      }
    },
    [handleOpenCodeMap, id, messageApi, projectDataPath, t]
  )

  const handleExplainCodeGraphImpact = useCallback(() => {
    queueCodeGraphOpenCodeTask(
      '请根据 diff 和代码地图解释改动影响',
      [
        '请在当前右侧 EasyIdea AI 助手会话中解释最近一次代码地图改动影响分析。',
        '必须调用 coding_graph_impact 读取确定性影响结果；必要时调用 coding_graph_get_node 读取关键节点证据。',
        '请输出：直接影响、上游/下游影响、建议优先查看文件、建议运行命令和建议测试。',
        '不要让 MCP/domain tool 总结影响；影响解释必须由当前 EasyIdea AI 助手会话完成。'
      ].join('\n')
    )
  }, [queueCodeGraphOpenCodeTask])

  const handleDeepReadCodeGraphTask = useCallback(
    (scope: 'graph' | 'impact' | 'node' = 'graph', node?: CodeGraphNode | null) => {
      if (!id) {
        return
      }
      if (moduleChatAssistantBusyRef.current) {
        messageApi.info(t('coding.codeMap.assistantBusy'))
        return
      }
      const hasCodeMap = Boolean(codeGraphStatus?.exists || codeGraphView?.graph.nodes.length)
      if (!hasCodeMap) {
        handleOpenCodeMap({ load: true })
        messageApi.info(t('coding.codeMap.generateMapFirst'))
        return
      }

      const selectedNode =
        scope === 'node'
          ? node || codeGraphView?.graph.nodes.find((candidate) => candidate.id === selectedGraphNodeId)
          : null
      const visiblePrompt =
        scope === 'impact'
          ? `请帮我深度解读当前代码地图的改动影响`
          : selectedNode
            ? `请帮我深度解读代码地图节点：${selectedNode.name}`
            : `请帮我深度解读当前一秒编程代码地图`

      const scopePrompt =
        scope === 'impact'
          ? [
              '任务范围：当前 Git/diff 或最近文件修改对代码地图的改动影响。',
              '必须调用 coding_graph_impact 读取确定性影响结果；必要时调用 coding_graph_get_node(includeNeighbors:true) 查看关键节点。'
            ].join('\n')
          : selectedNode
            ? [
                `任务范围：当前选中的代码地图节点。`,
                `目标 nodeId：${selectedNode.id}`,
                '必须调用 coding_graph_get_node(includeNeighbors:true) 读取节点、源码位置和邻接关系；必要时调用 coding_graph_search 补充上下文。'
              ].join('\n')
            : [
                '任务范围：当前项目整体代码地图。',
                '必须调用 coding_graph_status，并按需要调用 coding_graph_search / coding_graph_get_node 读取入口文件、关键模块、配置、测试和改动线索。'
              ].join('\n')

      modal.confirm({
        title:
          scope === 'impact'
            ? t('coding.codeMap.deepReadImpactTitle')
            : selectedNode
              ? t('coding.codeMap.deepReadNodeTitle')
              : t('coding.codeMap.deepReadProjectTitle'),
        content: (
          <div>
            <p>{t('coding.codeMap.visibleTaskNotice')}</p>
            <p>
              {scope === 'impact'
                ? t('coding.codeMap.deepReadImpactDesc')
                : selectedNode
                  ? t('coding.codeMap.deepReadNodeDesc', { name: selectedNode.name })
                  : t('coding.codeMap.deepReadProjectDesc')}
            </p>
          </div>
        ),
        okText: t('coding.codeMap.sendToAssistant'),
        cancelText: t('common.cancel'),
        centered: true,
        onOk: () => {
          queueCodeGraphOpenCodeTask(
            visiblePrompt,
            [
              '请在当前右侧一秒编程 EasyIdea AI 助手中完成深度读码，不要打开科研 Claw 小窗，也不要假装后台已经完成分析。',
              `项目名称：${project?.name || '未命名项目'}`,
              `当前页面：/project/${id}/coding`,
              `workspaceKind：${workspaceKind}`,
              scopePrompt,
              scope === 'graph'
                ? '如果生成推荐阅读顺序或项目导览步骤，必须调用 coding_graph_apply_semantics 写回 tour；tour.nodeIds 优先使用 coding_graph_search / coding_graph_get_node 返回的真实 node.id，不要只在最终回复里写自然语言路线。'
                : '',
              '请输出：整体判断、关键模块/节点、推荐阅读顺序、可能的修改风险、建议运行命令和建议测试。',
              'MCP/domain tool 只做确定性读取和写入；研究判断、总结、规划、写作和解释必须在这条可见 EasyIdea AI 助手会话中完成。'
            ]
              .filter(Boolean)
              .join('\n')
          )
        }
      })
    },
    [
      codeGraphStatus?.exists,
      codeGraphView?.graph.nodes,
      handleOpenCodeMap,
      id,
      messageApi,
      modal,
      project?.name,
      queueCodeGraphOpenCodeTask,
      selectedGraphNodeId,
      t,
      workspaceKind
    ]
  )

  const findEasyIdeaCodeMapNode = useCallback(
    (node?: GraphNode | null): CodeGraphNode | null => {
      if (!node || !codeGraphView?.graph.nodes.length) {
        return null
      }

      const normalizedDashboardPath = normalizeTreePath(node.filePath || '')
      return (
        codeGraphView.graph.nodes.find((candidate) => candidate.id === node.id) ||
        codeGraphView.graph.nodes.find((candidate) => {
          const candidatePath = normalizeTreePath(getCodeGraphNodePath(candidate))
          return Boolean(candidatePath && normalizedDashboardPath && candidatePath.endsWith(normalizedDashboardPath))
        }) ||
        null
      )
    },
    [codeGraphView?.graph.nodes]
  )

  const buildFallbackCodeGraphNode = useCallback((node: GraphNode): CodeGraphNode => {
    return {
      id: node.id,
      type:
        node.type === 'class' || node.type === 'function' || node.type === 'module' || node.type === 'config'
          ? node.type
          : node.type === 'document'
            ? 'document'
            : node.type === 'resource'
              ? 'resource'
              : 'file',
      name: node.name,
      path: node.filePath,
      summary: node.summary,
      tags: node.tags,
      startLine: node.lineRange?.[0],
      endLine: node.lineRange?.[1]
    }
  }, [])

  const codeMapBridge = useMemo<CodeMapBridge>(
    () => ({
      readSourceFile: async (node: GraphNode): Promise<CodeMapSourceFile> => {
        if (!id || !projectDataPath) {
          throw new Error(t('coding.codeMap.projectNotReady'))
        }

        const easyNode = findEasyIdeaCodeMapNode(node)
        const rawFilePath = getCodeGraphNodePath(easyNode) || node.filePath
        if (!rawFilePath) {
          throw new Error(t('coding.codeMap.nodeNoPreviewPath'))
        }

        const filePath = isAbsoluteCodingPath(rawFilePath)
          ? rawFilePath
          : workspaceRoot
            ? joinCodingPath(workspaceRoot, rawFilePath)
            : rawFilePath
        const document = await CodingWorkspaceGateway.readTextDocument(id, projectDataPath, filePath)
        const encodedSize =
          document.size ??
          (typeof TextEncoder !== 'undefined'
            ? new TextEncoder().encode(document.content).length
            : document.content.length)

        return {
          path: getRelativeWorkspacePath(filePath, workspaceRoot) || filePath,
          language: getLanguage(filePath),
          content: document.content,
          sizeBytes: encodedSize,
          lineCount: document.content ? document.content.split(/\r\n|\r|\n/).length : 0
        }
      },
      openNode: (node: GraphNode) => {
        const easyNode = findEasyIdeaCodeMapNode(node) || buildFallbackCodeGraphNode(node)
        void handleOpenGraphNode(easyNode)
      },
      addNodeToChat: (node: GraphNode) => {
        handleAddGraphNodeToChat(findEasyIdeaCodeMapNode(node) || buildFallbackCodeGraphNode(node))
      },
      explainNode: (node: GraphNode) => {
        handleExplainGraphNode(findEasyIdeaCodeMapNode(node) || buildFallbackCodeGraphNode(node))
      },
      impactNode: (node: GraphNode) => {
        void handleImpactGraphNode(findEasyIdeaCodeMapNode(node) || buildFallbackCodeGraphNode(node))
      }
    }),
    [
      buildFallbackCodeGraphNode,
      findEasyIdeaCodeMapNode,
      handleAddGraphNodeToChat,
      handleExplainGraphNode,
      handleImpactGraphNode,
      handleOpenGraphNode,
      id,
      projectDataPath,
      t,
      workspaceRoot
    ]
  )

  const handleOpenCodeReviewFile = useCallback(
    async (diff: OpenCodeReviewDiff, lineNumber?: number) => {
      if (!id || !projectDataPath) {
        return
      }

      const filePath = diff.file
      if (!normalizeTreePath(filePath)) {
        return
      }

      revealPathInTree(filePath)

      const normalizedFilePath = normalizeTreePath(filePath)
      const existingOpenFile = openFilesRef.current.find((file) => normalizeTreePath(file.path) === normalizedFilePath)
      let currentContent =
        existingOpenFile?.kind === 'image' ? undefined : normalizeCodingContent(existingOpenFile?.content || '')
      if (!currentContent) {
        try {
          currentContent = normalizeCodingContent(await CodingWorkspaceGateway.readFile(id, projectDataPath, filePath))
        } catch {
          currentContent = undefined
        }
      }

      const targetLine = resolveOpenCodeReviewTargetLine(diff, currentContent, lineNumber)
      const opened = await handleOpenFile(filePath)
      if (!opened || (isRemoteWorkspace && !useRemoteBuiltinEditor)) {
        return
      }

      setActiveEditorReviewDiff(diff)
      if (!targetLine) {
        return
      }
      scrollEditorToLineWhenReady(targetLine, currentContent)
    },
    [
      handleOpenFile,
      id,
      isRemoteWorkspace,
      projectDataPath,
      revealPathInTree,
      scrollEditorToLineWhenReady,
      useRemoteBuiltinEditor
    ]
  )

  useEffect(() => {
    if (!id || !projectDataPath || !workspaceRoot) {
      return
    }

    const searchParams = new URLSearchParams(location.search)
    const panel = String(searchParams.get('panel') || '').trim()
    const shouldOpenCodeMap = panel === 'code-map' || panel === 'graph' || panel === 'impact'
    const shouldLoadImpact = panel === 'impact' || searchParams.get('impact') === '1'

    if (!['files', 'search', 'code-map', 'graph', 'impact'].includes(panel) && !shouldLoadImpact) {
      return
    }

    if (panel === 'files' || panel === 'search') {
      setLeftPanelMode(panel)
    }
    if (shouldOpenCodeMap || shouldLoadImpact) {
      handleOpenCodeMap({ load: !shouldLoadImpact })
    }
    if (shouldLoadImpact) {
      void handleLoadGitImpact()
    }

    searchParams.delete('panel')
    searchParams.delete('impact')
    navigate(
      {
        pathname: location.pathname,
        search: searchParams.toString() ? `?${searchParams.toString()}` : ''
      },
      { replace: true }
    )
  }, [
    handleOpenCodeMap,
    handleLoadGitImpact,
    id,
    location.pathname,
    location.search,
    navigate,
    projectDataPath,
    workspaceRoot
  ])

  useEffect(() => {
    if (!id || !projectDataPath || !fileTreeResolvedOnce) {
      return
    }

    const searchParams = new URLSearchParams(location.search)
    const openFile = String(searchParams.get('openFile') || '').trim()
    if (!openFile) {
      pendingOpenFileRequestTokenRef.current = null
      return
    }

    const token = String(searchParams.get('token') || openFile).trim()
    if (!token || pendingOpenFileRequestTokenRef.current === token) {
      return
    }

    pendingOpenFileRequestTokenRef.current = token
    const lineValue = Number.parseInt(String(searchParams.get('line') || ''), 10)
    const lineNumber = Number.isFinite(lineValue) && lineValue > 0 ? lineValue : undefined

    void (async () => {
      const opened = await handleOpenFile(openFile, { pinned: true })
      if (!opened || (isRemoteWorkspace && !useRemoteBuiltinEditor) || !lineNumber) {
        return
      }
      scrollEditorToLineWhenReady(lineNumber)
    })()

    searchParams.delete('openFile')
    searchParams.delete('line')
    searchParams.delete('token')
    navigate(
      {
        pathname: location.pathname,
        search: searchParams.toString() ? `?${searchParams.toString()}` : ''
      },
      { replace: true }
    )
  }, [
    fileTreeResolvedOnce,
    id,
    handleOpenFile,
    isRemoteWorkspace,
    location.pathname,
    location.search,
    navigate,
    projectDataPath,
    scrollEditorToLineWhenReady,
    useRemoteBuiltinEditor
  ])

  // Close file tab
  const requestCloseFile = useCallback(
    async (fileId: string) => {
      const file = openFiles.find((f) => f.id === fileId)
      if (!file) return

      const doClose = () => {
        captureActiveEditorViewState()
        const nextActiveId = pickNextCodeMapAwareCodingEditorTabId(
          openFilesRef.current,
          fileId,
          activeFileIdRef.current,
          codeMapTabOpenRef.current
        )
        setOpenFiles((files) => files.filter((f) => f.id !== fileId))
        if (activeFileIdRef.current === fileId) {
          setActiveFileId(nextActiveId)
        }
      }

      if (file.modified) {
        await new Promise<void>((resolve) => {
          modal.confirm({
            title: t('coding.unsavedChanges', '未保存的更改'),
            content: t('coding.unsavedChangesDesc', '关闭前是否保存更改?'),
            okText: t('common.save', '保存'),
            cancelText: t('coding.dontSave', '不保存'),
            onOk: async () => {
              if (id && projectDataPath) {
                await CodingWorkspaceGateway.writeFile(id, projectDataPath, file.path, file.content)
                const stat = await CodingWorkspaceGateway.statFile(id, projectDataPath, file.path).catch(() => null)
                documentStoreRef.current.markSaved(workspaceSelectionKey, file.path, {
                  mtimeMs: stat?.mtimeMs,
                  size: stat?.size
                })
                await patchCodeGraphAfterFiles([file.path], 'save')
              }
              doClose()
              resolve()
            },
            onCancel: () => {
              doClose()
              resolve()
            }
          })
        })
        return
      }

      doClose()
    },
    [
      captureActiveEditorViewState,
      id,
      modal,
      openFiles,
      patchCodeGraphAfterFiles,
      projectDataPath,
      t,
      workspaceSelectionKey
    ]
  )

  const handleCloseFile = useCallback(
    (fileId: string) => {
      void requestCloseFile(fileId)
    },
    [requestCloseFile]
  )

  const handleCloseFiles = useCallback(
    async (fileIds: string[]) => {
      for (const fileId of fileIds) {
        await requestCloseFile(fileId)
      }
    },
    [requestCloseFile]
  )

  const handleLocateFileInTree = useCallback(
    (filePath: string) => {
      applySingleTreeSelection(filePath)
      revealPathInTree(filePath)
    },
    [applySingleTreeSelection, revealPathInTree]
  )

  const persistOpenFile = useCallback(
    async (file: OpenFile, options?: { silent?: boolean }): Promise<boolean> => {
      if (!id || !projectDataPath) {
        return false
      }

      try {
        const normalizedSavedPath = normalizeTreePath(file.path)
        await CodingWorkspaceGateway.writeFile(id, projectDataPath, file.path, file.content)
        const stat = await CodingWorkspaceGateway.statFile(id, projectDataPath, file.path).catch(() => null)
        documentStoreRef.current.updateContent(workspaceSelectionKey, file.path, file.content)
        documentStoreRef.current.markSaved(workspaceSelectionKey, file.path, {
          mtimeMs: stat?.mtimeMs,
          size: stat?.size
        })
        setOpenFiles((files) =>
          files.map((current) =>
            current.id === file.id || normalizeTreePath(current.path) === normalizedSavedPath
              ? {
                  ...current,
                  content: file.content,
                  modified: false,
                  mtimeMs: stat?.mtimeMs ?? current.mtimeMs,
                  size: stat?.size ?? current.size
                }
              : current
          )
        )
        await patchCodeGraphAfterFiles([file.path], 'save')
        if (!options?.silent) {
          messageApi.success(t('common.saved', '已保存'))
        }
        return true
      } catch (err) {
        logger.error('Failed to save coding file', err as Error, { filePath: file.path })
        messageApi.error(t('common.saveFailed', '保存失败'))
        return false
      }
    },
    [id, messageApi, patchCodeGraphAfterFiles, projectDataPath, t, workspaceSelectionKey]
  )

  const refreshCodeGraphAfterSemanticsToolResult = useCallback(
    async (parts?: OpenCodeMessagePart[]) => {
      if (!id || !projectDataPath || !hasSuccessfulCodeGraphApplySemantics(parts)) {
        return false
      }

      const pendingToolCallIds = getSuccessfulCodeGraphApplySemanticsToolCallIds(parts).filter((toolCallId) => {
        if (refreshedCodeGraphSemanticToolIdsRef.current.has(toolCallId)) {
          return false
        }
        refreshedCodeGraphSemanticToolIdsRef.current.add(toolCallId)
        return true
      })

      if (pendingToolCallIds.length === 0) {
        return false
      }

      await loadCodeGraph({ silent: true })
      messageApi.success(t('coding.codeMap.semanticsUpdated'))
      return true
    },
    [id, loadCodeGraph, messageApi, projectDataPath, t]
  )

  const refreshOpenFilesAfterAssistantTurn = useCallback(
    async (payload?: {
      changedFiles?: string[]
      openCodeParts?: Parameters<typeof extractOpenCodeReviewFromParts>[0]
      openCodeReview?: OpenCodeReview
    }) => {
      if (!id || !projectDataPath) {
        return
      }

      const editorOpenCodeReview =
        extractOpenCodeReviewFromParts(payload?.openCodeParts, {
          timestamp: Date.now(),
          workingDirectory: workspaceRoot
        }) ||
        payload?.openCodeReview ||
        null
      setLatestEditorOpenCodeReview(editorOpenCodeReview)
      const activeFilePath = openFilesRef.current.find((file) => file.id === activeFileIdRef.current)?.path
      const activeReviewDiff = findOpenCodeReviewDiffForFile(editorOpenCodeReview, activeFilePath)
      setActiveEditorReviewDiff(activeReviewDiff || null)

      const changedFiles = payload?.changedFiles?.length
        ? payload.changedFiles
        : payload?.openCodeReview?.diffs.map((diff) => diff.file) || []
      const normalizedChangedPaths = new Set(changedFiles.map((filePath) => normalizeTreePath(filePath)))
      const currentActiveFileId = activeFileIdRef.current
      const candidates = openFilesRef.current.filter((file) => {
        if (file.modified || file.kind === 'image') {
          return false
        }

        const normalizedFilePath = normalizeTreePath(file.path)
        if (normalizedChangedPaths.size > 0) {
          return normalizedChangedPaths.has(normalizedFilePath)
        }

        return currentActiveFileId ? file.id === currentActiveFileId : false
      })

      if (candidates.length > 0) {
        const updates = (
          await Promise.all(
            candidates.map(async (file) => {
              const readToken = documentStoreRef.current.beginRead(workspaceSelectionKey, file.path)
              try {
                const result = await CodingWorkspaceGateway.readTextDocument(id, projectDataPath, file.path)
                const document = documentStoreRef.current.applyRead(readToken, result)
                return document ? { document, id: file.id } : null
              } catch (error) {
                documentStoreRef.current.failRead(readToken, error)
                return null
              }
            })
          )
        ).filter((item): item is { document: CodingTextDocument; id: string } => Boolean(item?.document))

        if (updates.length > 0) {
          const updateMap = new Map(updates.map((item) => [item.id, item.document]))
          setOpenFiles((files) =>
            files.map((file) => {
              const document = updateMap.get(file.id)
              return document
                ? {
                    ...file,
                    content: document.content,
                    modified: false,
                    mtimeMs: document.mtimeMs,
                    size: document.size
                  }
                : file
            })
          )
        }
      }

      if (changedFiles.length > 0) {
        await patchCodeGraphAfterFiles(changedFiles, 'edit')
      }
      await refreshCodeGraphAfterSemanticsToolResult(payload?.openCodeParts)
      await loadFileTree()
    },
    [
      id,
      loadFileTree,
      patchCodeGraphAfterFiles,
      projectDataPath,
      refreshCodeGraphAfterSemanticsToolResult,
      workspaceRoot,
      workspaceSelectionKey
    ]
  )

  const isRunnerTerminalIdle = useCallback(
    async (terminalId: string): Promise<boolean> => {
      try {
        if (!terminalAdapter) return false
        const output = await terminalAdapter.readBufferClean(terminalId, 4000)
        return isTerminalBufferLikelyIdle(output)
      } catch {
        return false
      }
    },
    [terminalAdapter]
  )

  const ensureRunnerTerminal = useCallback(async (): Promise<string> => {
    if (!id) {
      throw new Error(t('coding.runner.projectMissing', '当前项目未加载，无法运行代码'))
    }
    if (!workspaceRoot || !terminalAdapter) {
      throw new Error(t('coding.runner.codesDirMissing', '代码目录不可用，无法运行代码'))
    }

    const runnerPrefix = `coding-runner-${id}`
    const existing = (await terminalAdapter.list()) as Array<{ id: string; createdAt?: string }>
    const runnerSessions = existing
      .filter((session) => session.id === runnerPrefix || session.id.startsWith(`${runnerPrefix}-`))
      .sort((left, right) => {
        const leftTime = Date.parse(left.createdAt || '0')
        const rightTime = Date.parse(right.createdAt || '0')
        return rightTime - leftTime
      })

    for (const session of runnerSessions) {
      if (await isRunnerTerminalIdle(session.id)) {
        setPreferredRunnerTerminalId(session.id)
        return session.id
      }
    }

    if (runnerSessions.length === 0) {
      const reusableSessions = existing
        .filter((session) => session.id.startsWith('term-'))
        .sort((left, right) => {
          const leftTime = Date.parse(left.createdAt || '0')
          const rightTime = Date.parse(right.createdAt || '0')
          return rightTime - leftTime
        })

      for (const session of reusableSessions) {
        if (await isRunnerTerminalIdle(session.id)) {
          setPreferredRunnerTerminalId(session.id)
          return session.id
        }
      }
    }

    const terminalId = runnerSessions.length === 0 ? runnerPrefix : `${runnerPrefix}-${Date.now().toString(36)}`
    await terminalAdapter.create({ id: terminalId, cwd: workspaceRoot })
    setPreferredRunnerTerminalId(terminalId)
    return terminalId
  }, [id, isRunnerTerminalIdle, t, terminalAdapter, workspaceRoot])

  // Save file
  const handleSave = useCallback(
    async (content: string) => {
      const file =
        openFilesRef.current.find((candidate) => candidate.id === activeFileIdRef.current) || activeFile || null
      if (!file || file.kind === 'image') return false
      return persistOpenFile({ ...file, content }, { silent: false })
    },
    [activeFile, persistOpenFile]
  )

  const handleDetectEnvironment = useCallback(async () => {
    if (!id || !projectDataPath || !workspaceRoot) {
      return
    }

    setEnvironmentLoading(true)
    try {
      const report = await detectCodingEnvironment({
        projectId: id,
        projectDataPath,
        workspaceRoot,
        workspaceKind,
        terminalAdapter
      })
      const nextConfig = mergeCodingRunProfiles(omitTemporaryFileRunnerProfiles(runConfig), report.recommendedProfiles)
      setEnvironmentReport(report)
      setRunConfig(nextConfig)
      setActiveRunProfileId(nextConfig.defaultProfileId || nextConfig.profiles[0]?.id || null)
      await saveCodingRunConfig(id, projectDataPath, workspaceRoot, nextConfig)
      await loadFileTree()
      const missingCount = report.missingRequiredTools.length
      if (missingCount > 0) {
        messageApi.warning(
          t('coding.environment.missingTools', '环境检测完成，发现 {{count}} 个缺失工具', { count: missingCount })
        )
      } else {
        messageApi.success(t('coding.environment.ready', '环境检测完成，启动项已更新'))
      }
    } catch (error) {
      messageApi.error(error instanceof Error ? error.message : t('coding.environment.detectFailed', '环境检测失败'))
    } finally {
      setEnvironmentLoading(false)
    }
  }, [id, loadFileTree, messageApi, projectDataPath, runConfig, t, terminalAdapter, workspaceKind, workspaceRoot])

  const handleEditRunConfig = useCallback(async () => {
    if (!id || !projectDataPath || !workspaceRoot) {
      return
    }
    try {
      const nextConfig = omitTemporaryFileRunnerProfiles(effectiveRunConfig) || { version: 1, profiles: [] }
      await saveCodingRunConfig(id, projectDataPath, workspaceRoot, nextConfig)
      setRunConfig(nextConfig)
      await loadFileTree()
      await handleOpenFile(getCodingRunConfigPath(workspaceRoot), { pinned: true })
    } catch (error) {
      messageApi.error(error instanceof Error ? error.message : t('coding.runner.settingsOpenFailed', '启动项打开失败'))
    }
  }, [effectiveRunConfig, handleOpenFile, id, loadFileTree, messageApi, projectDataPath, t, workspaceRoot])

  const handleAskAssistantConfigureRun = useCallback(() => {
    if (!id || !workspaceRoot) {
      return
    }

    const runConfigPath = getCodingRunConfigPath(workspaceRoot)
    const pythonTools =
      environmentReport?.languages
        .find((language) => language.language === 'python')
        ?.tools.map((tool) => ({
          command: tool.command,
          label: tool.label,
          status: tool.status,
          version: tool.version,
          required: tool.required
        })) || []
    const activeProfile = activeRunProfile
      ? {
          id: activeRunProfile.id,
          name: activeRunProfile.name,
          type: activeRunProfile.type,
          command: activeRunProfile.command,
          args: activeRunProfile.args,
          cwd: activeRunProfile.cwd,
          preflightChecks: activeRunProfile.preflightChecks,
          setupSteps: activeRunProfile.setupSteps
        }
      : null

    const prompt = [
      '请帮我配置这个 EasyIdea 项目的启动项。',
      '',
      '原则：所有 AI 操作都必须在右侧 EasyIdea AI 助手会话里完成；不要假设页面里有隐藏 AI 调用。优先复用可用的 Skills/MCP 和文件编辑能力；涉及安装依赖、创建环境、写入配置或启动长期服务前，请先明确请求确认。',
      '',
      `项目启动项文件：${runConfigPath}`,
      `工作区类型：${workspaceKind}`,
      `工作区根目录：${workspaceRoot}`,
      activeFile ? `当前文件：${activeFile.path}` : '当前文件：无',
      activeProfile ? `当前选择的启动项：${JSON.stringify(activeProfile, null, 2)}` : '当前选择的启动项：无',
      pythonTools.length > 0
        ? `Python 检测结果：${JSON.stringify(pythonTools, null, 2)}`
        : 'Python 检测结果：尚未检测或未识别 Python 项目',
      '',
      '请检查并生成/修复 .easyidea/run.json。尤其注意：如果这个环境只有 python3 没有 python，请把 Python profile 的 command、preflightChecks、setupSteps 里的 Python 命令都改成 python3。保留用户已有自定义 profile，必要时只追加或修正相关项。'
    ].join('\n')

    queueInternalModuleTask('请帮我配置项目启动项', prompt, { mode: 'plan', includeCurrentContext: true })
  }, [activeFile, activeRunProfile, environmentReport, id, queueInternalModuleTask, workspaceKind, workspaceRoot])

  const runCommandStep = useCallback(
    async (terminalId: string, step: NonNullable<CodingRunProfile['preflightChecks']>[number]) => {
      if (!terminalAdapter || !workspaceRoot) {
        return false
      }
      const command = buildCodingRunCommand(
        {
          id: step.id,
          name: step.label || step.id,
          type: 'custom',
          command: step.command,
          args: step.args,
          cwd: '${workspaceFolder}',
          shell: false
        },
        {
          workspaceFolder: workspaceRoot,
          file: activeFile?.path,
          selectedProfile: activeRunProfile?.id
        }
      )
      const result = await terminalAdapter.execInPty(terminalId, command, {
        cwd: workspaceRoot,
        timeoutMs: 8000
      })
      return result.exitCode === 0 || Boolean(result.stdout.trim())
    },
    [activeFile?.path, activeRunProfile?.id, terminalAdapter, workspaceRoot]
  )

  const resolveRunProfileForExecution = useCallback(
    async (
      requestedProfile: CodingRunProfile | null,
      options: RunProfileExecuteOptions = {}
    ): Promise<CodingRunProfile | null> => {
      let latestRunConfig = runConfig
      let didRefreshRunConfig = false
      if (options.refreshConfig && id && projectDataPath && workspaceRoot) {
        latestRunConfig = await loadCodingRunConfig(id, projectDataPath, workspaceRoot)
        didRefreshRunConfig = true
        setRunConfig(latestRunConfig)
      }

      const latestEffectiveConfig =
        latestRunConfig === runConfig ? effectiveRunConfig : buildEffectiveRunConfig(latestRunConfig)
      const configuredProfiles = latestRunConfig?.profiles || []
      const configuredDefaultProfile = latestRunConfig?.defaultProfileId
        ? latestEffectiveConfig.profiles.find((profile) => profile.id === latestRunConfig?.defaultProfileId) || null
        : null
      const requestedProfileInLatest = requestedProfile
        ? latestEffectiveConfig.profiles.find((profile) => profile.id === requestedProfile.id) || null
        : null
      const requestedLatestProfile = requestedProfileInLatest || (!didRefreshRunConfig ? requestedProfile : null)
      const shouldPreferConfiguredDefault =
        options.preferConfiguredDefault &&
        configuredProfiles.length > 0 &&
        (!requestedLatestProfile || requestedLatestProfile.source === 'fileRunner')
      const resolvedProfile = shouldPreferConfiguredDefault
        ? configuredDefaultProfile ||
          latestEffectiveConfig.profiles.find((profile) => profile.id === configuredProfiles[0]?.id) ||
          configuredProfiles[0] ||
          null
        : requestedLatestProfile ||
          latestEffectiveConfig.profiles.find((profile) => profile.id === latestEffectiveConfig.defaultProfileId) ||
          latestEffectiveConfig.profiles[0] ||
          null

      if (resolvedProfile) {
        setActiveRunProfileId(resolvedProfile.id)
      }
      return resolvedProfile
    },
    [buildEffectiveRunConfig, effectiveRunConfig, id, projectDataPath, runConfig, workspaceRoot]
  )

  // 编程助手用原生 Bash 跑脚本时记入实验记录（装依赖、git 之类的命令由 recordExperimentRun 过滤掉）
  const recordAssistantBashRuns = useCallback(
    (parts?: OpenCodeMessagePart[]) => {
      if (!projectDataPath) {
        return
      }
      for (const run of extractFinishedBashRuns(parts)) {
        if (recordedBashRunIdsRef.current.has(run.toolCallId)) {
          continue
        }
        recordedBashRunIdsRef.current.add(run.toolCallId)
        void recordExperimentRun({
          projectDataPath,
          workspaceRoot: isRemoteWorkspace ? undefined : workspaceRoot,
          source: 'assistant-bash',
          command: run.command,
          cwd: run.workdir || projectDataPath,
          startedAtMs: run.startedAtMs,
          endedAtMs: run.endedAtMs,
          exitCode: run.exitCode,
          output: run.output
        })
      }
    },
    [isRemoteWorkspace, projectDataPath, workspaceRoot]
  )

  const handleRunProfileExecute = useCallback(
    async (requestedProfile: CodingRunProfile | null, options: RunProfileExecuteOptions = {}) => {
      if (!id || !workspaceRoot || !terminalAdapter || runnerActionLoading) {
        return
      }

      const currentFile = activeFile ? openFiles.find((file) => file.id === activeFile.id) || activeFile : null
      if (currentFile?.modified) {
        const saved = await persistOpenFile(currentFile, { silent: true })
        if (!saved) {
          return
        }
      }

      const profile = await resolveRunProfileForExecution(requestedProfile, options)
      if (!profile) {
        return
      }

      if (profile.source === 'fileRunner') {
        const currentExtension = getCodingRunnerExtension(currentFile?.name || currentFile?.path)
        if (!currentFile || profile.id !== `file-${currentExtension?.replace(/^\./, '')}`) {
          messageApi.warning(t('coding.runner.selectRunnableFile', '请先打开一个可运行的当前文件'))
          return
        }
      }

      setActiveRunProfileId(profile.id)
      setRunnerExecuting(true)
      try {
        setTerminalAutoCreateDefault(false)
        const terminalId = await ensureRunnerTerminal()
        setRunnerTerminalVersion((value) => value + 1)
        setShowTerminal(true)

        for (const check of profile.preflightChecks || []) {
          const passed = await runCommandStep(terminalId, check)
          if (!passed && check.required) {
            messageApi.warning(
              t('coding.environment.preflightFailed', '启动前检查未通过：{{name}}', {
                name: check.label || check.id
              })
            )
            return
          }
        }

        const command = buildCodingRunCommand(profile, {
          workspaceFolder: workspaceRoot,
          file: currentFile?.path,
          selectedProfile: profile.id
        })
        if (!command) {
          messageApi.error(t('coding.runner.commandEmpty', '运行命令不能为空'))
          return
        }

        const background =
          /\b(dev|start|serve|watch)\b/i.test(profile.id) || /\b(dev|start|serve|watch)\b/i.test(command)
        const cwd = profile.cwd
          ? expandCodingRunVariables(profile.cwd, {
              workspaceFolder: workspaceRoot,
              file: currentFile?.path,
              selectedProfile: profile.id
            })
          : workspaceRoot
        const runStartedAtMs = Date.now()
        const runResult = await terminalAdapter.execInPty(terminalId, command, {
          cwd,
          background,
          timeoutMs: background ? 8000 : 30000
        })
        if (projectDataPath) {
          // 本地终端面板拿不到真实退出码（只有超时 124 可信），远程工作区的退出码可信
          const exitCode =
            isRemoteWorkspace && !background ? (runResult?.exitCode ?? null) : runResult?.exitCode === 124 ? 124 : null
          void recordExperimentRun({
            projectDataPath,
            workspaceRoot,
            isRemote: isRemoteWorkspace,
            source: 'run-profile',
            command,
            cwd,
            profileName: profile.name,
            startedAtMs: runStartedAtMs,
            endedAtMs: background ? undefined : Date.now(),
            exitCode,
            background,
            output: [runResult?.stdout, runResult?.stderr].filter(Boolean).join('\n')
          })
        }
      } catch (error) {
        messageApi.error(error instanceof Error ? error.message : t('coding.runner.runFailed', '代码运行失败'))
      } finally {
        setRunnerExecuting(false)
      }
    },
    [
      activeFile,
      ensureRunnerTerminal,
      id,
      isRemoteWorkspace,
      messageApi,
      openFiles,
      persistOpenFile,
      projectDataPath,
      resolveRunProfileForExecution,
      runCommandStep,
      runnerActionLoading,
      t,
      terminalAdapter,
      workspaceRoot
    ]
  )

  const handleRunnerExecute = useCallback(async () => {
    await handleRunProfileExecute(activeRunProfile, { refreshConfig: true, preferConfiguredDefault: true })
  }, [activeRunProfile, handleRunProfileExecute])

  // Handle content change
  const handleContentChange = useCallback(
    (newContent: string) => {
      if (!activeFileId) return
      const currentFile = openFilesRef.current.find((file) => file.id === activeFileId)
      if (currentFile && normalizeCodingContent(newContent) === normalizeCodingContent(currentFile.content)) {
        return
      }
      if (currentFile) {
        documentStoreRef.current.updateContent(workspaceSelectionKey, currentFile.path, newContent)
      }
      setOpenFiles((files) =>
        files.map((f) =>
          f.id === activeFileId
            ? {
                ...f,
                content: newContent,
                modified: true,
                pinned: true,
                preview: false
              }
            : f
        )
      )
    },
    [activeFileId, workspaceSelectionKey]
  )

  // Create new file/folder
  const handleCreateFile = useCallback(async () => {
    if (!id || !projectDataPath || !workspaceRoot || !newFileName.trim() || newFileSubmitting) return

    setNewFileSubmitting(true)
    try {
      const ensuredWorkspaceRoot = await CodingWorkspaceGateway.ensureWorkspaceRoot(id, projectDataPath)
      const basePath = selectedPath || ensuredWorkspaceRoot
      const isFolder = selectedPath ? await CodingWorkspaceGateway.isDirectory(id, projectDataPath, selectedPath) : true
      const parentPath = isFolder ? selectedPath || basePath : selectedPath?.replace(/[\\/][^\\/]+$/, '') || basePath
      const newPath = `${parentPath}/${newFileName.trim()}`
      const nextExpandedKeys = parentPath
        ? Array.from(new Set([...expandedKeysRef.current, normalizeTreePath(parentPath)]))
        : expandedKeysRef.current

      if (newFileIsFolder) {
        await CodingWorkspaceGateway.mkdir(id, projectDataPath, newPath)
      } else {
        await CodingWorkspaceGateway.writeFile(id, projectDataPath, newPath, '')
      }

      setNewFileOpen(false)
      setNewFileName('')
      setExpandedKeys(nextExpandedKeys)
      await loadFileTree(undefined, nextExpandedKeys)

      if (!newFileIsFolder) {
        await patchCodeGraphAfterFiles([newPath], 'create')
        await handleOpenFile(newPath)
      }

      messageApi.success(t('coding.created', '创建成功'))
    } catch (error) {
      console.error('Failed to create:', error)
      messageApi.error(error instanceof Error ? error.message : t('coding.createFailed', '创建失败'))
    } finally {
      setNewFileSubmitting(false)
    }
  }, [
    id,
    messageApi,
    projectDataPath,
    workspaceRoot,
    selectedPath,
    newFileName,
    newFileIsFolder,
    newFileSubmitting,
    loadFileTree,
    handleOpenFile,
    patchCodeGraphAfterFiles,
    t
  ])

  const resolveFileTreePasteTargetDirectory = useCallback(
    async (targetPath: string | undefined, workspaceRootPath: string) => {
      const candidatePath = targetPath || selectedPath
      if (!candidatePath) {
        return workspaceRootPath
      }

      if (!id || !projectDataPath) {
        return candidatePath.replace(/[\\/][^\\/]+$/, '') || workspaceRootPath
      }

      const isTargetDirectory = await CodingWorkspaceGateway.isDirectory(id, projectDataPath, candidatePath)

      return candidatePath
        ? isTargetDirectory
          ? candidatePath
          : candidatePath.replace(/[\\/][^\\/]+$/, '') || workspaceRootPath
        : workspaceRootPath
    },
    [id, projectDataPath, selectedPath]
  )

  const getFileTreeClipboardConflictNames = useCallback(
    async (sourcePaths: string[], targetDir: string) => {
      if (!id || !projectDataPath) {
        return []
      }

      const existingPaths = await CodingWorkspaceGateway.listDirectory(id, projectDataPath, targetDir).catch(() => [])
      const useCaseInsensitiveNameComparison =
        !isRemoteWorkspace && typeof navigator !== 'undefined' && /win/i.test(navigator.platform)
      const normalizeEntryName = (name: string) => (useCaseInsensitiveNameComparison ? name.toLowerCase() : name)
      const existingNames = new Set(existingPaths.map((itemPath) => normalizeEntryName(getPathName(itemPath))))
      const sourceNames = sourcePaths.map((entryPath) => getPathName(entryPath))
      const sourceNameCounts = new Map<string, number>()

      for (const entryName of sourceNames) {
        const normalizedEntryName = normalizeEntryName(entryName)
        sourceNameCounts.set(normalizedEntryName, (sourceNameCounts.get(normalizedEntryName) || 0) + 1)
      }

      return sourceNames.filter((entryName, index, allNames) => {
        const normalizedEntryName = normalizeEntryName(entryName)
        const duplicateInClipboard = (sourceNameCounts.get(normalizedEntryName) || 0) > 1
        return (
          (existingNames.has(normalizedEntryName) || duplicateInClipboard) &&
          allNames.findIndex((itemName) => normalizeEntryName(itemName) === normalizedEntryName) === index
        )
      })
    },
    [id, isRemoteWorkspace, projectDataPath]
  )

  const pasteFileTreeClipboardEntries = useCallback(
    async (
      clipboardState: FileTreeClipboardState,
      targetDir: string,
      conflictStrategy: 'overwrite' | 'autoRename'
    ): Promise<{ count: number; paths: string[] }> => {
      if (!id || !projectDataPath) {
        return { count: 0, paths: [] }
      }

      const sourcePaths = collapseNestedSelectionPaths(clipboardState.sourcePaths)
      if (!sourcePaths.length) {
        return { count: 0, paths: [] }
      }

      if (clipboardState.sourceWorkspaceKind === 'remote') {
        if (!clipboardState.projectId || !clipboardState.projectDataPath) {
          throw new Error(t('coding.clipboardEmpty', '剪贴板里没有可粘贴的文件'))
        }

        if (!isRemoteWorkspace) {
          const downloadResult = await CodingWorkspaceGateway.downloadToLocal(
            clipboardState.projectId,
            clipboardState.projectDataPath,
            {
              sourcePaths,
              targetDir,
              conflictStrategy
            }
          )
          if (!downloadResult.success) {
            throw new Error(downloadResult.error || t('coding.pasteFailed', '粘贴文件失败'))
          }
          return { count: downloadResult.downloadedPaths.length, paths: downloadResult.downloadedPaths }
        }

        const tempClipboardDir = `${projectDataPath}/.easyidea-file-clipboard/${uuid()}`
        await window.api.file.mkdir(tempClipboardDir)

        try {
          const downloadResult = await CodingWorkspaceGateway.downloadToLocal(
            clipboardState.projectId,
            clipboardState.projectDataPath,
            {
              sourcePaths,
              targetDir: tempClipboardDir,
              conflictStrategy: 'autoRename'
            }
          )
          if (!downloadResult.success) {
            throw new Error(downloadResult.error || t('coding.pasteFailed', '粘贴文件失败'))
          }

          if (downloadResult.downloadedPaths.length === 0) {
            return { count: 0, paths: [] }
          }

          const uploadResult = await CodingWorkspaceGateway.uploadLocalEntries(id, projectDataPath, {
            sourcePaths: downloadResult.downloadedPaths,
            targetDir,
            conflictStrategy
          })
          if (!uploadResult.success) {
            throw new Error(uploadResult.error || t('coding.pasteFailed', '粘贴文件失败'))
          }

          return { count: uploadResult.copiedPaths.length, paths: uploadResult.copiedPaths }
        } finally {
          await window.api.file.deleteExternalDir(tempClipboardDir).catch(() => undefined)
        }
      }

      if (isRemoteWorkspace) {
        const uploadResult = await CodingWorkspaceGateway.uploadLocalEntries(id, projectDataPath, {
          sourcePaths,
          targetDir,
          conflictStrategy
        })
        if (!uploadResult.success) {
          throw new Error(uploadResult.error || t('coding.pasteFailed', '粘贴文件失败'))
        }
        return { count: uploadResult.copiedPaths.length, paths: uploadResult.copiedPaths }
      }

      const copiedPaths = await window.api.file.copyExternalEntries(sourcePaths, targetDir, conflictStrategy)
      return { count: copiedPaths.length, paths: copiedPaths }
    },
    [id, isRemoteWorkspace, projectDataPath, t]
  )

  const handleCopyFileTreeEntries = useCallback(
    async (paths: string[]) => {
      const sourcePaths = collapseNestedSelectionPaths(paths)
      if (!sourcePaths.length) {
        return
      }

      let copiedToSystemClipboard = false
      if (!isRemoteWorkspace) {
        copiedToSystemClipboard = await window.api.file.setClipboardEntries(sourcePaths)
      }

      setFileTreeClipboard(
        copiedToSystemClipboard
          ? null
          : {
              sourcePaths,
              sourceWorkspaceKind: isRemoteWorkspace ? 'remote' : 'local',
              projectId: id || '',
              projectDataPath: projectDataPath || ''
            }
      )

      messageApi.success(
        sourcePaths.length > 1
          ? t('coding.copiedItems', {
              count: sourcePaths.length,
              defaultValue: `已复制 ${sourcePaths.length} 项`
            })
          : t('common.copied', '已复制')
      )
    },
    [id, isRemoteWorkspace, messageApi, projectDataPath, t]
  )

  // Delete file
  const handleDeleteFile = useCallback(
    (paths: string[]) => {
      const deletePaths = collapseNestedSelectionPaths(paths)
      if (!id || !projectDataPath) {
        return
      }

      if (!deletePaths.length) {
        return
      }

      modal.confirm({
        title: t('common.delete', '删除'),
        content:
          deletePaths.length > 1
            ? t('coding.deleteMultiConfirm', {
                count: deletePaths.length,
                defaultValue: `确定要删除这 ${deletePaths.length} 项吗？`
              })
            : t('coding.deleteSingleConfirm', {
                name: getPathName(deletePaths[0]),
                defaultValue: `确定要删除“${getPathName(deletePaths[0])}”吗？`
              }),
        okText: t('common.delete', '删除'),
        cancelText: t('common.cancel', '取消'),
        okButtonProps: {
          danger: true
        },
        onOk: async () => {
          try {
            for (const deletePath of deletePaths) {
              await CodingWorkspaceGateway.deletePath(id, projectDataPath, deletePath)
            }

            const remainingOpenFiles = openFilesRef.current.filter(
              (file) => !deletePaths.some((deletePath) => isSameOrNestedTreePath(file.path, deletePath))
            )
            setOpenFiles(remainingOpenFiles)

            const currentActiveFileId = activeFileIdRef.current
            if (currentActiveFileId === CODE_MAP_TAB_ID) {
              if (!codeMapTabOpenRef.current) {
                setActiveFileId(getCodeMapAwareFallbackCodingEditorTabId(remainingOpenFiles, false))
              }
            } else if (currentActiveFileId && !remainingOpenFiles.some((file) => file.id === currentActiveFileId)) {
              setActiveFileId(getCodeMapAwareFallbackCodingEditorTabId(remainingOpenFiles, codeMapTabOpenRef.current))
            }

            setSelectedPaths([])
            setSelectedPath(null)
            setSelectionAnchorPath(null)

            await patchCodeGraphAfterFiles(deletePaths, 'delete')
            await loadFileTree()
            messageApi.success(
              deletePaths.length > 1
                ? t('coding.deletedItems', {
                    count: deletePaths.length,
                    defaultValue: `已删除 ${deletePaths.length} 项`
                  })
                : t('common.deleted', '已删除')
            )
          } catch (error) {
            console.error('Failed to delete:', error)
            messageApi.error(error instanceof Error ? error.message : t('common.deleteFailed', '删除失败'))
            throw error
          }
        }
      })
    },
    [id, loadFileTree, messageApi, modal, patchCodeGraphAfterFiles, projectDataPath, t]
  )

  // Rename file/folder
  const handleRenameFile = useCallback(
    async (oldPath: string, newName: string) => {
      if (!id || !projectDataPath) {
        return
      }

      try {
        await CodingWorkspaceGateway.rename(id, projectDataPath, oldPath, newName)
        const newPath = buildSiblingPath(oldPath, newName)
        setOpenFiles((files) =>
          files.map((f) => {
            if (f.path === oldPath || f.path.replace(/\//g, '\\') === oldPath.replace(/\//g, '\\')) {
              return { ...f, path: newPath, name: newName }
            }
            return f
          })
        )
        setSelectedPaths((paths) => paths.map((path) => replacePathPrefix(path, oldPath, newPath)))
        setSelectedPath((path) => (path ? replacePathPrefix(path, oldPath, newPath) : path))
        setSelectionAnchorPath((path) => (path ? replacePathPrefix(path, oldPath, newPath) : path))
        await patchCodeGraphAfterFiles([{ path: newPath, previousPath: oldPath, mutation: 'rename' }], 'rename')
        await loadFileTree()
        revealPathInTree(newPath)
        messageApi.success(t('common.renamed', '已重命名'))
      } catch (error) {
        console.error('Failed to rename:', error)
        messageApi.error(t('common.renameFailed', '重命名失败'))
      }
    },
    [id, loadFileTree, messageApi, patchCodeGraphAfterFiles, projectDataPath, revealPathInTree, t]
  )

  const handleMoveFilesInTree = useCallback(
    async (sourcePaths: string[], targetFolderPath: string) => {
      if (!id || !projectDataPath || !workspaceRoot) {
        return
      }
      const parentOf = (p: string) => p.replace(/[\\/][^\\/]+$/, '')
      const samePathLoose = (a: string, b: string) => a.replace(/\\/g, '/') === b.replace(/\\/g, '/')
      // 跳过“已在目标目录”的源（纯 no-op）
      const sources = sourcePaths.filter((p) => !samePathLoose(parentOf(p), targetFolderPath))
      if (!sources.length) {
        return
      }
      if (isRemoteWorkspace) {
        messageApi.info(t('coding.remoteMoveUnsupported', '远程工作区暂不支持拖拽移动'))
        return
      }
      try {
        const conflictNames = await getFileTreeClipboardConflictNames(sources, targetFolderPath)
        const strategy = conflictNames.length ? await chooseConflictStrategy(conflictNames) : 'autoRename'
        if (!strategy) {
          return
        }
        const newPaths = await window.api.file.moveExternalEntries(sources, targetFolderPath, strategy)
        // 用返回的新路径修正已打开标签页与选中项（源可能是文件夹，需前缀替换其下的文件）
        const remap = (path: string): string => {
          for (let i = 0; i < sources.length; i += 1) {
            const src = sources[i]
            const next = newPaths[i]
            if (!next) continue
            if (samePathLoose(path, src) || path.replace(/\\/g, '/').startsWith(`${src.replace(/\\/g, '/')}/`)) {
              return replacePathPrefix(path, src, next)
            }
          }
          return path
        }
        setOpenFiles((files) =>
          files.map((f) => {
            const nextPath = remap(f.path)
            return nextPath === f.path ? f : { ...f, path: nextPath, name: getFileNameFromPath(nextPath) }
          })
        )
        setSelectedPaths((paths) => paths.map(remap))
        setSelectedPath((path) => (path ? remap(path) : path))
        await patchCodeGraphAfterFiles(
          sources.map((src, i) => ({ path: newPaths[i] || src, previousPath: src, mutation: 'rename' as const })),
          'rename'
        )
        await loadFileTree()
        if (newPaths[0]) {
          revealPathInTree(newPaths[0])
        }
        messageApi.success(
          sources.length > 1
            ? `${t('coding.moved', '已移动')} ${sources.length} ${t('coding.filesCount', '个文件')}`
            : t('coding.moved', '已移动')
        )
      } catch (error) {
        console.error('Failed to move files:', error)
        messageApi.error(t('coding.moveFailed', '移动失败'))
      }
    },
    [
      chooseConflictStrategy,
      id,
      isRemoteWorkspace,
      loadFileTree,
      messageApi,
      patchCodeGraphAfterFiles,
      projectDataPath,
      revealPathInTree,
      t,
      workspaceRoot
    ]
  )

  const handlePasteIntoFileTree = useCallback(
    async (targetPath?: string) => {
      if (!id || !projectDataPath || !workspaceRoot) {
        messageApi.warning(t('coding.setPathFirst', '请先设置项目路径'))
        return
      }

      try {
        const ensuredWorkspaceRoot = await CodingWorkspaceGateway.ensureWorkspaceRoot(id, projectDataPath)
        const clipboardEntries = await window.api.file.getClipboardEntries()

        if (clipboardEntries.length > 0 && !isRemoteWorkspace) {
          const outcome = await pasteClipboardEntriesIntoDirectory({
            selectedPath: targetPath || selectedPath,
            fallbackDir: ensuredWorkspaceRoot,
            chooseConflictStrategy
          })

          if (outcome.status === 'empty') {
            messageApi.info(t('coding.clipboardEmpty', '剪贴板里没有可粘贴的文件'))
            return
          }

          if (outcome.status !== 'pasted') {
            return
          }

          await patchCodeGraphAfterFiles(outcome.paths, 'paste')
          await loadFileTree()
          messageApi.success(
            outcome.count > 1
              ? `${t('common.paste', '粘贴')} ${outcome.count} ${t('coding.filesCount', '个文件')}`
              : t('coding.pasteSuccess', '文件已粘贴')
          )
          return
        }

        if (clipboardEntries.length > 0) {
          const resolvedTargetDir = await resolveFileTreePasteTargetDirectory(targetPath, ensuredWorkspaceRoot)
          const conflictNames = await getFileTreeClipboardConflictNames(
            clipboardEntries.map((entry) => entry.path),
            resolvedTargetDir
          )
          const strategy = conflictNames.length ? await chooseConflictStrategy(conflictNames) : 'autoRename'
          if (!strategy) {
            return
          }

          const uploadResult = await CodingWorkspaceGateway.uploadLocalEntries(id, projectDataPath, {
            sourcePaths: clipboardEntries.map((entry) => entry.path),
            targetDir: resolvedTargetDir,
            conflictStrategy: strategy
          })
          if (!uploadResult.success) {
            throw new Error(uploadResult.error || t('coding.pasteFailed', '粘贴文件失败'))
          }

          await patchCodeGraphAfterFiles(uploadResult.copiedPaths, 'upload')
          await loadFileTree()
          const count = uploadResult.copiedPaths.length
          messageApi.success(
            count > 1
              ? `${t('common.paste', '粘贴')} ${count} ${t('coding.filesCount', '个文件')}`
              : t('coding.pasteSuccess', '文件已粘贴')
          )
          return
        }

        if (!fileTreeClipboard?.sourcePaths.length) {
          messageApi.info(t('coding.clipboardEmpty', '剪贴板里没有可粘贴的文件'))
          return
        }

        const resolvedTargetDir = await resolveFileTreePasteTargetDirectory(targetPath, ensuredWorkspaceRoot)
        const conflictNames = await getFileTreeClipboardConflictNames(fileTreeClipboard.sourcePaths, resolvedTargetDir)
        const strategy = conflictNames.length ? await chooseConflictStrategy(conflictNames) : 'autoRename'
        if (!strategy) {
          return
        }

        const pasted = await pasteFileTreeClipboardEntries(fileTreeClipboard, resolvedTargetDir, strategy)
        await patchCodeGraphAfterFiles(pasted.paths, 'paste')
        await loadFileTree()
        messageApi.success(
          pasted.count > 1
            ? `${t('common.paste', '粘贴')} ${pasted.count} ${t('coding.filesCount', '个文件')}`
            : t('coding.pasteSuccess', '文件已粘贴')
        )
      } catch (error) {
        console.error('Failed to paste files:', error)
        messageApi.error(error instanceof Error ? error.message : t('coding.pasteFailed', '粘贴文件失败'))
      }
    },
    [
      chooseConflictStrategy,
      fileTreeClipboard,
      getFileTreeClipboardConflictNames,
      id,
      isRemoteWorkspace,
      loadFileTree,
      messageApi,
      patchCodeGraphAfterFiles,
      pasteFileTreeClipboardEntries,
      projectDataPath,
      resolveFileTreePasteTargetDirectory,
      selectedPath,
      t,
      workspaceRoot
    ]
  )

  const handleClearFileTreeSelection = useCallback(() => {
    applySingleTreeSelection(null)
  }, [applySingleTreeSelection])

  const handleFileTreeSelect = useCallback(
    (path: string, options?: TreeSelectionOptions) => {
      const isToggleSelection = Boolean(options?.ctrlKey || options?.metaKey)
      const isRangeSelection = Boolean(options?.shiftKey)
      const isContextMenu = options?.source === 'contextmenu'
      const normalizedPath = normalizeTreePath(path)
      const isAlreadySelected = selectedPaths.some((entryPath) => normalizeTreePath(entryPath) === normalizedPath)

      let nextSelectedPaths = selectedPaths
      let nextSelectedPath: string | null = path
      let nextAnchorPath: string | null = selectionAnchorPath

      if (isContextMenu) {
        nextSelectedPaths = isAlreadySelected ? selectedPaths : [path]
        nextAnchorPath = path
      } else if (isRangeSelection && selectionAnchorPath) {
        const rangeSelectionPaths = getRangeSelectionPaths(fileTree, expandedKeys, selectionAnchorPath, path)
        nextSelectedPaths = isToggleSelection
          ? sortSelectionPaths([...selectedPaths, ...rangeSelectionPaths], fileTree, expandedKeys)
          : rangeSelectionPaths
      } else if (isRangeSelection) {
        nextSelectedPaths = [path]
        nextAnchorPath = path
      } else if (isToggleSelection) {
        nextSelectedPaths = isAlreadySelected
          ? sortSelectionPaths(
              selectedPaths.filter((entryPath) => normalizeTreePath(entryPath) !== normalizedPath),
              fileTree,
              expandedKeys
            )
          : sortSelectionPaths([...selectedPaths, path], fileTree, expandedKeys)
        nextAnchorPath = path
        nextSelectedPath = nextSelectedPaths.some((entryPath) => normalizeTreePath(entryPath) === normalizedPath)
          ? path
          : nextSelectedPaths[nextSelectedPaths.length - 1] || null
      } else {
        nextSelectedPaths = [path]
        nextAnchorPath = path
      }

      if (nextSelectedPaths.length === 0) {
        nextSelectedPath = null
        nextAnchorPath = null
      }

      setSelectedPaths(nextSelectedPaths)
      setSelectedPath(nextSelectedPath)
      setSelectionAnchorPath(nextAnchorPath)

      if (!isContextMenu && !isToggleSelection && !isRangeSelection && nextSelectedPath) {
        void handleOpenFile(nextSelectedPath, { isDirectory: options?.isDirectory, preview: true })
      }
    },
    [expandedKeys, fileTree, handleOpenFile, selectedPaths, selectionAnchorPath]
  )

  const handleDownloadRemoteEntries = useCallback(
    async (paths: string[]) => {
      if (!id || !projectDataPath || paths.length === 0) {
        return
      }

      try {
        const defaultTargetDir = localCodingDir || projectDataPath
        if (defaultTargetDir) {
          await window.api.file.mkdir(defaultTargetDir)
        }

        const targetDir = await window.api.file.selectFolder(
          defaultTargetDir
            ? {
                defaultPath: defaultTargetDir
              }
            : undefined
        )
        if (!targetDir) {
          return
        }

        const sourcePaths = collapseNestedSelectionPaths(paths)
        const downloadResult = await CodingWorkspaceGateway.downloadToLocal(id, projectDataPath, {
          sourcePaths,
          targetDir,
          conflictStrategy: 'autoRename'
        })
        if (!downloadResult.success) {
          throw new Error(downloadResult.error || '\u4e0b\u8f7d\u5931\u8d25')
        }

        if (downloadResult.downloadedPaths.length === 0) {
          messageApi.info('\u6ca1\u6709\u53ef\u4e0b\u8f7d\u7684\u6761\u76ee')
          return
        }

        messageApi.success(
          downloadResult.downloadedPaths.length > 1
            ? `\u5df2\u4e0b\u8f7d ${downloadResult.downloadedPaths.length} \u9879`
            : '\u4e0b\u8f7d\u6210\u529f'
        )
      } catch (error) {
        messageApi.error(error instanceof Error ? error.message : '\u4e0b\u8f7d\u5931\u8d25')
      }
    },
    [id, localCodingDir, messageApi, projectDataPath]
  )

  // Cross-module generate is sent through the right OpenCode assistant.
  const handleCrossGenerate = useCallback(
    async (request: CrossGeneratePromptRequest) => {
      if (!id) return
      queueInternalModuleTask(request.visiblePrompt, request.internalSystemPrompt, { mode: 'plan' })
    },
    [id, queueInternalModuleTask]
  )

  const handleActivateWorkspace = useCallback(
    async (kind: CodingWorkspaceKind, profileId?: string) => {
      if (!id || !projectDataPath) {
        return
      }

      try {
        resetWorkspaceView()
        remoteIdeFallbackNoticeRef.current = false
        remoteIdeErrorTextRef.current = ''
        setPreferRemoteBuiltinEditor(false)

        if (kind === 'remote' && profileId) {
          await CodingWorkspaceGateway.activateRemote(id, profileId)
        } else {
          await CodingWorkspaceGateway.activateLocal(id)
        }

        await loadWorkspaceState()
        const nextWorkspace = await CodingWorkspaceGateway.getActiveWorkspace(id, projectDataPath)
        await loadFileTree(nextWorkspace, [])
        setRemoteIdeRefreshToken((value) => value + 1)
        messageApi.success(
          kind === 'remote' ? t('coding.workspace.switchedToRemote') : t('coding.workspace.switchedToLocal')
        )
      } catch (error) {
        console.error('Failed to activate workspace:', error)
        messageApi.error(error instanceof Error ? error.message : t('coding.workspace.switchFailed'))
      }
    },
    [id, loadFileTree, loadWorkspaceState, messageApi, projectDataPath, resetWorkspaceView, t]
  )

  const handleEditorTabChange = useCallback(
    (nextFileId: string) => {
      if (nextFileId === '__remote__') {
        return
      }
      if (nextFileId === CODE_MAP_TAB_ID) {
        handleOpenCodeMap()
        return
      }
      activateEditorFile(nextFileId)
      const nextFile = openFiles.find((file) => file.id === nextFileId)
      if (!nextFile) {
        return
      }
      applySingleTreeSelection(nextFile.path)
      revealPathInTree(nextFile.path)
      if (isRemoteWorkspace && !useRemoteBuiltinEditor && id && projectDataPath) {
        void CodingWorkspaceGateway.openFileInIde(id, projectDataPath, nextFile.path)
      }
    },
    [
      applySingleTreeSelection,
      activateEditorFile,
      handleOpenCodeMap,
      id,
      isRemoteWorkspace,
      openFiles,
      projectDataPath,
      revealPathInTree,
      useRemoteBuiltinEditor
    ]
  )

  const handleShowStarterTerminal = useCallback(() => {
    setRunnerTerminalVersion((value) => value + 1)
    setShowTerminal(true)
  }, [])

  const openQuickOpen = useCallback(() => {
    setQuickOpenQuery('')
    setQuickOpenActiveIndex(0)
    setQuickOpenOpen(true)
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'p') {
        return
      }
      event.preventDefault()
      openQuickOpen()
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [openQuickOpen])

  const quickOpenCandidates = useMemo<QuickOpenCandidate[]>(() => {
    const candidatesByPath = new Map<string, QuickOpenCandidate>()
    const addCandidate = (candidate: QuickOpenCandidate) => {
      const normalizedPath = normalizeTreePath(candidate.path)
      if (!normalizedPath) {
        return
      }
      const existing = candidatesByPath.get(normalizedPath)
      if (
        !existing ||
        getQuickOpenSourceRank(candidate.source) < getQuickOpenSourceRank(existing.source) ||
        (candidate.lastActiveAt || 0) > (existing.lastActiveAt || 0)
      ) {
        candidatesByPath.set(normalizedPath, {
          ...candidate,
          path: normalizedPath
        })
      }
    }

    for (const file of openFiles) {
      if (file.kind === 'image') {
        continue
      }
      addCandidate({
        path: file.path,
        name: file.name,
        relativePath: getRelativeWorkspacePath(file.path, workspaceRoot) || file.path,
        source: 'open',
        lastActiveAt: file.lastActiveAt
      })
    }

    if (quickOpenOpen) {
      for (const document of documentStoreRef.current.getCachedDocuments(workspaceSelectionKey)) {
        addCandidate({
          path: document.resourcePath,
          name: getPathName(document.resourcePath),
          relativePath: getRelativeWorkspacePath(document.resourcePath, workspaceRoot) || document.resourcePath,
          source: 'cached',
          lastActiveAt: document.lastAccessedAt
        })
      }
    }

    for (const node of flattenTreeNodes(fileTree)) {
      if (node.type !== 'file') {
        continue
      }
      addCandidate({
        path: node.externalPath,
        name: getPathName(node.externalPath),
        relativePath: getRelativeWorkspacePath(node.externalPath, workspaceRoot) || node.externalPath,
        source: 'workspace'
      })
    }

    const scoredCandidates = Array.from(candidatesByPath.values())
      .map((candidate) => ({
        candidate,
        score: scoreQuickOpenCandidate(candidate, quickOpenQuery)
      }))
      .filter(({ score }) => score > 0)
      .sort((left, right) => {
        if (right.score !== left.score) return right.score - left.score
        const sourceRank =
          getQuickOpenSourceRank(left.candidate.source) - getQuickOpenSourceRank(right.candidate.source)
        if (sourceRank !== 0) return sourceRank
        return (right.candidate.lastActiveAt || 0) - (left.candidate.lastActiveAt || 0)
      })

    return scoredCandidates.slice(0, QUICK_OPEN_MAX_ITEMS).map(({ candidate }) => candidate)
  }, [fileTree, openFiles, quickOpenOpen, quickOpenQuery, workspaceRoot, workspaceSelectionKey])

  useEffect(() => {
    setQuickOpenActiveIndex(0)
  }, [quickOpenOpen, quickOpenQuery])

  const openQuickOpenCandidate = useCallback(
    (candidate?: QuickOpenCandidate) => {
      if (!candidate) {
        return
      }
      setQuickOpenOpen(false)
      setQuickOpenQuery('')
      void handleOpenFile(candidate.path, { pinned: true })
    },
    [handleOpenFile]
  )

  const runProfileMenuItems = useMemo<MenuProps['items']>(() => {
    const items: NonNullable<MenuProps['items']> = []

    runProfiles.forEach((profile) => {
      const label = getRunProfileDisplayName(profile, t)
      items.push({
        key: `profile-${profile.id}`,
        label: `${activeRunProfile?.id === profile.id ? '✓ ' : ''}${label}`,
        onClick: () => void handleRunProfileExecute(profile, { refreshConfig: true })
      })
    })

    if (items.length > 0) {
      items.push({ type: 'divider' })
    }

    items.push(
      {
        key: 'detect-env',
        label: environmentLoading
          ? t('coding.environment.detecting', '正在检测环境...')
          : t('coding.environment.detect', '检测环境'),
        onClick: () => void handleDetectEnvironment()
      },
      {
        key: 'edit-run-config',
        label: t('coding.environment.editRunConfig', '编辑启动项'),
        onClick: () => void handleEditRunConfig()
      },
      {
        key: 'assistant-run-config',
        label: t('coding.environment.assistantRunConfig', '让 AI 配置启动项'),
        onClick: () => handleAskAssistantConfigureRun()
      }
    )

    return items
  }, [
    activeRunProfile?.id,
    environmentLoading,
    handleAskAssistantConfigureRun,
    handleDetectEnvironment,
    handleEditRunConfig,
    handleRunProfileExecute,
    runProfiles,
    t
  ])

  const codeGraphMenuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'open-graph',
        label: t('coding.codeMap.menuOpen'),
        icon: <Graph size={14} />,
        onClick: () => handleOpenCodeMap()
      },
      {
        key: 'open-impact',
        label: t('coding.codeMap.menuImpact'),
        icon: <GitDiff size={14} />,
        disabled: workspaceKind === 'remote',
        onClick: () => void handleLoadGitImpact()
      },
      codeGraphStatus?.exists
        ? {
            key: 'update-map',
            label: t('coding.codeMap.menuUpdateOnly'),
            icon: <ArrowsClockwise size={14} />,
            disabled: workspaceKind === 'remote',
            onClick: () => handleOpenAnalyzeCodeGraphDialog('update')
          }
        : {
            key: 'generate-map',
            label: t('coding.codeMap.menuGenerate'),
            icon: <ArrowsClockwise size={14} />,
            disabled: workspaceKind === 'remote',
            onClick: () => handleOpenAnalyzeCodeGraphDialog('generate')
          },
      ...(codeGraphStatus?.exists
        ? [
            {
              key: 'update-map-with-ai',
              label: t('coding.codeMap.menuUpdateWithAi'),
              icon: <Sparkle size={14} />,
              disabled: workspaceKind === 'remote' || moduleChatAssistantBusy,
              onClick: () => handleOpenAnalyzeCodeGraphDialog('update-with-ai')
            },
            {
              key: 'regenerate-map',
              label: t('coding.codeMap.menuRegenerate'),
              icon: <ArrowsClockwise size={14} />,
              danger: true,
              disabled: workspaceKind === 'remote',
              onClick: () => handleOpenAnalyzeCodeGraphDialog('regenerate')
            }
          ]
        : []),
      {
        key: 'semantic',
        label: t('coding.codeMap.menuSemantic'),
        icon: <Sparkle size={14} />,
        disabled: !codeGraphStatus?.exists || moduleChatAssistantBusy,
        onClick: handleSemanticEnhanceCodeGraph
      },
      {
        key: 'deep-read',
        label: t('coding.codeMap.menuDeepRead'),
        icon: <Sparkle size={14} />,
        disabled: !codeGraphStatus?.exists || moduleChatAssistantBusy,
        onClick: () => handleDeepReadCodeGraphTask('graph')
      },
      { type: 'divider' as const },
      {
        key: 'delete',
        label: t('coding.codeMap.menuDelete'),
        danger: true,
        disabled: !codeGraphStatus?.exists,
        onClick: () => void handleDeleteCodeGraph()
      }
    ],
    [
      codeGraphStatus?.exists,
      handleDeleteCodeGraph,
      handleLoadGitImpact,
      handleOpenCodeMap,
      handleOpenAnalyzeCodeGraphDialog,
      handleDeepReadCodeGraphTask,
      handleSemanticEnhanceCodeGraph,
      moduleChatAssistantBusy,
      t,
      workspaceKind
    ]
  )

  const codeMapExtraTabItems = useMemo(
    () =>
      codeMapTabOpen
        ? [
            {
              key: CODE_MAP_TAB_ID,
              label: (
                <CodeMapTabLabel title={t('coding.codeMap.tabTitle')}>
                  <Graph size={14} />
                  <span>{t('coding.codeMap.tabLabel')}</span>
                  <CodeMapTabCloseButton
                    type="button"
                    aria-label={t('coding.codeMap.closeTab')}
                    onClick={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      handleCloseCodeMapTab()
                    }}>
                    <X size={12} />
                  </CodeMapTabCloseButton>
                </CodeMapTabLabel>
              )
            }
          ]
        : [],
    [codeMapTabOpen, handleCloseCodeMapTab, t]
  )

  const flattenedTreeData = flattenTreeNodes(fileTree)
  const preferredCodeNode = findPreferredCodeNode(fileTree)
  const preferredSourceFolderNode = findPreferredSourceFolderNode(fileTree)
  const preferredCodePath = preferredCodeNode?.externalPath || null
  const preferredCodeRelativePath = preferredCodePath ? getRelativeWorkspacePath(preferredCodePath, workspaceRoot) : ''
  const preferredSourceFolderPath = preferredSourceFolderNode?.externalPath || null
  const preferredSourceFolderRelativePath = preferredSourceFolderPath
    ? getRelativeWorkspacePath(preferredSourceFolderPath, workspaceRoot)
    : ''
  const hasWorkspaceFiles = flattenedTreeData.some((node) => node.type === 'file')
  const starterNewFileTargetPath = preferredSourceFolderPath || selectedPath || workspaceRoot || null

  const openCreateDialog = useCallback(
    (isFolder: boolean, parentPath?: string | null) => {
      const nextPath = parentPath || workspaceRoot || null
      applySingleTreeSelection(nextPath)
      revealPathInTree(nextPath, { includeSelf: true })
      setNewFileName('')
      setNewFileIsFolder(isFolder)
      setNewFileOpen(true)
    },
    [applySingleTreeSelection, revealPathInTree, workspaceRoot]
  )

  const handleStartNewFileFromStarter = useCallback(() => {
    openCreateDialog(false, starterNewFileTargetPath)
  }, [openCreateDialog, starterNewFileTargetPath])

  const handleOpenInExplorer = useCallback(
    async (targetPath: string) => {
      if (!id || !projectDataPath || !targetPath || isRemoteWorkspace) {
        return
      }

      if (targetPath === workspaceRoot) {
        await CodingWorkspaceGateway.ensureWorkspaceRoot(id, projectDataPath)
      }

      await CodingWorkspaceGateway.showInFolder(id, projectDataPath, targetPath)
    },
    [id, isRemoteWorkspace, projectDataPath, workspaceRoot]
  )

  const workspaceBlankContextMenuItems = useMemo<MenuProps['items']>(() => {
    const items: MenuProps['items'] = []

    if (!isRemoteWorkspace && workspaceRoot) {
      items.push({
        key: 'openInExplorer',
        label: t('coding.openInExplorer', '在文件管理器中打开'),
        onClick: () => void handleOpenInExplorer(workspaceRoot)
      })
    }

    if (workspaceRoot) {
      items.push(
        {
          key: 'newFile',
          label: t('coding.newFile', '新建文件'),
          icon: <FilePlus size={14} />,
          onClick: () => openCreateDialog(false, workspaceRoot)
        },
        {
          key: 'newFolder',
          label: t('coding.newFolder', '新建文件夹'),
          icon: <FolderPlus size={14} />,
          onClick: () => openCreateDialog(true, workspaceRoot)
        },
        { type: 'divider' }
      )
    }

    items.push({
      key: 'paste',
      label: t('common.paste', '粘贴'),
      onClick: () => void handlePasteIntoFileTree(workspaceRoot || undefined)
    })

    return items
  }, [handleOpenInExplorer, handlePasteIntoFileTree, isRemoteWorkspace, openCreateDialog, t, workspaceRoot])

  const renderEnvironmentStatus = () => {
    const detectedLanguages =
      environmentReport?.languages.filter((language) => language.detected).map((language) => language.language) || []
    const missingTools = environmentReport?.missingRequiredTools || []
    const profileCount = runProfiles.length

    if (!environmentReport && profileCount === 0) {
      return null
    }

    return (
      <EnvironmentStatusCard>
        <EnvironmentStatusMain>
          <EnvironmentStatusTitle>
            {detectedLanguages.length > 0
              ? t('coding.environment.detectedTitle', '已识别运行环境')
              : t('coding.environment.profileTitle', '项目启动项')}
          </EnvironmentStatusTitle>
          <EnvironmentStatusMeta>
            {detectedLanguages.length > 0
              ? detectedLanguages.join(' / ')
              : t('coding.environment.profileCount', '{{count}} 个启动项可用', { count: profileCount })}
          </EnvironmentStatusMeta>
          {missingTools.length > 0 ? (
            <EnvironmentStatusWarning>
              {t('coding.environment.missingToolsShort', '缺失工具：{{tools}}', {
                tools: missingTools
                  .slice(0, 3)
                  .map((tool: CodingEnvironmentToolReport) => tool.label)
                  .join(', ')
              })}
            </EnvironmentStatusWarning>
          ) : null}
        </EnvironmentStatusMain>
        <EnvironmentStatusActions>
          <Button size="small" onClick={() => void handleDetectEnvironment()} loading={environmentLoading}>
            {t('coding.environment.detect', '检测环境')}
          </Button>
          <Button size="small" onClick={() => void handleEditRunConfig()}>
            {t('coding.environment.editRunConfig', '编辑启动项')}
          </Button>
          <Button size="small" onClick={handleAskAssistantConfigureRun}>
            {t('coding.environment.assistantRunConfig', '让 AI 配置启动项')}
          </Button>
        </EnvironmentStatusActions>
      </EnvironmentStatusCard>
    )
  }

  const renderEditorStarter = () => {
    if (!projectDataPath || !workspaceRoot) {
      return (
        <EmptyEditor>
          <CodingStarterCard>
            <CodingStarterBadge>{t('coding.starterBadge', '代码工作区')}</CodingStarterBadge>
            <CodingStarterTitle>{t('coding.selectFile', '选择文件开始编辑')}</CodingStarterTitle>
            <CodingStarterDescription>
              {t('coding.starterSelectDescription', '请先从左侧文件树选择一个文件，或创建一个新文件开始编程。')}
            </CodingStarterDescription>
            <CodingStarterCodeMapEntry>
              <CodingStarterCodeMapIcon>
                <Graph size={18} />
              </CodingStarterCodeMapIcon>
              <CodingStarterCodeMapCopy>
                <strong>{t('coding.codeMap.entryTitle')}</strong>
                <span>{t('coding.codeMap.entryWaitingDesc')}</span>
              </CodingStarterCodeMapCopy>
              <Button icon={<Graph size={14} />} disabled>
                {t('coding.codeMap.waitingWorkspace')}
              </Button>
            </CodingStarterCodeMapEntry>
          </CodingStarterCard>
        </EmptyEditor>
      )
    }

    return (
      <EmptyEditor>
        <CodingStarterCard>
          <CodingStarterBadge>{t('coding.starterBadge', '代码工作区')}</CodingStarterBadge>
          <CodingStarterTitle>
            {preferredCodePath
              ? t('coding.starterReadyTitle', '当前项目代码已就绪')
              : t('coding.starterBlankTitle', '从这里开始你的第一段代码')}
          </CodingStarterTitle>
          <CodingStarterDescription>
            {preferredCodePath
              ? t('coding.starterReadyDescription', '已识别当前工作区中的代码文件。先打开推荐文件，或直接继续写代码。')
              : t('coding.starterBlankDescription', '这里还没有打开的代码文件。先新建文件，或直接生成首版代码。')}
          </CodingStarterDescription>

          <CodingStarterCodeMapEntry>
            <CodingStarterCodeMapIcon>
              <Graph size={18} />
            </CodingStarterCodeMapIcon>
            <CodingStarterCodeMapCopy>
              <strong>{t('coding.codeMap.entryTitle')}</strong>
              <span>{t('coding.codeMap.entryReadyDesc')}</span>
            </CodingStarterCodeMapCopy>
            <Button icon={<Graph size={14} />} onClick={() => handleOpenCodeMap()}>
              {t('coding.codeMap.menuOpen')}
            </Button>
          </CodingStarterCodeMapEntry>

          {(preferredCodePath || preferredSourceFolderPath) && (
            <CodingStarterMetaRow>
              {preferredCodePath ? (
                <CodingStarterChip>
                  <FileCode size={14} />
                  <span>{preferredCodeRelativePath}</span>
                </CodingStarterChip>
              ) : preferredSourceFolderRelativePath ? (
                <CodingStarterChip>
                  <Folder size={14} />
                  <span>{preferredSourceFolderRelativePath}</span>
                </CodingStarterChip>
              ) : null}
            </CodingStarterMetaRow>
          )}

          {renderEnvironmentStatus()}

          <CodingStarterActions>
            {preferredCodePath ? (
              <Button
                type="primary"
                icon={<FileCode size={14} />}
                onClick={() => void handleOpenFile(preferredCodePath)}>
                {t('coding.starterOpenRecommended', '打开推荐文件')}
              </Button>
            ) : (
              <Button type="primary" icon={<FilePlus size={14} />} onClick={handleStartNewFileFromStarter}>
                {t('coding.newFile', '新建文件')}
              </Button>
            )}
            <CrossGenerateButton
              targetModule="coding"
              projectId={projectId}
              onGenerate={handleCrossGenerate}
              disabled={chatLoading}
              tourId="coding-cross-generate-btn"
              buttonLabel={t('coding.starterGenerateCode', '生成首版代码')}
            />
            {preferredCodePath && (
              <Button icon={<FilePlus size={14} />} onClick={handleStartNewFileFromStarter}>
                {t('coding.newFile', '新建文件')}
              </Button>
            )}
            <Button icon={<Terminal size={14} />} onClick={handleShowStarterTerminal}>
              {t('coding.starterOpenTerminal', '打开终端')}
            </Button>
          </CodingStarterActions>

          <CodingStarterTips>
            <li>{t('coding.starterTipWorkspaceSwitch', '点击左侧工作区名称可切换本地 codes 和远端工作区。')}</li>
            <li>
              {isRemoteWorkspace
                ? t(
                    'coding.starterTipRemoteWorkspace',
                    '当前远端工作区直接连接服务器目录，也可以打开远端终端继续开发。'
                  )
                : t('coding.starterTipRemoteEntry', '需要 Linux 环境时，可从左侧切换到远端工作区继续开发。')}
            </li>
            <li>
              {preferredCodePath || hasWorkspaceFiles
                ? t('coding.starterTipSelect', '打开文件后再提需求，或先选中代码再加入 Chat，结果会更准确。')
                : t('coding.starterTipStart', '如果项目里还没有代码，可以先新建文件，再继续迭代。')}
            </li>
          </CodingStarterTips>
        </CodingStarterCard>
      </EmptyEditor>
    )
  }

  const handleOpenCreateRemoteWorkspace = useCallback(() => {
    setRemoteWizardProfile(null)
    setRemoteWizardOpen(true)
  }, [])

  const handleOpenRemoteWorkspaceSettings = useCallback((profile: CodingWorkspaceProfile) => {
    setRemoteWizardProfile(profile)
    setRemoteWizardOpen(true)
  }, [])

  const handleRemoteWorkspaceWizardClosed = useCallback(() => {
    setRemoteWizardOpen(false)
    setRemoteWizardProfile(null)
  }, [])

  const handleRemoteWorkspaceWizardFinished = useCallback(() => {
    resetWorkspaceView()
    void loadWorkspaceState()
    setRemoteIdeRefreshToken((value) => value + 1)
  }, [loadWorkspaceState, resetWorkspaceView])

  const handleRemoteWorkspaceDeleted = useCallback(() => {
    resetWorkspaceView()
    void loadWorkspaceState()
    setRemoteIdeRefreshToken((value) => value + 1)
  }, [loadWorkspaceState, resetWorkspaceView])

  const workspaceMenuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'workspace-local',
        label: `${workspaceKind === 'local' ? '✓ ' : ''}${t('coding.workspace.localCodes')}`,
        onClick: () => {
          void handleActivateWorkspace('local')
        }
      },
      ...workspaceProfiles.map((profile) => ({
        key: `workspace-remote-${profile.id}`,
        label: (
          <WorkspaceMenuItem>
            <WorkspaceMenuItemLabel>
              {activeWorkspace?.profileId === profile.id ? '✓ ' : ''}
              {profile.name}
            </WorkspaceMenuItemLabel>
            <WorkspaceMenuAction
              type="button"
              aria-label={t('coding.workspace.editRemote')}
              onMouseDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
              }}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                handleOpenRemoteWorkspaceSettings(profile)
              }}>
              <GearSix size={14} />
            </WorkspaceMenuAction>
          </WorkspaceMenuItem>
        ),
        onClick: () => {
          void handleActivateWorkspace('remote', profile.id)
        }
      })),
      { type: 'divider' as const },
      {
        key: 'workspace-add-remote',
        label: t('coding.workspace.addRemote'),
        onClick: handleOpenCreateRemoteWorkspace
      }
    ],
    [
      activeWorkspace?.profileId,
      handleActivateWorkspace,
      handleOpenCreateRemoteWorkspace,
      handleOpenRemoteWorkspaceSettings,
      t,
      workspaceKind,
      workspaceProfiles
    ]
  )

  // File tree data
  // File tree data
  const treeData = fileTree
  const showFileTreeLoadingState =
    Boolean(projectDataPath) && treeData.length === 0 && (fileTreeLoading || !fileTreeResolvedOnce)
  const leftPanelSegmentOptions = useMemo(
    () => [
      {
        label: (
          <LeftPanelSegmentLabel>
            <File size={13} />
            <span>{t('coding.panel.files')}</span>
          </LeftPanelSegmentLabel>
        ),
        value: 'files'
      },
      {
        label: (
          <LeftPanelSegmentLabel>
            <MagnifyingGlass size={13} />
            <span>{t('coding.panel.search')}</span>
          </LeftPanelSegmentLabel>
        ),
        value: 'search'
      },
      {
        label: (
          <LeftPanelSegmentLabel>
            <Flask size={13} />
            <span>{t('coding.panel.experiments')}</span>
          </LeftPanelSegmentLabel>
        ),
        value: 'experiments'
      }
    ],
    [t]
  )

  return (
    <Container>
      {pasteConflictDialog}
      <CodeGraphAnalyzeDialog
        open={codeGraphAnalyzeDialogOpen}
        status={codeGraphStatus}
        workspaceRoot={workspaceRoot}
        loading={codeGraphAnalyzing}
        mode={codeGraphAnalyzeMode}
        onCancel={() => {
          if (!codeGraphAnalyzing) {
            setCodeGraphAnalyzeDialogOpen(false)
          }
        }}
        onConfirm={() => void handleAnalyzeCodeGraph()}
      />
      {/* File Tree Panel */}
      <FileTreePanel
        $collapsed={fileTreeCollapsed}
        style={{ width: fileTreeWidth }}
        ref={fileTreePanelRef}
        tabIndex={0}
        onMouseDownCapture={(event) => {
          if (!shouldFocusProjectExplorerPanel(event.target)) {
            return
          }
          fileTreePanelRef.current?.focus()
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
            e.preventDefault()
            void handlePasteIntoFileTree()
          }
        }}>
        <ProjectExplorerPane
          dataTour="coding-file-tree-header"
          title={
            <Dropdown menu={{ items: workspaceMenuItems }} trigger={['click']}>
              <WorkspaceSwitcher type="text">
                <span>
                  {isRemoteWorkspace
                    ? activeWorkspace?.name || t('coding.workspace.remote')
                    : t('coding.workspace.localCodes')}
                </span>
                <span>▾</span>
              </WorkspaceSwitcher>
            </Dropdown>
          }
          actions={
            <Space size={4}>
              <Tooltip title={t('coding.explorer.collapse')}>
                <HeaderButton aria-label={t('coding.explorer.collapse')} onClick={() => setFileTreeCollapsed(true)}>
                  <CaretLeft size={14} />
                </HeaderButton>
              </Tooltip>
              <Tooltip title={t('common.refresh', '刷新')}>
                <HeaderButton
                  onClick={() => {
                    void loadFileTree()
                  }}
                  disabled={fileTreeLoading}>
                  <SpinningIcon $spinning={fileTreeLoading}>
                    <ArrowsClockwise size={14} />
                  </SpinningIcon>
                </HeaderButton>
              </Tooltip>
            </Space>
          }>
          <CodeMapExplorerEntry $active={isCodeMapActive} $tone={getCodeGraphStatusTone(codeGraphStatus)}>
            <CodeMapExplorerMainButton
              type="button"
              aria-label={t('coding.codeMap.tabTitle')}
              onClick={() => handleOpenCodeMap()}>
              <CodeMapExplorerIcon $active={isCodeMapActive}>
                <Graph size={17} weight="bold" />
              </CodeMapExplorerIcon>
              <CodeMapExplorerCopy>
                <strong>{t('coding.codeMap.tabLabel')}</strong>
                <span>
                  {t('coding.codeMap.quickRead')} · {getCodeGraphStatusText(t, codeGraphStatus)}
                </span>
              </CodeMapExplorerCopy>
            </CodeMapExplorerMainButton>
            <Dropdown menu={{ items: codeGraphMenuItems }} trigger={['click']} placement="bottomRight">
              <CodeMapExplorerMenuButton type="button" aria-label={t('coding.codeMap.moreActions')}>
                <CaretDown size={13} />
              </CodeMapExplorerMenuButton>
            </Dropdown>
          </CodeMapExplorerEntry>
          <LeftPanelModeBar>
            <Segmented
              size="small"
              block
              options={leftPanelSegmentOptions}
              value={leftPanelMode}
              onChange={(value) => {
                const nextMode = value as CodingLeftPanelMode
                setLeftPanelMode(nextMode)
              }}
            />
          </LeftPanelModeBar>
          {leftPanelMode === 'files' && workspaceRoot ? (
            <ExplorerToolbar>
              {!isRemoteWorkspace ? (
                <Segmented
                  size="small"
                  value={explorerScope}
                  onChange={(value) => handleChangeExplorerScope(value as 'module' | 'project')}
                  options={[
                    {
                      label: (
                        <Tooltip title={t('coding.scope.codingHint', '仅显示一秒编程目录 codes/ 下的文件')}>
                          <span>{t('coding.scope.coding', '编程')}</span>
                        </Tooltip>
                      ),
                      value: 'module'
                    },
                    {
                      label: (
                        <Tooltip
                          title={t(
                            'coding.scope.fullProjectHint',
                            '显示完整工程，包括编程、写作、参考文献、报告和数据资产目录'
                          )}>
                          <span>{t('coding.scope.fullProject', '完整工程')}</span>
                        </Tooltip>
                      ),
                      value: 'project'
                    }
                  ]}
                />
              ) : null}
              <ExplorerToolbarSpacer />
              <ExplorerToolbarBtn
                title={t('coding.newFile', '新建文件')}
                onClick={() => openCreateDialog(false, workspaceRoot)}>
                <FilePlus size={15} />
              </ExplorerToolbarBtn>
              <ExplorerToolbarBtn
                title={t('coding.newFolder', '新建文件夹')}
                onClick={() => openCreateDialog(true, workspaceRoot)}>
                <FolderPlus size={15} />
              </ExplorerToolbarBtn>
              <ExplorerToolbarBtn title={t('common.refresh', '刷新')} onClick={() => void loadFileTree()}>
                <ArrowsClockwise size={15} />
              </ExplorerToolbarBtn>
              <ExplorerToolbarBtn title={t('coding.collapseAll', '全部折叠')} onClick={() => handleTreeExpand([])}>
                <ArrowsInLineVertical size={15} />
              </ExplorerToolbarBtn>
            </ExplorerToolbar>
          ) : null}
          {leftPanelMode === 'experiments' ? (
            <SearchPanelContainer>
              <ExperimentRunsPanel
                projectDataPath={projectDataPath || ''}
                workspaceRoot={isRemoteWorkspace ? undefined : workspaceRoot}
                onOpenArtifact={(artifactPath) => {
                  void handleOpenFile(artifactPath).then((opened) => {
                    if (!opened) {
                      void window.api.file.openPath(artifactPath)
                    }
                  })
                }}
              />
            </SearchPanelContainer>
          ) : leftPanelMode === 'search' ? (
            <SearchPanelContainer>
              <WorkspaceSearchPanel
                projectId={id || ''}
                projectDataPath={projectDataPath || ''}
                fileTree={fileTree}
                workspaceKind={workspaceKind}
                onClose={() => setLeftPanelMode('files')}
                onOpenMatch={handleOpenWorkspaceSearchMatch}
              />
            </SearchPanelContainer>
          ) : showFileTreeLoadingState ? (
            <EmptyTree>
              <TreeLoadingCard>
                <TreeLoadingIcon>
                  <SpinningIcon $spinning>
                    <ArrowsClockwise size={18} />
                  </SpinningIcon>
                </TreeLoadingIcon>
                <TreeEmptyTitle>{t('coding.loading', '加载中...')}</TreeEmptyTitle>
                <TreeEmptyHint>
                  {isRemoteWorkspace
                    ? t('coding.remoteTreeLoading', '正在读取远端工作区文件，请稍候。')
                    : t('coding.localTreeLoading', '正在读取本地代码文件，请稍候。')}
                </TreeEmptyHint>
              </TreeLoadingCard>
            </EmptyTree>
          ) : treeData.length > 0 ? (
            <TreeContainer>
              <ProjectExplorerTree
                selectionMode="multiple"
                fileTree={fileTree}
                expandedKeys={expandedKeys}
                selectedPaths={selectedPaths}
                primarySelectedPath={selectedPath}
                loadingPath={openingFilePath}
                workspaceRoot={workspaceRoot}
                workspaceKind={workspaceKind}
                autoRevealPath={autoRevealPath}
                getGitStatus={handleGetGitStatus}
                onExpand={handleTreeExpand}
                onSelect={handleFileTreeSelect}
                onOpen={(path, options) => {
                  void handleOpenFile(path, { isDirectory: options?.isDirectory, pinned: true })
                }}
                onClearSelection={handleClearFileTreeSelection}
                onDelete={handleDeleteFile}
                onRename={handleRenameFile}
                onMove={handleMoveFilesInTree}
                onNewFile={(parentPath) => {
                  openCreateDialog(false, parentPath)
                }}
                onNewFolder={(parentPath) => {
                  openCreateDialog(true, parentPath)
                }}
                onOpenInExplorer={(path) => {
                  void handleOpenInExplorer(path)
                }}
                onOpenInIde={isRemoteWorkspace ? handleOpenFile : undefined}
                onPaste={(path) => {
                  void handlePasteIntoFileTree(path)
                }}
                onCopy={(paths) => {
                  void handleCopyFileTreeEntries(paths)
                }}
                onDownload={isRemoteWorkspace ? (paths) => void handleDownloadRemoteEntries(paths) : undefined}
                getExtraNodeMenuItems={({ node, selectionPaths }) => [
                  {
                    key: 'addToChat',
                    label:
                      selectionPaths.length > 1
                        ? t('coding.contextMenu.addToChatCount', { count: selectionPaths.length })
                        : t('coding.contextMenu.addToChat'),
                    onClick: () => {
                      setShowChat(true)
                      setTimeout(() => {
                        for (const path of selectionPaths) {
                          chatPanelRef.current?.appendReference({ kind: 'file', path })
                        }
                      }, 100)
                    }
                  },
                  !isRemoteWorkspace && selectionPaths.length === 1
                    ? {
                        key: 'addToDataHub',
                        label: t('coding.contextMenu.addToChart'),
                        onClick: async () => {
                          if (!id) return
                          const firstLine = await getFirstLineContent(node.externalPath)
                          addToDataHub({
                            projectId: id,
                            module: 'coding',
                            filePath: node.externalPath,
                            firstLineContent: firstLine,
                            dispatch,
                            navigate
                          })
                        }
                      }
                    : null,
                  !isRemoteWorkspace && selectionPaths.length === 1
                    ? {
                        key: 'updateDataHub',
                        label: t('coding.contextMenu.updateChart'),
                        onClick: async () => {
                          if (!id) return
                          const firstLine = await getFirstLineContent(node.externalPath)
                          updateDataHub({
                            projectId: id,
                            module: 'coding',
                            filePath: node.externalPath,
                            firstLineContent: firstLine,
                            dispatch,
                            navigate
                          })
                        }
                      }
                    : null,
                  ...(!isRemoteWorkspace && selectionPaths.length === 1
                    ? buildGitFileMenuItems({
                        repoPath: projectDataPath,
                        filePath: node.externalPath,
                        isFolder: node.type === 'folder',
                        gitStatus: handleGetGitStatus(node.externalPath),
                        t,
                        onChanged: bumpGitStatus
                      })
                    : [])
                ]}
                renderFileIcon={getFileIcon}
              />
            </TreeContainer>
          ) : (
            <Dropdown
              menu={{
                items: workspaceBlankContextMenuItems
              }}
              trigger={['contextMenu']}>
              <EmptyTree>
                <TreeEmptyCard>
                  <TreeEmptyTitle>
                    {isRemoteWorkspace
                      ? t('coding.remoteNoFiles', '远端目录暂无文件')
                      : projectDataPath
                        ? t('coding.noFiles', '暂无文件')
                        : t('coding.setPathFirst', '请先设置项目路径')}
                  </TreeEmptyTitle>
                  <TreeEmptyHint>
                    {isRemoteWorkspace ? t('coding.tree.remoteEmptyHint') : t('coding.tree.localEmptyHint')}
                  </TreeEmptyHint>
                </TreeEmptyCard>
              </EmptyTree>
            </Dropdown>
          )}
        </ProjectExplorerPane>
        <CollapsedFileTreeRail $visible={fileTreeCollapsed}>
          <Tooltip title={t('coding.explorer.expand')} placement="right">
            <CollapsedFileTreeButton
              type="button"
              aria-label={t('coding.explorer.expand')}
              onClick={() => setFileTreeCollapsed(false)}>
              <SidebarSimple size={17} />
              <CaretRight size={13} />
            </CollapsedFileTreeButton>
          </Tooltip>
        </CollapsedFileTreeRail>
      </FileTreePanel>

      {!fileTreeCollapsed && <ResizeHandle onMouseDown={handleFileTreeResizeStart} />}

      {/* Editor Panel */}
      <EditorPanel ref={editorPanelRef} data-tour="coding-editor">
        {openFiles.length > 0 || isRemoteWorkspace || codeMapTabOpen ? (
          <>
            <ProjectEditorTabs
              openFiles={openFiles}
              activeKey={editorTabsActiveKey}
              onChange={handleEditorTabChange}
              onCloseFile={handleCloseFile}
              onCloseFiles={handleCloseFiles}
              onPinFile={pinOpenFile}
              onReorderFiles={(sourceId, targetId) => {
                setOpenFiles((files) => reorderCodingEditorTabs(files, sourceId, targetId))
              }}
              onLocateInTree={handleLocateFileInTree}
              renderFileIcon={getFileIcon}
              extraItems={codeMapExtraTabItems}
              placeholderItems={
                isRemoteWorkspace && !useRemoteBuiltinEditor
                  ? [
                      {
                        key: '__remote__',
                        label: (
                          <RemotePlaceholderLabel>
                            <FileCode size={14} />
                            <span>{t('coding.remoteIde.label')}</span>
                          </RemotePlaceholderLabel>
                        )
                      }
                    ]
                  : []
              }
              extraActions={
                <Space size={4}>
                  {isCodeMapActive ? (
                    <Dropdown menu={{ items: codeGraphMenuItems }} trigger={['click']} placement="bottomRight">
                      <Tooltip title={t('coding.codeMap.moreActions')}>
                        <GraphStatusButton
                          type="text"
                          size="small"
                          $tone={getCodeGraphStatusTone(codeGraphStatus)}
                          aria-haspopup="menu"
                          aria-label={t('coding.codeMap.moreActions')}
                          icon={<Graph size={14} />}
                          loading={codeGraphLoading || codeGraphAnalyzing}>
                          <GraphStatusText>{t('coding.codeMap.actionsMenu', '代码地图操作')}</GraphStatusText>
                          <GraphStatusBadge>{getCodeGraphStatusText(t, codeGraphStatus)}</GraphStatusBadge>
                          <GraphStatusChevron>
                            <CaretDown size={12} />
                          </GraphStatusChevron>
                        </GraphStatusButton>
                      </Tooltip>
                    </Dropdown>
                  ) : (
                    <Tooltip
                      title={t(
                        'coding.codeMap.viewCurrentFileTooltip',
                        '在代码地图中定位当前文件，并自动聚焦它所在的节点'
                      )}>
                      <GraphStatusButton
                        type="text"
                        size="small"
                        $tone={getCodeGraphStatusTone(codeGraphStatus)}
                        aria-label={t(
                          'coding.codeMap.viewCurrentFileTooltip',
                          '在代码地图中定位当前文件，并自动聚焦它所在的节点'
                        )}
                        icon={<Graph size={14} />}
                        loading={codeGraphLoading || codeGraphAnalyzing}
                        onClick={(event) => {
                          event.stopPropagation()
                          handleOpenCodeMapForActiveFile()
                        }}>
                        <GraphStatusText>{t('coding.codeMap.viewCurrentFile', '代码地图定位')}</GraphStatusText>
                        <GraphStatusBadge>{getCodeGraphStatusText(t, codeGraphStatus)}</GraphStatusBadge>
                      </GraphStatusButton>
                    </Tooltip>
                  )}
                  <Tooltip title={t('coding.quickOpen', '快速打开')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<MagnifyingGlass size={14} />}
                      onClick={openQuickOpen}
                      disabled={!workspaceRoot}
                    />
                  </Tooltip>
                  {(!isRemoteWorkspace || useRemoteBuiltinEditor) && (
                    <Tooltip title={t('common.save', '保存')}>
                      <Button
                        type="text"
                        size="small"
                        icon={<FloppyDisk size={14} />}
                        onClick={() => activeFile && handleSave(editorRef.current?.getValue?.() ?? activeFile.content)}
                        disabled={activeFile?.kind === 'image' || !activeFile?.modified}
                      />
                    </Tooltip>
                  )}
                  {isRemoteWorkspace && useRemoteBuiltinEditor && (
                    <Tooltip title={t('coding.retryRemoteIde', '重试远端 IDE')}>
                      <Button
                        type="text"
                        size="small"
                        icon={<ArrowsClockwise size={14} />}
                        onClick={handleRetryRemoteIde}
                      />
                    </Tooltip>
                  )}
                  <Dropdown.Button
                    size="small"
                    type="primary"
                    menu={{ items: runProfileMenuItems }}
                    icon={<CaretDown size={12} />}
                    loading={environmentLoading || runConfigLoading || runnerExecuting}
                    disabled={chatLoading || runnerActionLoading}
                    onClick={() => void handleRunnerExecute()}>
                    <Tooltip
                      title={
                        runProfileIconOnly ? activeRunProfileLabel || t('coding.environment.runProfiles', '启动项') : ''
                      }>
                      <RunProfileButtonContent ref={runProfileContentRef}>
                        <Play size={13} weight="fill" />
                        {!runProfileIconOnly && (
                          <span ref={runProfileLabelRef}>
                            {activeRunProfileLabel || t('coding.environment.runProfiles', '启动项')}
                          </span>
                        )}
                      </RunProfileButtonContent>
                    </Tooltip>
                  </Dropdown.Button>
                  <Tooltip title={t('coding.toggleChat', 'AI助手')}>
                    <Button
                      type={showChat ? 'primary' : 'default'}
                      size="small"
                      icon={<ChatCircle size={14} />}
                      onClick={() => setShowChat(!showChat)}
                    />
                  </Tooltip>
                  <Tooltip title={t('coding.terminal')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<Terminal size={14} />}
                      onClick={() => {
                        if (showTerminal) {
                          setShowTerminal(false)
                          return
                        }
                        setTerminalAutoCreateDefault(true)
                        setRunnerTerminalVersion((value) => value + 1)
                        setShowTerminal(true)
                      }}
                    />
                  </Tooltip>
                </Space>
              }
            />
            <EditorContent>
              {codeMapTabOpen && (
                <CodeMapEditorSurface $active={isCodeMapActive} aria-hidden={!isCodeMapActive}>
                  <EasyIdeaCodeMapDashboard
                    graphView={codeGraphView}
                    status={codeGraphStatus}
                    impact={codeGraphImpactResult}
                    loading={codeGraphLoading}
                    analyzing={codeGraphAnalyzing}
                    impactLoading={codeGraphImpactLoading}
                    assistantBusy={moduleChatAssistantBusy}
                    workspaceRoot={workspaceRoot}
                    workspaceKind={workspaceKind}
                    onAnalyze={handleOpenAnalyzeCodeGraphDialog}
                    onRefresh={() => void loadCodeGraph()}
                    onDelete={handleDeleteCodeGraph}
                    onLoadImpact={handleLoadGitImpact}
                    onClearImpact={clearCodeGraphImpact}
                    onExplainImpact={handleExplainCodeGraphImpact}
                    onAskRoute={handleAskCodeGraphRoute}
                    onSemanticEnhance={handleSemanticEnhanceCodeGraph}
                    onDeepRead={(scope, node) =>
                      handleDeepReadCodeGraphTask(
                        scope,
                        scope === 'node' && node ? findEasyIdeaCodeMapNode(node) : null
                      )
                    }
                    bridge={codeMapBridge}
                  />
                </CodeMapEditorSurface>
              )}
              <EditorWorkspaceSurface $active={!isCodeMapActive} aria-hidden={isCodeMapActive}>
                {isRemoteWorkspace && activeWorkspace && id && !useRemoteBuiltinEditor ? (
                  <RemoteIdePane
                    projectId={id}
                    projectDataPath={projectDataPath}
                    workspace={activeWorkspace}
                    refreshToken={remoteIdeRefreshToken}
                    onStartError={handleRemoteIdeStartError}
                  />
                ) : activeFile?.kind === 'image' ? (
                  <ImageFilePreview name={activeFile.name} src={activeFile.url || toFileRenderUri(activeFile.path)} />
                ) : activeFile ? (
                  <Dropdown
                    trigger={['contextMenu']}
                    onOpenChange={(open) => {
                      if (!open) return
                      // 打开菜单瞬间捕获光标下的单词与行号
                      const view = getActiveCodeMirrorView()
                      if (!view) {
                        setEditorCtxSymbol(null)
                        return
                      }
                      try {
                        const pos = view.state.selection.main.head
                        const range = view.state.wordAt(pos)
                        if (range) {
                          setEditorCtxSymbol({
                            word: view.state.sliceDoc(range.from, range.to),
                            line: view.state.doc.lineAt(pos).number
                          })
                        } else {
                          setEditorCtxSymbol(null)
                        }
                      } catch {
                        setEditorCtxSymbol(null)
                      }
                    }}
                    menu={{
                      items: [
                        {
                          key: 'viewInCodeMap',
                          label: editorCtxSymbol?.word
                            ? t('coding.contextMenu.viewSymbolInCodeMap', {
                                defaultValue: '在代码地图中定位「{{name}}」',
                                name: editorCtxSymbol.word
                              })
                            : t('coding.contextMenu.viewFileInCodeMap', '在代码地图中定位当前文件'),
                          onClick: () => {
                            if (!activeFile) return
                            const symbolNode = editorCtxSymbol?.word
                              ? findSymbolNodeInCodeGraph(activeFile.path, editorCtxSymbol.word, editorCtxSymbol.line)
                              : null
                            const target = symbolNode || findFileNodeInCodeGraph(activeFile.path)
                            if (target) {
                              handleOpenCodeMap({ focusNodeId: target.id })
                            } else {
                              handleOpenCodeMapForActiveFile()
                            }
                          }
                        },
                        { type: 'divider' },
                        {
                          key: 'cut',
                          label: t('coding.contextMenu.cut', '剪切'),
                          onClick: async () => {
                            const view = getActiveCodeMirrorView()
                            if (!view) return
                            const sel = view.state.selection.main
                            if (sel.from === sel.to) return
                            await navigator.clipboard.writeText(view.state.sliceDoc(sel.from, sel.to))
                            view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '' } })
                            view.focus()
                          }
                        },
                        {
                          key: 'copy',
                          label: t('coding.contextMenu.copy', '复制'),
                          onClick: async () => {
                            const view = getActiveCodeMirrorView()
                            if (!view) return
                            const sel = view.state.selection.main
                            if (sel.from === sel.to) return
                            await navigator.clipboard.writeText(view.state.sliceDoc(sel.from, sel.to))
                            view.focus()
                          }
                        },
                        {
                          key: 'paste',
                          label: t('coding.contextMenu.paste', '粘贴'),
                          onClick: async () => {
                            const view = getActiveCodeMirrorView()
                            if (!view) return
                            const text = await navigator.clipboard.readText().catch(() => '')
                            if (!text) return
                            const sel = view.state.selection.main
                            view.dispatch({
                              changes: { from: sel.from, to: sel.to, insert: text },
                              selection: { anchor: sel.from + text.length }
                            })
                            view.focus()
                          }
                        },
                        { type: 'divider' },
                        {
                          key: 'addToChat',
                          label: t('coding.contextMenu.addToChat'),
                          onClick: () => {
                            const path = activeFile?.path || ''
                            const selection = editorRef.current?.getSelection?.()
                            setShowChat(true)
                            setTimeout(() => {
                              if (selection?.selectedText && selection.from !== selection.to) {
                                chatPanelRef.current?.appendReference({
                                  kind: 'code',
                                  path,
                                  lineStart: selection.fromLine,
                                  lineEnd: selection.toLine,
                                  content: selection.selectedText
                                })
                              } else {
                                chatPanelRef.current?.appendReference({ kind: 'file', path })
                              }
                            }, 100)
                          }
                        },
                        { type: 'divider' },
                        {
                          key: 'addToDataHub',
                          label: t('coding.contextMenu.addToChart'),
                          onClick: async () => {
                            if (!id || !activeFile) return
                            const cmEl = document.querySelector('.cm-editor')
                            const view = cmEl && (cmEl as any).cmView?.view
                            let lineNum: number | undefined
                            let selectedText = ''
                            let firstLine = ''
                            if (view) {
                              const sel = view.state.selection.main
                              if (sel && sel.from !== sel.to) {
                                lineNum = view.state.doc.lineAt(sel.from).number
                                selectedText = view.state.sliceDoc(sel.from, sel.to)
                              }
                            }
                            firstLine = await getFirstLineContent(activeFile.path)
                            addToDataHub({
                              projectId: id,
                              module: 'coding',
                              filePath: activeFile.path,
                              lineNumber: lineNum,
                              firstLineContent: firstLine,
                              selectedText,
                              dispatch,
                              navigate
                            })
                          }
                        },
                        {
                          key: 'updateDataHub',
                          label: t('coding.contextMenu.updateChart'),
                          onClick: async () => {
                            if (!id || !activeFile) return
                            const cmEl = document.querySelector('.cm-editor')
                            const view = cmEl && (cmEl as any).cmView?.view
                            let lineNum: number | undefined
                            let selectedText = ''
                            let firstLine = ''
                            if (view) {
                              const sel = view.state.selection.main
                              if (sel && sel.from !== sel.to) {
                                lineNum = view.state.doc.lineAt(sel.from).number
                                selectedText = view.state.sliceDoc(sel.from, sel.to)
                              }
                            }
                            firstLine = await getFirstLineContent(activeFile.path)
                            updateDataHub({
                              projectId: id,
                              module: 'coding',
                              filePath: activeFile.path,
                              lineNumber: lineNum,
                              firstLineContent: firstLine,
                              selectedText,
                              dispatch,
                              navigate
                            })
                          }
                        },
                        { type: 'divider' },
                        {
                          key: 'revealInTree',
                          label: t('coding.contextMenu.revealInTree', '在文件树中显示'),
                          onClick: () => {
                            if (!activeFile) return
                            applySingleTreeSelection(activeFile.path)
                            revealPathInTree(activeFile.path)
                          }
                        },
                        {
                          key: 'showInFolder',
                          label: t('coding.contextMenu.showInFolder', '在资源管理器中显示'),
                          disabled: isRemoteWorkspace,
                          onClick: () => {
                            if (!activeFile || isRemoteWorkspace) return
                            void window.api.file.showInFolder(activeFile.path)
                          }
                        },
                        {
                          key: 'findInFile',
                          label: t('coding.contextMenu.find', '查找'),
                          onClick: () => {
                            editorRef.current?.openSearch?.()
                          }
                        }
                      ]
                    }}>
                    <div style={{ height: '100%' }}>
                      <CodeEditor
                        ref={editorRef}
                        value={activeFile.content}
                        language={getLanguage(activeFile.name)}
                        onSave={handleSave}
                        onChange={handleContentChange}
                        extensions={activeFileReviewDecorations}
                        options={{
                          autocompletion: codeEditor.autocompletion,
                          foldGutter: codeEditor.foldGutter,
                          highlightActiveLine: codeEditor.highlightActiveLine,
                          keymap: true,
                          lineNumbers: codeEditor.lineNumbers ?? true,
                          searchKeymap: false
                        }}
                        expanded={false}
                        height="100%"
                        minimap={codeEditor.minimap ?? true}
                        style={{ height: '100%' }}
                        wrapped={codeEditor.wordWrap ?? true}
                      />
                    </div>
                  </Dropdown>
                ) : (
                  renderEditorStarter()
                )}
              </EditorWorkspaceSurface>
            </EditorContent>
          </>
        ) : (
          renderEditorStarter()
        )}
        {workspaceRoot && (
          <TerminalWrapper $height={terminalHeight} $visible={showTerminal} data-tour="coding-terminal">
            {showTerminal && (
              <HResizeHandle
                aria-label="Resize terminal height"
                aria-orientation="horizontal"
                onMouseDown={handleTerminalResizeStart}
                role="separator"
              />
            )}
            <TerminalInner $visible={showTerminal}>
              <TerminalPanel
                key={workspaceSelectionKey}
                cwd={workspaceRoot}
                visible={showTerminal}
                preferredTerminalId={preferredRunnerTerminalId}
                preferredTerminalVersion={runnerTerminalVersion}
                autoCreateDefault={terminalAutoCreateDefault}
                terminalAdapter={terminalAdapter}
                onClose={() => setShowTerminal(false)}
              />
            </TerminalInner>
          </TerminalWrapper>
        )}
      </EditorPanel>

      {/* AI Chat Panel */}
      {showChat && id && (
        <>
          {!chatCollapsed && <ResizeHandle onMouseDown={handleChatResizeStart} />}
          <ChatPanelWrapper
            $collapsed={chatCollapsed}
            style={{ width: chatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : chatWidth }}>
            <ModuleChatPanel
              onActiveSessionIdChange={(sessionId) => {
                activeChatSessionIdRef.current = sessionId
              }}
              onBusyChange={setChatLoading}
              onOpenCodePartsUpdated={(payload) => {
                void refreshCodeGraphAfterSemanticsToolResult(payload.openCodeParts)
                recordAssistantBashRuns(payload.openCodeParts)
              }}
              onAssistantTurnSettled={(payload) => {
                void refreshOpenFilesAfterAssistantTurn(payload)
              }}
              onOpenCodeReviewFile={handleOpenCodeReviewFile}
              ref={chatPanelRef}
              projectId={id}
              moduleType="coding"
              data-tour="coding-ai-chat"
              collapsed={chatCollapsed}
              onCollapsedChange={setChatCollapsed}
              onClose={() => {
                setChatLoading(false)
                setShowChat(false)
              }}
              selectedContext={
                activeFile
                  ? [
                      {
                        id: activeFile.id,
                        label: activeFile.name,
                        type: 'file' as const,
                        fileName: activeFile.name,
                        filePath: activeFile.path,
                        metadata: {
                          contextOnly: true,
                          remoteWorkspace: isRemoteWorkspace
                        }
                      }
                    ]
                  : undefined
              }
              selectedContextTitle={t('coding.currentFile')}
              workspaceContext={
                workspaceRoot
                  ? {
                      kind: activeWorkspace?.kind,
                      name: activeWorkspace?.name,
                      rootPath: workspaceRoot,
                      codeGraphContext: codeGraphPromptContext
                    }
                  : undefined
              }
              chatMode={chatMode}
              onChatModeChange={setChatMode}
              crossGenerateSlot={
                !activeFile ? (
                  <CrossGenerateButton
                    targetModule="coding"
                    projectId={projectId}
                    onGenerate={handleCrossGenerate}
                    disabled={chatLoading}
                    tourId="coding-cross-generate-btn"
                  />
                ) : null
              }
            />
          </ChatPanelWrapper>
        </>
      )}

      <Modal
        title={t('coding.quickOpen', '快速打开')}
        open={quickOpenOpen}
        footer={null}
        onCancel={() => setQuickOpenOpen(false)}
        width={620}
        destroyOnHidden>
        <QuickOpenPanel>
          <Input
            autoFocus
            prefix={<MagnifyingGlass size={14} />}
            placeholder={t('coding.quickOpenPlaceholder', '输入文件名或路径')}
            value={quickOpenQuery}
            onChange={(event) => setQuickOpenQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setQuickOpenActiveIndex((index) =>
                  quickOpenCandidates.length > 0 ? Math.min(quickOpenCandidates.length - 1, index + 1) : 0
                )
                return
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setQuickOpenActiveIndex((index) => Math.max(0, index - 1))
                return
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                openQuickOpenCandidate(quickOpenCandidates[quickOpenActiveIndex])
              }
            }}
          />
          <QuickOpenList>
            {quickOpenCandidates.length > 0 ? (
              quickOpenCandidates.map((candidate, index) => (
                <QuickOpenItem
                  key={candidate.path}
                  $active={index === quickOpenActiveIndex}
                  onMouseEnter={() => setQuickOpenActiveIndex(index)}
                  onClick={() => openQuickOpenCandidate(candidate)}>
                  {getFileIcon(candidate.name, false)}
                  <QuickOpenItemMain>
                    <QuickOpenItemName>{candidate.name}</QuickOpenItemName>
                    <QuickOpenItemPath>{candidate.relativePath}</QuickOpenItemPath>
                  </QuickOpenItemMain>
                  <QuickOpenSourceBadge>
                    {candidate.source === 'open'
                      ? t('coding.quickOpenSourceOpen', '已打开')
                      : candidate.source === 'cached'
                        ? t('coding.quickOpenSourceCached', '缓存')
                        : t('coding.quickOpenSourceWorkspace', '工作区')}
                  </QuickOpenSourceBadge>
                </QuickOpenItem>
              ))
            ) : (
              <QuickOpenEmpty>{t('coding.quickOpenEmpty', '没有匹配的文件')}</QuickOpenEmpty>
            )}
          </QuickOpenList>
        </QuickOpenPanel>
      </Modal>

      {/* New File Modal */}
      <Modal
        title={newFileIsFolder ? t('coding.newFolder', '新建文件夹') : t('coding.newFile', '新建文件')}
        open={newFileOpen}
        onOk={handleCreateFile}
        confirmLoading={newFileSubmitting}
        okButtonProps={{ disabled: !newFileName.trim() || newFileSubmitting }}
        cancelButtonProps={{ disabled: newFileSubmitting }}
        onCancel={() => {
          if (newFileSubmitting) return
          setNewFileOpen(false)
          setNewFileName('')
        }}>
        <Input
          placeholder={newFileIsFolder ? 'folder_name' : 'filename.py'}
          value={newFileName}
          onChange={(e) => setNewFileName(e.target.value)}
          onPressEnter={() => {
            if (!newFileSubmitting) {
              void handleCreateFile()
            }
          }}
          disabled={newFileSubmitting}
        />
      </Modal>

      <RemoteWorkspaceWizard
        key={remoteWizardProfile?.id || 'create-remote-workspace'}
        open={remoteWizardOpen}
        projectId={id || ''}
        projectDataPath={projectDataPath}
        initialProfile={remoteWizardProfile}
        onClose={handleRemoteWorkspaceWizardClosed}
        onCompleted={handleRemoteWorkspaceWizardFinished}
        onDeleted={handleRemoteWorkspaceDeleted}
      />
    </Container>
  )
}

// Simple file tree component
// Styled components
const Container = styled.div`
  display: flex;
  flex-direction: row;
  flex: 1;
  height: 100%;
  overflow: hidden;
`

const ResizeHandle = styled.div`
  position: relative;
  width: 8px;
  cursor: col-resize;
  background: transparent;
  flex-shrink: 0;

  &::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 1px;
    background: var(--color-border);
    transform: translateX(-50%);
    transition: background 0.15s ease;
  }

  &:hover {
    &::after {
      background: var(--color-primary);
    }
  }
`

const FileTreePanel = styled.div<{ $collapsed?: boolean }>`
  display: flex;
  flex-direction: column;
  width: ${({ $collapsed }) => ($collapsed ? '36px !important' : '220px')};
  min-width: ${({ $collapsed }) => ($collapsed ? '36px' : '150px')};
  max-width: ${({ $collapsed }) => ($collapsed ? '36px' : '400px')};
  overflow: hidden;
  background: var(--color-background);
  border-right: 0.5px solid var(--color-border);
  flex-shrink: 0;
  transition: width 0.16s ease, min-width 0.16s ease, max-width 0.16s ease;

  > :first-child {
    display: ${({ $collapsed }) => ($collapsed ? 'none' : 'flex')};
  }

  &:focus {
    outline: none;
  }
`

const CollapsedFileTreeRail = styled.div<{ $visible?: boolean }>`
  display: ${({ $visible }) => ($visible ? 'flex' : 'none')};
  width: 36px;
  height: 100%;
  align-items: center;
  justify-content: flex-start;
  padding-top: 8px;
  background: var(--color-background-soft);
`

const CollapsedFileTreeButton = styled.button`
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 28px;
  height: 48px;
  margin: 0 auto;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-background);
  color: var(--color-text-2);
  cursor: pointer;

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 48%, var(--color-border) 52%);
    color: var(--color-primary);
    background: var(--color-background-soft);
  }
`

const WorkspaceSwitcher = styled(Button)`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  height: auto;
  color: var(--color-text);
  font-weight: 600;

  &:hover,
  &:focus {
    color: var(--color-primary);
  }
`

const WorkspaceMenuItem = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
`

const WorkspaceMenuItemLabel = styled.span`
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const WorkspaceMenuAction = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  flex-shrink: 0;

  &:hover {
    background: var(--color-background-soft);
    color: var(--color-primary);
  }
`

const HeaderButton = styled.button<{ $active?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 4px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-3)')};
  cursor: pointer;
  &:hover {
    background: var(--color-background-soft);
    color: var(--color-text);
  }
`

const CodeMapExplorerEntry = styled.div<{
  $active?: boolean
  $tone?: 'default' | 'processing' | 'success' | 'warning' | 'error'
}>`
  display: flex;
  align-items: stretch;
  gap: 6px;
  margin: 8px 8px 6px;
  padding: 6px;
  border: 1px solid
    ${({ $active, $tone }) =>
      $active || $tone === 'success'
        ? 'color-mix(in srgb, var(--color-primary) 42%, var(--color-border) 58%)'
        : 'var(--color-border)'};
  border-radius: 10px;
  background: ${({ $active }) =>
    $active
      ? 'color-mix(in srgb, var(--color-primary) 12%, var(--color-background-soft) 88%)'
      : 'var(--color-background-soft)'};
  box-shadow: ${({ $active }) =>
    $active ? 'inset 0 0 0 1px color-mix(in srgb, var(--color-primary) 18%, transparent)' : 'none'};
`

const CodeMapExplorerMainButton = styled.button`
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 8px;
  border: none;
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  padding: 2px 0;
  text-align: left;

  &:hover strong {
    color: var(--color-primary);
  }
`

const CodeMapExplorerIcon = styled.span<{ $active?: boolean }>`
  display: inline-flex;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  background: ${({ $active }) =>
    $active ? 'color-mix(in srgb, var(--color-primary) 18%, var(--color-background) 82%)' : 'var(--color-background)'};
  color: var(--color-primary);
`

const CodeMapExplorerCopy = styled.span`
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;

  strong {
    overflow: hidden;
    color: var(--color-text);
    font-size: 13px;
    font-weight: 700;
    line-height: 18px;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: color 0.15s ease;
  }

  span {
    overflow: hidden;
    color: var(--color-text-3);
    font-size: 11px;
    line-height: 16px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const CodeMapExplorerMenuButton = styled.button`
  display: inline-flex;
  width: 28px;
  height: 30px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  align-self: center;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--color-background);
  color: var(--color-text-3);
  cursor: pointer;

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 36%, var(--color-border) 64%);
    color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary) 8%, var(--color-background) 92%);
  }
`

const ExplorerToolbar = styled.div`
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 6px 4px;
`

const ExplorerToolbarSpacer = styled.div`
  flex: 1;
`

const ExplorerToolbarBtn = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;

  &:hover {
    background: var(--color-background-mute);
    color: var(--color-text-1);
  }
`

const LeftPanelModeBar = styled.div`
  padding: 6px 8px 4px;
  border-bottom: 1px solid var(--color-border);

  .ant-segmented {
    width: 100%;
  }

  .ant-segmented-item-label {
    min-width: 0;
  }
`

const LeftPanelSegmentLabel = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;

  span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const GraphStatusButton = styled(Button)<{
  $tone?: 'default' | 'processing' | 'success' | 'warning' | 'error'
}>`
  display: inline-flex;
  align-items: center;
  max-width: 220px;
  color: ${({ $tone }) =>
    $tone === 'success'
      ? 'var(--color-success, #16a34a)'
      : $tone === 'warning'
        ? 'var(--color-warning, #d97706)'
        : $tone === 'error'
          ? 'var(--color-error, #dc2626)'
          : $tone === 'processing'
            ? 'var(--color-primary)'
            : 'var(--color-text-2)'};

  .ant-btn-icon {
    display: inline-flex;
  }
`

const GraphStatusText = styled.span`
  display: inline-block;
  max-width: 132px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const GraphStatusBadge = styled.span`
  display: inline-flex;
  max-width: 56px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 999px;
  background: var(--color-background-soft);
  padding: 0 5px;
  color: var(--color-text-3);
  font-size: 10px;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const GraphStatusChevron = styled.span`
  display: inline-flex;
  align-items: center;
  color: var(--color-text-3);
`

const TreeContainer = styled.div`
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 4px 0;
`

const SearchPanelContainer = styled.div`
  flex: 1;
  min-height: 0;
  overflow: hidden;
`

const SpinningIcon = styled.span<{ $spinning?: boolean }>`
  @keyframes coding-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  display: inline-flex;
  align-items: center;
  justify-content: center;
  animation: ${({ $spinning }) => ($spinning ? 'coding-spin 0.9s linear infinite' : 'none')};
`

const EmptyTree = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 20px;
`

const TreeEmptyCard = styled.div`
  width: 100%;
  padding: 18px 16px;
  border: 1px dashed var(--color-border);
  border-radius: 12px;
  background: var(--color-background-soft, rgba(0, 0, 0, 0.02));
  text-align: center;
`

const TreeLoadingCard = styled(TreeEmptyCard)`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 132px;
`

const TreeLoadingIcon = styled.div`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin-bottom: 10px;
  border-radius: 999px;
  background: var(--color-primary-bg, rgba(27, 136, 60, 0.08));
  color: var(--color-primary);
`

const TreeEmptyTitle = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text);
`

const TreeEmptyHint = styled.div`
  margin-top: 6px;
  font-size: 12px;
  color: var(--color-text-3);
`

const EditorPanel = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  .ant-tabs {
    flex-shrink: 0;
  }
`

const RemotePlaceholderLabel = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
`

const CodeMapTabLabel = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 180px;

  > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const CodeMapTabCloseButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;
  flex-shrink: 0;

  &:hover {
    background: var(--color-background-soft);
    color: var(--color-text-1);
  }
`

const EditorContent = styled.div`
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  .code-editor {
    height: 100%;
  }
`

const EditorWorkspaceSurface = styled.div<{ $active?: boolean }>`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};
  opacity: ${({ $active }) => ($active ? 1 : 0)};
  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};
  z-index: ${({ $active }) => ($active ? 2 : 0)};
  transition: opacity 0.12s ease;
`

const CodeMapEditorSurface = styled.div<{ $active?: boolean }>`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #0a0a0a;
  visibility: ${({ $active }) => ($active ? 'visible' : 'hidden')};
  opacity: ${({ $active }) => ($active ? 1 : 0)};
  pointer-events: ${({ $active }) => ($active ? 'auto' : 'none')};
  z-index: ${({ $active }) => ($active ? 2 : 0)};
  transition: opacity 0.12s ease;
`

const EmptyEditor = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 24px;

  body[theme-mode='dark'] & {
    .ant-empty {
      margin: 0;
      padding: 30px 34px;
      border: 1px solid color-mix(in srgb, var(--color-primary) 14%, var(--color-border) 86%);
      border-radius: 20px;
      background: linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background) 88%, var(--color-primary) 12%) 0%,
        color-mix(in srgb, var(--color-background-soft) 94%, black 6%) 100%
      );
      box-shadow: 0 18px 36px rgba(0, 0, 0, 0.18);
    }

    .ant-empty-image {
      margin-bottom: 18px;
      opacity: 1;
      filter: brightness(1.18) contrast(1.18) drop-shadow(0 10px 24px rgba(0, 0, 0, 0.28));
    }

    .ant-empty-image svg {
      width: 72px;
      height: 72px;
    }

    .ant-empty-description {
      max-width: 280px;
      margin: 0 auto;
      color: rgba(235, 235, 245, 0.88);
      font-size: 14px;
      font-weight: 500;
      line-height: 1.65;
      text-shadow: 0 1px 0 rgba(0, 0, 0, 0.24);
    }

    .ant-empty-footer {
      margin-top: 18px;
    }

    .ant-empty-footer .ant-btn {
      height: 36px;
      padding: 0 16px;
      border-color: rgba(255, 255, 255, 0.16);
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.08);
      color: rgba(255, 255, 245, 0.92);
      box-shadow: 0 8px 18px rgba(0, 0, 0, 0.2);
    }

    .ant-empty-footer .ant-btn:hover,
    .ant-empty-footer .ant-btn:focus {
      border-color: color-mix(in srgb, var(--color-primary) 34%, rgba(255, 255, 255, 0.18) 66%);
      background: color-mix(in srgb, var(--color-primary) 18%, rgba(255, 255, 255, 0.08) 82%);
      color: #ffffff;
    }
  }
`

const CodingStarterCard = styled.div`
  width: min(620px, 100%);
  padding: 30px 32px;
  border-radius: 22px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 12%, var(--color-border) 88%);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--color-primary-bg) 32%, var(--color-background) 68%) 0%,
    var(--color-background) 100%
  );
  box-shadow: 0 16px 36px rgba(15, 23, 42, 0.06);

  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-primary) 20%, var(--color-border) 80%);
    background: linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-background-soft) 86%, var(--color-primary) 14%) 0%,
      var(--color-background) 100%
    );
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.24);
  }
`

const CodingStarterBadge = styled.div`
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-bg) 72%, white 28%);
  border: 1px solid color-mix(in srgb, var(--color-primary) 18%, transparent 82%);
`

const CodingStarterTitle = styled.h3`
  margin: 14px 0 10px;
  font-size: 24px;
  line-height: 1.25;
  color: var(--color-text);
`

const CodingStarterDescription = styled.p`
  margin: 0;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text-2);
`

const CodingStarterMetaRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-top: 16px;
`

const CodingStarterChip = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  padding: 8px 12px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text);
  background: color-mix(in srgb, var(--color-background-soft) 78%, white 22%);
  border: 1px solid var(--color-border);

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const CodingStarterCodeMapEntry = styled.div`
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 12px;
  align-items: center;
  margin-top: 20px;
  padding: 14px 0 14px 14px;
  border-left: 3px solid var(--color-primary);
  background: linear-gradient(90deg, color-mix(in srgb, var(--color-primary-bg) 72%, transparent 28%), transparent);

  @media (max-width: 720px) {
    grid-template-columns: auto minmax(0, 1fr);

    .ant-btn {
      grid-column: 1 / -1;
      justify-self: flex-start;
      margin-left: 38px;
    }
  }
`

const CodingStarterCodeMapIcon = styled.div`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  color: var(--color-primary);
  background: var(--color-primary-bg);
`

const CodingStarterCodeMapCopy = styled.div`
  min-width: 0;

  strong {
    display: block;
    font-size: 13px;
    line-height: 1.4;
    color: var(--color-text);
  }

  span {
    display: block;
    margin-top: 3px;
    font-size: 12px;
    line-height: 1.55;
    color: var(--color-text-2);
  }
`

const EnvironmentStatusCard = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-top: 16px;
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-background-soft);
`

const EnvironmentStatusMain = styled.div`
  min-width: 0;
`

const EnvironmentStatusTitle = styled.div`
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text);
`

const EnvironmentStatusMeta = styled.div`
  margin-top: 3px;
  font-size: 12px;
  color: var(--color-text-2);
`

const EnvironmentStatusWarning = styled.div`
  margin-top: 5px;
  font-size: 12px;
  color: var(--color-warning);
`

const EnvironmentStatusActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
`

const RunProfileButtonContent = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 180px;

  > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const QuickOpenPanel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`

const QuickOpenList = styled.div`
  max-height: 360px;
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: 8px;
`

const QuickOpenItem = styled.div<{ $active: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 7px 10px;
  background: ${({ $active }) => ($active ? 'var(--color-background-mute)' : 'transparent')};
  cursor: pointer;

  &:hover {
    background: var(--color-background-mute);
  }
`

const QuickOpenItemMain = styled.div`
  min-width: 0;
  flex: 1;
`

const QuickOpenItemName = styled.div`
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-1);
  text-overflow: ellipsis;
  white-space: nowrap;
`

const QuickOpenItemPath = styled.div`
  overflow: hidden;
  margin-top: 2px;
  font-size: 12px;
  color: var(--color-text-3);
  text-overflow: ellipsis;
  white-space: nowrap;
`

const QuickOpenSourceBadge = styled.span`
  flex: 0 0 auto;
  max-width: 72px;
  overflow: hidden;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--color-background-soft);
  color: var(--color-text-3);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const QuickOpenEmpty = styled.div`
  padding: 18px 12px;
  color: var(--color-text-3);
  text-align: center;
`

const CodingStarterActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 20px;
  align-items: center;
`

const CodingStarterTips = styled.ul`
  margin: 18px 0 0;
  padding-left: 18px;
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.8;

  li + li {
    margin-top: 6px;
  }
`

const HResizeHandle = styled.div`
  position: relative;
  height: ${TERMINAL_RESIZE_HANDLE_HEIGHT}px;
  cursor: row-resize;
  background: var(--color-border);
  flex-shrink: 0;
  touch-action: none;
  z-index: 1;

  &::before {
    content: '';
    position: absolute;
    top: -4px;
    right: 0;
    bottom: -4px;
    left: 0;
  }

  &:hover {
    background: var(--color-primary);
  }
`

const TerminalWrapper = styled.div<{ $height: number; $visible: boolean }>`
  display: flex;
  flex-direction: column;
  flex: ${({ $height, $visible }) => ($visible ? `0 1 ${$height + TERMINAL_RESIZE_HANDLE_HEIGHT}px` : '0 0 0')};
  height: ${({ $height, $visible }) => ($visible ? `${$height + TERMINAL_RESIZE_HANDLE_HEIGHT}px` : '0')};
  max-height: ${({ $visible }) => ($visible ? `calc(100% - ${EDITOR_MIN_HEIGHT_WITH_TERMINAL}px)` : '0')};
  min-height: 0;
  overflow: hidden;
`

const TerminalInner = styled.div<{ $visible: boolean }>`
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  pointer-events: ${({ $visible }) => ($visible ? 'auto' : 'none')};
`

const ChatPanelWrapper = styled.div<{ $collapsed?: boolean }>`
  display: flex;
  flex-direction: column;
  min-width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : '300px')};
  max-width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : '45%')};
  overflow: hidden;
  border-left: 0.5px solid var(--color-border);
  background: var(--color-background);
  flex-shrink: 0;
`

export default CodingPage
