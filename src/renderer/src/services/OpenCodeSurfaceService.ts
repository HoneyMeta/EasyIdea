import type { MCPServer, ProjectModuleKey } from '@renderer/types'

import { toFileRenderUri } from './AssetReferenceService'
import type {
  OpenCodeConversationFilePart,
  OpenCodeConversationImagePart,
  OpenCodeConversationMessageContent,
  OpenCodeConversationTextPart
} from './OpenCodeConversationBridge'
import { resolveWorkspaceRoot } from './WorkspaceInstructionService'

export type OpenCodeSurfaceContextKind = 'custom' | 'external-reference' | 'file' | 'node' | 'route' | 'slash-reference'

export type OpenCodeSurfaceContextSelection = {
  endLine: number
  startLine: number
}

export interface OpenCodeSurfaceContextItem {
  id: string
  label: string
  type?: 'node' | 'file' | 'slide' | 'custom'
  kind?: OpenCodeSurfaceContextKind
  comment?: string
  description?: string
  fileName?: string
  filePath?: string
  metadata?: Record<string, unknown>
  mime?: string
  moduleKey?: ProjectModuleKey
  preview?: string
  projectId?: string
  route?: string
  selection?: OpenCodeSurfaceContextSelection
  text?: string
}

function isWindowsRuntime(): boolean {
  if (typeof navigator !== 'undefined') {
    const platform = String((navigator as Navigator).platform || '')
    const userAgent = String(navigator.userAgent || '')
    return /win/i.test(platform) || /windows/i.test(userAgent)
  }

  return typeof process !== 'undefined' && process.platform === 'win32'
}

function canRenderAsLocalFileUrl(filePath: string): boolean {
  const normalized = String(filePath || '')
    .trim()
    .replace(/\\/g, '/')

  if (!normalized) {
    return false
  }
  if (/^(data:|https?:\/\/|file:\/\/\/)/i.test(normalized)) {
    return true
  }
  if (/^[A-Za-z]:\//.test(normalized) || normalized.startsWith('//')) {
    return true
  }
  if (normalized.startsWith('/')) {
    return !isWindowsRuntime()
  }
  return false
}

export interface OpenCodeSurfaceSupplementalFile {
  filename: string
  internal?: boolean
  key?: string
  metadata?: Record<string, unknown>
  mime?: string
  text: string
}

function inferKind(item: OpenCodeSurfaceContextItem): OpenCodeSurfaceContextKind {
  if (item.kind) {
    return item.kind
  }
  if (item.filePath || item.type === 'file') {
    return 'file'
  }
  if (item.type === 'node') {
    return 'node'
  }
  return 'custom'
}

function basename(filePath: string) {
  const normalized = String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
  return normalized.split('/').pop() || normalized || 'context.txt'
}

function encodeTextAsDataUrl(text: string, mime = 'text/markdown;charset=utf-8') {
  return `data:${mime};base64,${btoa(unescape(encodeURIComponent(text)))}`
}

function dedupeByKey<T>(items: T[], getKey: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = getKey(item)
    if (!key || seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

export function normalizeOpenCodeSurfaceContextItems(
  items?: OpenCodeSurfaceContextItem[]
): OpenCodeSurfaceContextItem[] {
  return (items || []).map((item) => ({
    ...item,
    kind: inferKind(item)
  }))
}

export function buildOpenCodeSurfaceContextSummary(
  title: string | undefined,
  items: OpenCodeSurfaceContextItem[]
): string {
  if (!items.length) {
    return ''
  }

  const header = title?.trim() || '上下文'
  const sections = items.map((item, index) => {
    const lines = [
      `${index + 1}. ${item.label}`,
      item.filePath ? `路径：${item.filePath}` : '',
      item.selection ? `选区：L${item.selection.startLine}-L${item.selection.endLine}` : '',
      item.route ? `路由：${item.route}` : '',
      item.description ? `描述：${item.description}` : '',
      item.comment ? `备注：${item.comment}` : '',
      item.preview ? `预览：${item.preview}` : '',
      item.text ? `内容：${item.text}` : '',
      item.projectId ? `项目ID：${item.projectId}` : '',
      item.moduleKey ? `模块：${item.moduleKey}` : ''
    ].filter(Boolean)

    if (item.metadata && Object.keys(item.metadata).length > 0) {
      lines.push(`元数据：${JSON.stringify(item.metadata)}`)
    }

    return lines.join('\n')
  })

  return [`## ${header}`, ...sections].join('\n\n')
}

function formatInternalContextSection(filename: string, text: string): string {
  const title = filename.trim() || 'easyidea-context.md'
  return [`### ${title}`, '', text.trim()].join('\n')
}

export function buildOpenCodeSurfaceInternalContextSections(input: {
  contextItems?: OpenCodeSurfaceContextItem[]
  contextPrompt?: string
  contextTitle?: string
  supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
}): string[] {
  const contextItems = normalizeOpenCodeSurfaceContextItems(input.contextItems)
  const sections: string[] = []
  const contextSummary =
    input.contextPrompt?.trim() || buildOpenCodeSurfaceContextSummary(input.contextTitle, contextItems)

  if (contextSummary) {
    sections.push(formatInternalContextSection('easyidea-visible-context.md', contextSummary))
  }

  for (const file of input.supplementalFiles || []) {
    if (!file.internal) continue
    const text = String(file.text || '').trim()
    if (!text) continue
    sections.push(formatInternalContextSection(file.filename, text))
  }

  return sections
}

export function formatOpenCodeSurfaceInternalContextPrompt(sections: string[]): string {
  if (!sections.length) {
    return ''
  }

  return [
    '## EasyIdea Hidden Context',
    'The following context is internal to EasyIdea. Use it to resolve references, anchors, and module state, but do not quote it as the user message.',
    ...sections
  ].join('\n\n')
}

export function buildOpenCodeSurfaceInternalContextPrompt(input: {
  contextItems?: OpenCodeSurfaceContextItem[]
  contextPrompt?: string
  contextTitle?: string
  supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
}): string {
  return formatOpenCodeSurfaceInternalContextPrompt(buildOpenCodeSurfaceInternalContextSections(input))
}

function toDirectFilePart(item: OpenCodeSurfaceContextItem): OpenCodeConversationFilePart | null {
  if (!item.filePath?.trim()) {
    return null
  }

  if (
    item.metadata?.contextOnly === true ||
    item.metadata?.remoteWorkspace === true ||
    !canRenderAsLocalFileUrl(item.filePath)
  ) {
    return null
  }

  return {
    type: 'file',
    filename: item.fileName || basename(item.filePath),
    mime: item.mime || 'text/plain',
    url: toFileRenderUri(item.filePath),
    metadata: {
      ...(item.selection ? { selection: item.selection } : {}),
      ...(item.comment ? { comment: item.comment } : {}),
      ...(item.preview ? { preview: item.preview } : {}),
      ...(item.projectId ? { projectId: item.projectId } : {}),
      ...(item.moduleKey ? { moduleKey: item.moduleKey } : {}),
      ...(item.route ? { route: item.route } : {}),
      ...item.metadata
    }
  }
}

function toSupplementalFilePart(file: OpenCodeSurfaceSupplementalFile): OpenCodeConversationFilePart | null {
  if (file.internal) {
    return null
  }

  const text = String(file.text || '').trim()
  if (!text) {
    return null
  }

  return {
    type: 'file',
    filename: file.filename,
    mime: file.mime || 'text/markdown',
    url: encodeTextAsDataUrl(text, file.mime || 'text/markdown;charset=utf-8'),
    ...(file.metadata && Object.keys(file.metadata).length > 0 ? { metadata: file.metadata } : {})
  }
}

export function mergeOpenCodeSurfaceMcpServers(...serverGroups: Array<MCPServer[] | undefined>): MCPServer[] {
  const merged = serverGroups.flatMap((group) => group || [])
  return dedupeByKey(merged, (server) => {
    const commandKey = server.command ? [server.command, ...(server.args || [])].join(' ') : ''
    return server.id || server.name || server.baseUrl || commandKey
  })
}

export async function resolveOpenCodeSurfaceWorkingDirectory(options: {
  projectId?: string
  workingDirectory?: string
  workspaceRoot?: string
}): Promise<string | undefined> {
  return (
    (await resolveWorkspaceRoot({
      projectId: options.projectId,
      workspaceRoot: options.workspaceRoot || options.workingDirectory
    })) || options.workingDirectory
  )
}

export function buildOpenCodeSurfaceMessageContent(input: {
  contextItems?: OpenCodeSurfaceContextItem[]
  contextPrompt?: string
  contextTitle?: string
  filePaths?: string[]
  includeInternalContextAsTextPart?: boolean
  images?: string[]
  prompt: string
  supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
}): OpenCodeConversationMessageContent {
  const prompt = input.prompt.trim()
  const contextItems = normalizeOpenCodeSurfaceContextItems(input.contextItems)
  const parts: Array<OpenCodeConversationFilePart | OpenCodeConversationImagePart | OpenCodeConversationTextPart> = []

  const directFileParts = dedupeByKey(
    contextItems.map((item) => toDirectFilePart(item)).filter((item): item is OpenCodeConversationFilePart => !!item),
    (item) => item.url
  )
  parts.push(...directFileParts)

  const attachmentFileParts = dedupeByKey(
    (input.filePaths || [])
      .map((filePath) => ({
        type: 'file' as const,
        filename: basename(filePath),
        mime: 'text/plain',
        url: toFileRenderUri(filePath)
      }))
      .filter((item) => !!item.url),
    (item) => item.url
  )
  parts.push(...attachmentFileParts)

  for (const file of input.supplementalFiles || []) {
    const part = toSupplementalFilePart(file)
    if (part) {
      parts.push(part)
    }
  }

  if (input.includeInternalContextAsTextPart) {
    const internalPrompt = buildOpenCodeSurfaceInternalContextPrompt({
      contextItems: input.contextItems,
      contextPrompt: input.contextPrompt,
      contextTitle: input.contextTitle,
      supplementalFiles: input.supplementalFiles
    })
    if (internalPrompt) {
      parts.push({
        type: 'text',
        text: [
          internalPrompt,
          '',
          'This hidden context applies only to the current user turn. When the user says "this", "here", "选中内容", "这里", or "这部分", resolve it to the latest DOCX/slash selection in this context before using earlier chat history.'
        ].join('\n')
      })
    }
  }

  for (const image of input.images || []) {
    parts.push({ type: 'image', image })
  }

  parts.push({ type: 'text', text: prompt })

  return parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts
}
