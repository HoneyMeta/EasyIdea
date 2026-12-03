import type {
  OpenCodeMessagePart,
  OpenCodeToolMessagePart
} from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import type { OpenCodeReview, OpenCodeReviewDiff } from '@renderer/utils/opencodeMessageParts'
import { extractApplyPatchPaths } from '@renderer/utils/opencodeTools'
import { structuredPatch } from 'diff'

const INPUT_PATH_KEYS = [
  'filePath',
  'file_path',
  'fileName',
  'file_name',
  'path',
  'target_file',
  'file',
  'filename',
  'notebookPath',
  'notebook_path'
]
const OUTPUT_PATH_KEYS = ['filePath', 'file_path', 'path']

type ToolMetadataSource = {
  input?: Record<string, unknown> | string
  output?: unknown
  providerMetadata?: Record<string, unknown>
  toolName?: string
}

export type OpenCodeToolDiffEntry = {
  diff?: string
  id: string
  path: string
  title: string
}

function asRecord(value: unknown): Record<string, any> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : undefined
}

function parseRecordLikeJson(value: unknown): Record<string, any> | undefined {
  if (typeof value === 'object' && value && !Array.isArray(value)) {
    return value as Record<string, any>
  }
  if (typeof value !== 'string') {
    return undefined
  }
  try {
    const parsed = JSON.parse(value)
    return asRecord(parsed)
  } catch {
    return undefined
  }
}

function toText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (Array.isArray(value))
    return value
      .map((item) => toText(item))
      .filter(Boolean)
      .join(', ')
  if (!value || typeof value !== 'object') return ''
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

function normalizePath(filePath: string): string {
  return filePath.split('\\').join('/').trim()
}

function normalizeToolName(toolName?: string): string {
  return String(toolName || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase()
}

function getToolInput(input?: ToolMetadataSource['input']): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {}
}

function getToolPath(input?: ToolMetadataSource['input']): string {
  const normalizedInput = getToolInput(input)
  for (const key of INPUT_PATH_KEYS) {
    const value = normalizedInput[key]
    if (typeof value === 'string' && value.trim()) {
      return normalizePath(value)
    }
  }
  return ''
}

function getToolMetadata(providerMetadata?: Record<string, unknown>): Record<string, any> | undefined {
  const raw = asRecord(providerMetadata?.raw)
  const state = asRecord(raw?.state)
  return asRecord(state?.metadata) || asRecord(providerMetadata)
}

function getOutputFilePath(output?: unknown): string {
  const record = parseRecordLikeJson(output)
  if (!record) {
    return ''
  }
  for (const key of OUTPUT_PATH_KEYS) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return normalizePath(value)
    }
  }
  return ''
}

function resolveToolFilePath(source: ToolMetadataSource): string {
  return getOutputFilePath(source.output) || getToolPath(source.input)
}

function buildUnifiedDiff(filePath: string, before: string, after: string): string {
  const patch = structuredPatch(filePath, filePath, before, after, '', '', { context: 3 })
  const header = [`--- ${filePath}`, `+++ ${filePath}`]
  const hunks = patch.hunks.flatMap((hunk) => [
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    ...hunk.lines
  ])
  return [...header, ...hunks].join('\n')
}

function countChangedLines(diff: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0

  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) {
      continue
    }
    if (line.startsWith('+')) {
      additions += 1
    } else if (line.startsWith('-')) {
      deletions += 1
    }
  }

  return { additions, deletions }
}

function getInputText(input: ToolMetadataSource['input'], keys: string[]): string {
  const normalizedInput = getToolInput(input)
  for (const key of keys) {
    const value = normalizedInput[key]
    if (typeof value === 'string') {
      return value
    }
  }
  return ''
}

function buildReviewDiff(input: {
  after?: string
  before?: string
  file: string
  line?: number
  patch?: string
  status?: OpenCodeReviewDiff['status']
}): OpenCodeReviewDiff | undefined {
  const file = normalizePath(input.file)
  if (!file) {
    return undefined
  }

  const patch =
    typeof input.patch === 'string' && input.patch.trim()
      ? input.patch
      : typeof input.before === 'string' || typeof input.after === 'string'
        ? buildUnifiedDiff(file, input.before || '', input.after || '')
        : ''
  const counts = countChangedLines(patch)
  if (counts.additions === 0 && counts.deletions === 0) {
    return undefined
  }

  return {
    additions: counts.additions,
    ...(typeof input.after === 'string' ? { after: input.after } : {}),
    ...(typeof input.before === 'string' ? { before: input.before } : {}),
    deletions: counts.deletions,
    file,
    ...(typeof input.line === 'number' && Number.isFinite(input.line) && input.line > 0
      ? { line: Math.floor(input.line) }
      : {}),
    ...(patch ? { patch } : {}),
    status: input.status || (input.before ? 'modified' : 'added')
  }
}

function buildPathOnlyReviewDiff(
  filePath: string,
  status: OpenCodeReviewDiff['status'] = 'modified'
): OpenCodeReviewDiff | undefined {
  const file = normalizePath(filePath)
  if (!file) {
    return undefined
  }

  return {
    additions: 0,
    deletions: 0,
    file,
    status
  }
}

function isEditLikeTool(toolName: string): boolean {
  return (
    toolName === 'edit' ||
    toolName.includes('multiedit') ||
    toolName.includes('filereplace') ||
    toolName.includes('codingeditfile') ||
    toolName.includes('notebookedit')
  )
}

function isCreateLikeTool(toolName: string): boolean {
  return toolName === 'write' || toolName.includes('filecreate') || toolName.includes('codingcreatefile')
}

function isAppendLikeTool(toolName: string): boolean {
  return toolName.includes('fileappend')
}

function buildPatchReviewDiffs({ input }: ToolMetadataSource): OpenCodeReviewDiff[] {
  const normalizedInput = getToolInput(input)
  const patchText =
    typeof normalizedInput.patchText === 'string'
      ? normalizedInput.patchText
      : typeof normalizedInput.patch_text === 'string'
        ? normalizedInput.patch_text
        : ''
  if (!patchText.trim()) {
    return []
  }

  return extractApplyPatchPaths(patchText)
    .map((item) => normalizePath(item))
    .filter(Boolean)
    .map((file) => buildReviewDiff({ file, patch: patchText, status: 'modified' }))
    .filter((diff): diff is OpenCodeReviewDiff => !!diff)
}

function buildInputReviewDiffs(source: ToolMetadataSource): OpenCodeReviewDiff[] {
  const normalizedToolName = normalizeToolName(source.toolName)
  const filePath = resolveToolFilePath(source)
  const normalizedInput = getToolInput(source.input)

  if (normalizedToolName.includes('applypatch')) {
    return buildPatchReviewDiffs(source)
  }

  if (!filePath) {
    return []
  }

  if (normalizedToolName.includes('multiedit')) {
    const edits = Array.isArray(normalizedInput.edits) ? normalizedInput.edits : []
    const diffs = edits
      .map((edit) => {
        const record = asRecord(edit)
        if (!record) {
          return undefined
        }
        const before = toText(record.oldContent || record.old_content || record.oldString || record.old_string)
        const after = toText(record.newContent || record.new_content || record.newString || record.new_string)
        return buildReviewDiff({ after, before, file: filePath, status: 'modified' })
      })
      .filter((diff): diff is OpenCodeReviewDiff => !!diff)
    return diffs.length
      ? diffs
      : [buildPathOnlyReviewDiff(filePath, 'modified')].filter((diff): diff is OpenCodeReviewDiff => !!diff)
  }

  if (isEditLikeTool(normalizedToolName)) {
    const before = getInputText(source.input, ['oldContent', 'old_content', 'oldString', 'old_string'])
    const after =
      getInputText(source.input, ['newContent', 'new_content', 'newString', 'new_string']) ||
      getInputText(source.input, ['content', 'fileContent', 'file_content', 'text'])
    if (before || after) {
      return [buildReviewDiff({ after, before, file: filePath, status: 'modified' })].filter(
        (diff): diff is OpenCodeReviewDiff => !!diff
      )
    }
    return [buildPathOnlyReviewDiff(filePath, 'modified')].filter((diff): diff is OpenCodeReviewDiff => !!diff)
  }

  if (isCreateLikeTool(normalizedToolName)) {
    const after = getInputText(source.input, ['content', 'fileContent', 'file_content', 'text'])
    if (after) {
      return [buildReviewDiff({ after, before: '', file: filePath, status: 'added' })].filter(
        (diff): diff is OpenCodeReviewDiff => !!diff
      )
    }
    return [buildPathOnlyReviewDiff(filePath, 'added')].filter((diff): diff is OpenCodeReviewDiff => !!diff)
  }

  if (isAppendLikeTool(normalizedToolName)) {
    const after = getInputText(source.input, ['content', 'appendContent', 'append_content', 'text'])
    if (after) {
      return [buildReviewDiff({ after, before: '', file: filePath, status: 'modified' })].filter(
        (diff): diff is OpenCodeReviewDiff => !!diff
      )
    }
    return [buildPathOnlyReviewDiff(filePath, 'modified')].filter((diff): diff is OpenCodeReviewDiff => !!diff)
  }

  if (normalizedToolName.includes('filetouch')) {
    return [
      {
        additions: 0,
        after: '',
        before: '',
        deletions: 0,
        file: filePath,
        status: 'added'
      }
    ]
  }

  return []
}

function cloneReviewDiff(diff: OpenCodeReviewDiff): OpenCodeReviewDiff {
  return {
    additions: diff.additions,
    ...(diff.after === undefined ? {} : { after: diff.after }),
    ...(diff.before === undefined ? {} : { before: diff.before }),
    deletions: diff.deletions,
    file: normalizePath(diff.file),
    ...(diff.line === undefined ? {} : { line: diff.line }),
    ...(diff.patch === undefined ? {} : { patch: diff.patch }),
    ...(diff.status === undefined ? {} : { status: diff.status })
  }
}

export function normalizeOpenCodeReviewDiffs(diffs: unknown[]): OpenCodeReviewDiff[] {
  return diffs
    .map((item) => {
      const record = asRecord(item)
      if (!record || typeof record.file !== 'string') {
        return undefined
      }

      const base = {
        ...(typeof record.after === 'string' ? { after: record.after } : {}),
        ...(typeof record.before === 'string' ? { before: record.before } : {}),
        file: record.file,
        ...(typeof record.line === 'number' ? { line: record.line } : {}),
        ...(typeof record.patch === 'string' ? { patch: record.patch } : {}),
        ...(record.status === 'added' || record.status === 'deleted' || record.status === 'modified'
          ? { status: record.status }
          : {})
      }
      const built = buildReviewDiff(base)
      if (built) {
        return built
      }

      if (typeof record.additions !== 'number' || typeof record.deletions !== 'number') {
        return undefined
      }

      return {
        additions: record.additions,
        ...(typeof record.after === 'string' ? { after: record.after } : {}),
        ...(typeof record.before === 'string' ? { before: record.before } : {}),
        deletions: record.deletions,
        file: normalizePath(record.file),
        ...(typeof record.line === 'number' ? { line: record.line } : {}),
        ...(typeof record.patch === 'string' ? { patch: record.patch } : {}),
        ...(record.status === 'added' || record.status === 'deleted' || record.status === 'modified'
          ? { status: record.status }
          : {})
      } satisfies OpenCodeReviewDiff
    })
    .filter((diff): diff is OpenCodeReviewDiff => !!diff)
}

export function mergeOpenCodeReviewDiffs(diffs: OpenCodeReviewDiff[]): OpenCodeReviewDiff[] {
  const merged = new Map<string, OpenCodeReviewDiff>()

  for (const diff of diffs) {
    const file = normalizePath(diff.file)
    if (!file) {
      continue
    }

    const previous = merged.get(file)
    if (!previous) {
      merged.set(file, cloneReviewDiff({ ...diff, file }))
      continue
    }

    const previousPatch =
      previous.patch ||
      (typeof previous.before === 'string' || typeof previous.after === 'string'
        ? buildUnifiedDiff(file, previous.before || '', previous.after || '')
        : '')
    const nextPatch =
      diff.patch ||
      (typeof diff.before === 'string' || typeof diff.after === 'string'
        ? buildUnifiedDiff(file, diff.before || '', diff.after || '')
        : '')

    merged.set(file, {
      additions: previous.additions + diff.additions,
      deletions: previous.deletions + diff.deletions,
      file,
      ...(diff.line || previous.line ? { line: diff.line || previous.line } : {}),
      patch: [previousPatch, nextPatch].filter(Boolean).join('\n'),
      status: previous.status === 'added' || diff.status === 'added' ? 'added' : previous.status || diff.status
    })
  }

  return Array.from(merged.values())
}

export function mergeOpenCodeReviews(primary?: OpenCodeReview, secondary?: OpenCodeReview): OpenCodeReview | undefined {
  const primaryDiffs = primary?.diffs || []
  const secondaryDiffs = secondary?.diffs || []
  const primaryFiles = new Set(primaryDiffs.map((diff) => normalizePath(diff.file)))
  const diffs = mergeOpenCodeReviewDiffs([
    ...primaryDiffs,
    ...secondaryDiffs.filter((diff) => !primaryFiles.has(normalizePath(diff.file)))
  ])

  if (diffs.length === 0) {
    return undefined
  }

  return {
    diffs,
    sessionId: primary?.sessionId || secondary?.sessionId,
    timestamp: primary?.timestamp || secondary?.timestamp,
    workingDirectory: primary?.workingDirectory || secondary?.workingDirectory
  }
}

function buildFallbackEntries({ input, output, toolName }: ToolMetadataSource): OpenCodeToolDiffEntry[] {
  const normalizedToolName = normalizeToolName(toolName)
  const filePath = resolveToolFilePath({ input, output, toolName })
  if (toolName === 'ApplyPatch') {
    const normalizedInput = getToolInput(input)
    const patchText =
      typeof normalizedInput.patchText === 'string'
        ? normalizedInput.patchText
        : typeof normalizedInput.patch_text === 'string'
          ? normalizedInput.patch_text
          : ''
    const paths = extractApplyPatchPaths(patchText)
      .map((item) => normalizePath(item))
      .filter(Boolean)
    return paths.map((path, index) => ({
      id: `patch:${index}:${path}`,
      path,
      title: `已应用补丁 ${path}`
    }))
  }

  if (!filePath) {
    return []
  }

  if (normalizedToolName.includes('filecreate') || normalizedToolName.includes('codingcreatefile')) {
    return [{ id: `write:${filePath}`, path: filePath, title: `已创建 ${filePath}` }]
  }
  if (toolName === 'Write' || normalizedToolName.includes('fileappend')) {
    return [{ id: `write:${filePath}`, path: filePath, title: `已写入 ${filePath}` }]
  }
  if (
    toolName === 'Edit' ||
    toolName === 'MultiEdit' ||
    toolName === 'NotebookEdit' ||
    normalizedToolName.includes('filereplace') ||
    normalizedToolName.includes('codingeditfile')
  ) {
    return [{ id: `edit:${filePath}`, path: filePath, title: `已修改 ${filePath}` }]
  }
  return []
}

export function extractOpenCodeToolDiffEntries(source: ToolMetadataSource): OpenCodeToolDiffEntry[] {
  const metadata = getToolMetadata(source.providerMetadata)
  const entries: OpenCodeToolDiffEntry[] = []

  const filediff = asRecord(metadata?.filediff)
  if (filediff && typeof filediff.before === 'string' && typeof filediff.after === 'string') {
    const filePath = normalizePath(toText(filediff.file || metadata?.filepath || resolveToolFilePath(source)))
    if (filePath) {
      entries.push({
        diff: buildUnifiedDiff(filePath, filediff.before, filediff.after),
        id: `filediff:${filePath}`,
        path: filePath,
        title: `${source.toolName || 'Tool'} ${filePath}`
      })
    }
  }

  const files = Array.isArray(metadata?.files) ? metadata.files : []
  for (const item of files) {
    const record = asRecord(item)
    if (!record) continue
    const filePath = normalizePath(
      toText(record.relativePath || record.filePath || record.file || record.movePath || resolveToolFilePath(source))
    )
    if (!filePath) continue

    let titlePrefix = 'Patched'
    if (record.type === 'add') titlePrefix = 'Created'
    else if (record.type === 'delete') titlePrefix = 'Deleted'
    else if (record.type === 'move') titlePrefix = 'Moved'
    else if (source.toolName && source.toolName in { Edit: 1, MultiEdit: 1 }) titlePrefix = 'Edited'
    else if (source.toolName === 'Write') titlePrefix = 'Wrote'

    entries.push({
      diff: typeof record.diff === 'string' ? record.diff : undefined,
      id: `${record.type || 'file'}:${filePath}`,
      path: filePath,
      title: `${titlePrefix} ${filePath}`
    })
  }

  if (entries.length > 0) {
    const seen = new Set<string>()
    return entries.filter((entry) => {
      if (seen.has(entry.id)) return false
      seen.add(entry.id)
      return true
    })
  }

  return buildFallbackEntries(source)
}

export function extractOpenCodeToolReviewDiffs(source: ToolMetadataSource): OpenCodeReviewDiff[] {
  const metadata = getToolMetadata(source.providerMetadata)
  const diffs: OpenCodeReviewDiff[] = []

  const filediff = asRecord(metadata?.filediff)
  if (filediff && typeof filediff.before === 'string' && typeof filediff.after === 'string') {
    const filePath = normalizePath(toText(filediff.file || metadata?.filepath || resolveToolFilePath(source)))
    const diff = buildReviewDiff({
      after: filediff.after,
      before: filediff.before,
      file: filePath,
      status: 'modified'
    })
    if (diff) {
      diffs.push(diff)
    }
  }

  const files = Array.isArray(metadata?.files) ? metadata.files : []
  for (const item of files) {
    const record = asRecord(item)
    if (!record) continue
    const filePath = normalizePath(
      toText(record.relativePath || record.filePath || record.file || record.movePath || resolveToolFilePath(source))
    )
    if (!filePath) continue

    const status =
      record.type === 'add'
        ? 'added'
        : record.type === 'delete'
          ? 'deleted'
          : ('modified' as OpenCodeReviewDiff['status'])
    const diff = buildReviewDiff({
      file: filePath,
      patch: typeof record.diff === 'string' ? record.diff : undefined,
      status
    })
    if (diff) {
      diffs.push(diff)
    }
  }

  diffs.push(...buildInputReviewDiffs(source))
  return mergeOpenCodeReviewDiffs(diffs)
}

export function extractOpenCodeReviewFromParts(
  parts: OpenCodeMessagePart[] | undefined,
  options?: { sessionId?: string; timestamp?: number; workingDirectory?: string }
): OpenCodeReview | undefined {
  const diffs = mergeOpenCodeReviewDiffs(
    (parts || [])
      .filter((part): part is OpenCodeToolMessagePart => part.type === 'tool' && part.status === 'done')
      .flatMap((part) =>
        extractOpenCodeToolReviewDiffs({
          input: part.input,
          output: part.output,
          providerMetadata: part.providerMetadata,
          toolName: part.toolName
        })
      )
  )

  if (diffs.length === 0) {
    return undefined
  }

  return {
    diffs,
    ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
    ...(options?.timestamp ? { timestamp: options.timestamp } : {}),
    ...(options?.workingDirectory ? { workingDirectory: options.workingDirectory } : {})
  }
}
