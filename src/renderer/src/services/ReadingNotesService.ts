import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type {
  ReadingNote,
  ReadingNoteAffineSnapshot,
  ReadingNoteBadgeConfig,
  ReadingNoteBlockLink,
  ReadingNoteEditorMode,
  ReadingNoteScope,
  ReadingNoteSource
} from '@renderer/types/readingNote'

const logger = loggerService.withContext('ReadingNotesService')

export interface ReadingNoteCreateInput {
  scope: ReadingNoteScope
  projectId?: string
  referenceId?: string
  title?: string
  markdown?: string
  affineSnapshotJson?: string
  blockLinks?: ReadingNoteBlockLink[]
  badge?: Partial<ReadingNoteBadgeConfig>
  source?: ReadingNoteSource
}

export interface ReadingNoteUpdateInput {
  title?: string
  markdown?: string
  affineSnapshotJson?: string
  blockLinks?: ReadingNoteBlockLink[]
  badge?: Partial<ReadingNoteBadgeConfig>
  source?: ReadingNoteSource
}

export interface ReadingNoteListOptions {
  scope?: ReadingNoteScope
  projectId?: string
  referenceId?: string
  includeDeleted?: boolean
}

function nowIso() {
  return new Date().toISOString()
}

function createId() {
  return globalThis.crypto?.randomUUID?.() || `note_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function normalizeTitle(value: string | undefined, fallback = '未命名笔记') {
  const title = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
  return title || fallback
}

const DEFAULT_READING_NOTE_BADGE: ReadingNoteBadgeConfig = {
  title: '阅读笔记',
  color: '#2f8f46',
  icon: 'comment',
  size: 'medium',
  showTitle: true
}

const BADGE_SIZE_SET = new Set<ReadingNoteBadgeConfig['size']>(['small', 'medium', 'large'])
const PANEL_PLACEMENT_SET = new Set<NonNullable<ReadingNoteBadgeConfig['panelPlacement']>>([
  'left',
  'right',
  'top',
  'bottom'
])

function clampBadgeXCoordinate(value: unknown): number | null {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) {
    return null
  }
  return Math.max(0, Math.min(1, numeric))
}

function clampBadgeYCoordinate(value: unknown): number | null {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) {
    return null
  }
  return Math.max(0.01, Math.min(0.99, numeric))
}

function normalizeReadingNoteBadgePosition(
  position?: Partial<ReadingNoteBadgeConfig['position']> | null
): ReadingNoteBadgeConfig['position'] | undefined {
  if (!position) {
    return undefined
  }

  const x = clampBadgeXCoordinate(position.x)
  const y = clampBadgeYCoordinate(position.y)
  if (x === null || y === null) {
    return undefined
  }

  return { x, y }
}

export function normalizeReadingNoteBadgeConfig(
  badge?: Partial<ReadingNoteBadgeConfig> | null,
  fallbackTitle = DEFAULT_READING_NOTE_BADGE.title
): ReadingNoteBadgeConfig {
  const color = String(badge?.color || '').trim()
  const icon = String(badge?.icon || '').trim()
  const title = normalizeTitle(badge?.title, fallbackTitle)
  const size = BADGE_SIZE_SET.has(badge?.size as ReadingNoteBadgeConfig['size']) ? badge?.size : 'medium'
  const position = normalizeReadingNoteBadgePosition(badge?.position)
  const panelPlacement = PANEL_PLACEMENT_SET.has(
    badge?.panelPlacement as NonNullable<ReadingNoteBadgeConfig['panelPlacement']>
  )
    ? badge?.panelPlacement
    : undefined

  return {
    title,
    color: color || DEFAULT_READING_NOTE_BADGE.color,
    icon: icon || DEFAULT_READING_NOTE_BADGE.icon,
    size: size || DEFAULT_READING_NOTE_BADGE.size,
    showTitle: badge?.showTitle ?? DEFAULT_READING_NOTE_BADGE.showTitle,
    ...(panelPlacement ? { panelPlacement } : {}),
    ...(position ? { position } : {})
  }
}

export function parseReadingNoteBadgeConfig(note: Pick<ReadingNote, 'badgeJson' | 'title'>): ReadingNoteBadgeConfig {
  if (!note.badgeJson) {
    return normalizeReadingNoteBadgeConfig(null, note.title)
  }

  try {
    const parsed = JSON.parse(note.badgeJson)
    return normalizeReadingNoteBadgeConfig(parsed, note.title)
  } catch (error) {
    logger.warn('Failed to parse reading note badge config', {
      error: error instanceof Error ? error.message : String(error)
    })
    return normalizeReadingNoteBadgeConfig(null, note.title)
  }
}

function inferReadingNoteBadgePositionFromBlockLinks(
  blockLinks: ReadingNoteBlockLink[]
): ReadingNoteBadgeConfig['position'] | undefined {
  const firstRect = blockLinks.flatMap((link) => link.rects || []).find((rect) => rect.width > 0 && rect.height > 0)

  if (!firstRect) {
    return undefined
  }

  const rectCenterX = firstRect.left + firstRect.width / 2
  const x = rectCenterX < 0.5 ? firstRect.left : firstRect.left + firstRect.width
  return {
    x: clampBadgeXCoordinate(x) ?? 0.5,
    y: clampBadgeYCoordinate(Math.max(firstRect.top, 0.02)) ?? 0.02
  }
}

function parseBlockLinksJson(value?: string | null): ReadingNoteBlockLink[] {
  if (!value) {
    return []
  }
  try {
    const parsed = JSON.parse(value)
    return normalizeReadingNoteBlockLinks(parsed)
  } catch (error) {
    logger.warn('Failed to parse reading note block links', {
      error: error instanceof Error ? error.message : String(error)
    })
    return []
  }
}

function normalizeReadingNoteBlockRect(value: unknown): ReadingNoteBlockLink['rects'][number] | null {
  const rect = value as Partial<ReadingNoteBlockLink['rects'][number]> | null
  if (!rect || typeof rect !== 'object') {
    return null
  }

  const left = Number(rect.left)
  const top = Number(rect.top)
  const width = Number(rect.width)
  const height = Number(rect.height)
  if (![left, top, width, height].every(Number.isFinite)) {
    return null
  }

  return { left, top, width, height }
}

function isReadingNoteBlockRect(
  value: ReadingNoteBlockLink['rects'][number] | null
): value is ReadingNoteBlockLink['rects'][number] {
  return Boolean(value)
}

function normalizeReadingNoteBlockLink(value: unknown): ReadingNoteBlockLink | null {
  const link = value as Partial<ReadingNoteBlockLink> | null
  if (!link || typeof link !== 'object') {
    return null
  }

  const referenceId = String(link.referenceId || '').trim()
  const blockId = String(link.blockId || '').trim()
  const pageNumber = Number(link.pageNumber)
  const rects = Array.isArray(link.rects)
    ? link.rects.map((rect) => normalizeReadingNoteBlockRect(rect)).filter(isReadingNoteBlockRect)
    : []
  const text = String(link.text || '')

  if (!referenceId && !blockId && !text.trim() && rects.length === 0) {
    return null
  }

  return {
    referenceId,
    blockId,
    pageNumber: Number.isFinite(pageNumber) ? pageNumber : 0,
    rects,
    text,
    sectionTitle: link.sectionTitle ? String(link.sectionTitle) : undefined,
    anchorId: link.anchorId ? String(link.anchorId) : undefined,
    createdFromSelection: link.createdFromSelection ? true : undefined
  }
}

function isReadingNoteBlockLink(value: ReadingNoteBlockLink | null): value is ReadingNoteBlockLink {
  return Boolean(value)
}

function normalizeReadingNoteBlockLinks(value: unknown): ReadingNoteBlockLink[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.map((link) => normalizeReadingNoteBlockLink(link)).filter(isReadingNoteBlockLink)
}

export function parseReadingNoteBlockLinks(note: Pick<ReadingNote, 'blockLinksJson'>): ReadingNoteBlockLink[] {
  return parseBlockLinksJson(note.blockLinksJson)
}

export function createReadingNoteAffineSnapshot(
  markdown: string,
  mode: ReadingNoteEditorMode = 'page'
): ReadingNoteAffineSnapshot {
  return {
    provider: 'easyidea-tiptap-note',
    version: 1,
    markdown: String(markdown || ''),
    mode,
    updatedAt: nowIso()
  }
}

export function serializeReadingNoteAffineSnapshot(markdown: string, mode: ReadingNoteEditorMode = 'page'): string {
  return JSON.stringify(createReadingNoteAffineSnapshot(markdown, mode))
}

function ensureReferenceNoteHasBlockLinks(input: {
  scope: ReadingNoteScope
  referenceId?: string
  blockLinks?: ReadingNoteBlockLink[]
}) {
  if (input.scope !== 'reference') {
    return
  }
  if (!String(input.referenceId || '').trim()) {
    throw new Error('文献笔记必须绑定目标文献。')
  }
  if (!Array.isArray(input.blockLinks) || input.blockLinks.length === 0) {
    throw new Error('文献笔记必须先绑定至少一个原文片段。')
  }
}

function buildInitialMarkdown(input: ReadingNoteCreateInput) {
  const markdown = String(input.markdown || '').trim()
  if (markdown) {
    return markdown
  }

  return ''
}

function sortNotes(notes: ReadingNote[]) {
  return [...notes].sort((left, right) => {
    const leftOrder = typeof left.orderIndex === 'number' ? left.orderIndex : Number.MAX_SAFE_INTEGER
    const rightOrder = typeof right.orderIndex === 'number' ? right.orderIndex : Number.MAX_SAFE_INTEGER
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder
    }
    return String(right.updatedAt || '').localeCompare(String(left.updatedAt || ''))
  })
}

export const ReadingNotesService = {
  async list(options: ReadingNoteListOptions = {}): Promise<ReadingNote[]> {
    const notes = await db.reading_notes.toArray()
    return sortNotes(
      notes.filter((note) => {
        if (!options.includeDeleted && note.deletedAt) {
          return false
        }
        if (options.scope && note.scope !== options.scope) {
          return false
        }
        if (options.projectId && note.projectId !== options.projectId) {
          return false
        }
        if (options.referenceId && note.referenceId !== options.referenceId) {
          return false
        }
        return true
      })
    )
  },

  async get(noteId: string): Promise<ReadingNote | undefined> {
    return db.reading_notes.get(noteId)
  },

  async create(input: ReadingNoteCreateInput): Promise<ReadingNote> {
    const blockLinks = normalizeReadingNoteBlockLinks(input.blockLinks || [])
    ensureReferenceNoteHasBlockLinks({ ...input, blockLinks })
    const createdAt = nowIso()
    const markdown = buildInitialMarkdown(input)
    const title = normalizeTitle(input.title, blockLinks[0]?.sectionTitle || '阅读笔记')
    const inferredBadgePosition = inferReadingNoteBadgePositionFromBlockLinks(blockLinks)
    const badge = normalizeReadingNoteBadgeConfig(
      {
        ...input.badge,
        position: input.badge?.position ?? inferredBadgePosition
      },
      title
    )
    const note: ReadingNote = {
      id: createId(),
      scope: input.scope,
      projectId: input.projectId || undefined,
      referenceId: input.referenceId || undefined,
      title,
      markdown,
      affineSnapshotJson: input.affineSnapshotJson || serializeReadingNoteAffineSnapshot(markdown),
      blockLinksJson: JSON.stringify(blockLinks),
      badgeJson: JSON.stringify(badge),
      source: input.source || 'user',
      createdAt,
      updatedAt: createdAt
    }
    await db.reading_notes.add(note)
    return note
  },

  async update(noteId: string, updates: ReadingNoteUpdateInput): Promise<ReadingNote | null> {
    const current = await db.reading_notes.get(noteId)
    if (!current || current.deletedAt) {
      return null
    }

    const nextBlockLinks =
      updates.blockLinks !== undefined
        ? normalizeReadingNoteBlockLinks(updates.blockLinks)
        : parseBlockLinksJson(current.blockLinksJson)
    ensureReferenceNoteHasBlockLinks({
      scope: current.scope,
      referenceId: current.referenceId,
      blockLinks: nextBlockLinks
    })

    const markdown = updates.markdown ?? current.markdown
    const patch: Partial<ReadingNote> = {
      updatedAt: nowIso()
    }

    if (updates.title !== undefined) {
      patch.title = normalizeTitle(updates.title)
    }
    if (updates.markdown !== undefined) {
      patch.markdown = markdown
      patch.affineSnapshotJson = updates.affineSnapshotJson || serializeReadingNoteAffineSnapshot(markdown)
    } else if (updates.affineSnapshotJson !== undefined) {
      patch.affineSnapshotJson = updates.affineSnapshotJson
    }
    if (updates.blockLinks !== undefined) {
      patch.blockLinksJson = JSON.stringify(nextBlockLinks)
    }
    const currentBadge = parseReadingNoteBadgeConfig(current)
    const inferredBadgePosition = inferReadingNoteBadgePositionFromBlockLinks(nextBlockLinks)
    const shouldRefreshBadge = Boolean(
      updates.badge !== undefined ||
        updates.title !== undefined ||
        (updates.blockLinks !== undefined && !currentBadge.position && inferredBadgePosition)
    )

    if (shouldRefreshBadge) {
      patch.badgeJson = JSON.stringify(
        normalizeReadingNoteBadgeConfig(
          {
            ...currentBadge,
            ...updates.badge,
            title: updates.badge?.title ?? updates.title ?? currentBadge.title,
            position: updates.badge?.position ?? currentBadge.position ?? inferredBadgePosition
          },
          updates.title ?? current.title
        )
      )
    }
    if (updates.source) {
      patch.source = updates.source
    }

    await db.reading_notes.update(noteId, patch)
    return db.reading_notes.get(noteId).then((note) => note || null)
  },

  async delete(noteId: string): Promise<boolean> {
    const current = await db.reading_notes.get(noteId)
    if (!current) {
      return false
    }
    await db.reading_notes.update(noteId, {
      deletedAt: nowIso(),
      updatedAt: nowIso()
    })
    return true
  },

  async linkBlocks(noteId: string, blockLinks: ReadingNoteBlockLink[]): Promise<ReadingNote | null> {
    return this.update(noteId, { blockLinks })
  },

  async getReferenceOverview(referenceId: string): Promise<{
    referenceId: string
    noteCount: number
    markdown: string
  }> {
    const notes = await this.list({ scope: 'reference', referenceId })
    const markdown = notes
      .map((note, index) => {
        const links = parseBlockLinksJson(note.blockLinksJson)
        const pages = Array.from(new Set(links.map((link) => link.pageNumber).filter(Boolean)))
        return [`## ${index + 1}. ${note.title}`, pages.length ? `页码：${pages.join(', ')}` : '', note.markdown]
          .filter(Boolean)
          .join('\n\n')
      })
      .join('\n\n---\n\n')

    return {
      referenceId,
      noteCount: notes.length,
      markdown
    }
  }
}
