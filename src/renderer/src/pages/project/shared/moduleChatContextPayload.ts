import type { OpenCodeSurfaceSupplementalFile } from '@renderer/services/OpenCodeSurfaceService'
import { buildReaderContextPayloadText } from '@renderer/services/ReferenceReaderService'
import { buildSlashReferenceContext, type SlashReferenceIndexItem } from '@renderer/services/SlashReferenceService'
import type { ReferenceReaderContextRef } from '@renderer/types/easyidea'

export type ModuleChatContextItemLike = {
  id?: string
  label: string
  comment?: string
  description?: string
  filePath?: string
  preview?: string
  projectId?: string
  route?: string
  selection?: {
    startLine: number
    endLine: number
  }
  text?: string
}

export type ModuleChatContextPayload<TContextItem extends ModuleChatContextItemLike = ModuleChatContextItemLike> = {
  contextItems?: TContextItem[]
  contextPrompt?: string
  contextTitle?: string
  supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
}

function buildDefaultSelectedContextPrompt<TContextItem extends ModuleChatContextItemLike>(params: {
  selectedContext: TContextItem[]
  selectedContextTitle?: string
}): string {
  if (!params.selectedContext.length) {
    return ''
  }

  const lines = ['## 当前选中上下文', `${params.selectedContextTitle || '上下文'}：`]
  for (const [index, item] of params.selectedContext.entries()) {
    lines.push(`${index + 1}. ${item.label}`)
    if (item.id) {
      lines.push(`   - ID: ${item.id}`)
    }
    if (item.filePath) {
      lines.push(`   - Path: ${item.filePath}`)
    }
    if (item.selection) {
      lines.push(`   - Selection: L${item.selection.startLine}-L${item.selection.endLine}`)
    }
    if (item.route) {
      lines.push(`   - Route: ${item.route}`)
    }
    if (item.description) {
      lines.push(`   - Description: ${item.description}`)
    }
    if (item.comment) {
      lines.push(`   - Comment: ${item.comment}`)
    }
    if (item.preview) {
      lines.push(`   - Preview: ${item.preview}`)
    }
    if (item.text) {
      lines.push(`   - Content: ${item.text}`)
    }
    if (item.projectId) {
      lines.push(`   - Project ID: ${item.projectId}`)
    }
  }

  return lines.join('\n')
}

function isMetadataRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function buildSlashReferenceMetadata(
  selectedSlashReferences: SlashReferenceIndexItem[]
): Record<string, unknown> | null {
  const slashReferences: Array<{
    itemId: string
    key: string
    metadata: Record<string, unknown>
    moduleType: string
    subtitle?: string
    title: string
  }> = []

  for (const item of selectedSlashReferences) {
    const metadata = isMetadataRecord(item.metadata) ? item.metadata : null
    if (!metadata || Object.keys(metadata).length === 0) continue
    slashReferences.push({
      itemId: item.itemId,
      key: item.key,
      metadata,
      moduleType: item.moduleType,
      subtitle: item.subtitle,
      title: item.title
    })
  }

  if (!slashReferences.length) return null

  const docxLiveSelections = slashReferences.filter((item) => {
    const metadata = item.metadata
    return (
      metadata.kind === 'docx-live-selection' ||
      metadata.docxLive === true ||
      typeof metadata.runtimeSelectionId === 'string' ||
      typeof metadata.selectionAnchorId === 'string'
    )
  })

  return {
    slashReferenceCount: selectedSlashReferences.length,
    slashReferences,
    docxLiveSelections
  }
}

export async function buildModuleChatContextPayload<TContextItem extends ModuleChatContextItemLike>(params: {
  contextPromptBuilder?: () => string | Promise<string>
  effectiveSlashProjectId: string
  externalContextRefs?: ReferenceReaderContextRef[]
  includeExternalContextRefs?: boolean
  includeSlashReferences?: boolean
  moduleType: string
  selectedContext?: TContextItem[]
  selectedContextTitle?: string
  selectedSlashReferences?: SlashReferenceIndexItem[]
}): Promise<ModuleChatContextPayload<TContextItem>> {
  const selectedContext = params.selectedContext || []
  const selectedSlashReferences = params.selectedSlashReferences || []
  const externalContextRefs = params.externalContextRefs || []
  const builtContextText = params.contextPromptBuilder
    ? String(await params.contextPromptBuilder()).trim()
    : buildDefaultSelectedContextPrompt({
        selectedContext,
        selectedContextTitle: params.selectedContextTitle
      })
  const supplementalFiles: OpenCodeSurfaceSupplementalFile[] = []

  if (params.includeSlashReferences && selectedSlashReferences.length > 0) {
    const slashReferenceMetadata = buildSlashReferenceMetadata(selectedSlashReferences)
    const slashContext = await buildSlashReferenceContext(params.effectiveSlashProjectId, selectedSlashReferences)
    if (slashContext) {
      supplementalFiles.push({
        filename: 'slash-context.md',
        internal: true,
        key: 'slash-context',
        metadata: slashReferenceMetadata || undefined,
        text: slashContext
      })
    }
  }

  if (params.includeExternalContextRefs && externalContextRefs.length > 0) {
    const externalContextText = buildReaderContextPayloadText(externalContextRefs)
    if (externalContextText) {
      supplementalFiles.push({
        filename: 'reference-context.md',
        internal: true,
        key: 'reference-context',
        text: externalContextText
      })
    }
  }

  return {
    contextItems: selectedContext,
    contextPrompt: builtContextText,
    contextTitle: params.selectedContextTitle,
    supplementalFiles
  }
}
