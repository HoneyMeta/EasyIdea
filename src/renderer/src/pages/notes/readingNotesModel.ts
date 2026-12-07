/**
 * What the My Notes page shows, worked out from the stored rows: the tree groups, the header line,
 * the text handed to the AI panel and the selection rules. Everything here is pure; the page feeds it
 * the live Dexie rows (projects, references, reading notes).
 */
import { parseReadingNoteBlockLinks } from '@renderer/services/ReadingNotesService'
import type { Project, Reference } from '@renderer/types/easyidea'
import type { ReadingNote, ReadingNoteBlockLink } from '@renderer/types/readingNote'
import type { TFunction } from 'i18next'

/** What the editor pane shows: one note, or every note of one reference side by side. */
export type NotesTarget =
  | { kind: 'note'; noteId: string }
  | { kind: 'overview'; referenceId: string; projectId?: string }
  | { kind: 'mindmap'; mapId: string }

export interface ReferenceNotes {
  reference: Reference
  notes: ReadingNote[]
}

export interface ProjectNotes {
  project: Project
  /** the project's own notes (scope `project`) */
  notes: ReadingNote[]
  /** its references that have reading notes, in reference order */
  references: ReferenceNotes[]
  /** every note under the project, its references' included */
  total: number
}

export interface NotesTree {
  global: ReadingNote[]
  projects: ProjectNotes[]
}

/** `key` → the items with that key, in the order they come. */
function bucket<T>(items: readonly T[], keyOf: (item: T) => string | undefined): Map<string, T[]> {
  const buckets = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item) || ''
    const list = buckets.get(key)
    if (list) list.push(item)
    else buckets.set(key, [item])
  }
  return buckets
}

/**
 * Groups the notes for the tree: global notes, then one group per project that has notes of its own
 * or references with notes. Notes whose project or reference no longer exists are left out.
 */
export function buildNotesTree(
  notes: readonly ReadingNote[],
  projects: readonly Project[],
  references: readonly Reference[]
): NotesTree {
  const byScope = bucket(notes, (note) => note.scope)
  const projectNotes = bucket(byScope.get('project') ?? [], (note) => note.projectId)
  const referenceNotes = bucket(byScope.get('reference') ?? [], (note) => note.referenceId)
  const referencesOf = bucket(references, (reference) => reference.projectId)

  const groups: ProjectNotes[] = []
  for (const project of projects) {
    const own = projectNotes.get(project.id) ?? []
    const withNotes: ReferenceNotes[] = []
    for (const reference of referencesOf.get(project.id) ?? []) {
      const list = referenceNotes.get(reference.id)
      if (list?.length) withNotes.push({ reference, notes: list })
    }
    if (own.length === 0 && withNotes.length === 0) continue
    const total = withNotes.reduce((sum, entry) => sum + entry.notes.length, own.length)
    groups.push({ project, notes: own, references: withNotes, total })
  }
  return { global: byScope.get('global') ?? [], projects: groups }
}

export const blockLinksOf = (note: ReadingNote | null | undefined): ReadingNoteBlockLink[] =>
  note ? parseReadingNoteBlockLinks(note) : []

/** "MM/DD HH:mm" (the page has always shown it in this numeric form), or "just now" without a valid time. */
export function formatNoteTime(value: string | undefined, justNow: string): string {
  const when = value ? new Date(value) : null
  if (!when || Number.isNaN(when.getTime())) return justNow
  return when.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Whether the editor's markdown differs from the stored one (line endings and outer blanks ignored). */
export function markdownChanged(edited: string, stored: string): boolean {
  const comparable = (text: string) =>
    String(text || '')
      .replace(/\r\n/g, '\n')
      .trim()
  return comparable(edited) !== comparable(stored)
}

/** The quoted source excerpts of a note, as markdown for the AI panel. */
function excerptsMarkdown(links: ReadingNoteBlockLink[], t: TFunction): string {
  return links
    .map((link, index) => {
      const where = [
        `${t('notesPage.sourceFragment')} ${index + 1}`,
        link.pageNumber ? `P${link.pageNumber}` : '',
        link.sectionTitle || ''
      ]
        .filter(Boolean)
        .join(' · ')
      // the text follows on the next line, so markdown reads it as part of the quote
      return [`> ${where}`, String(link.text || '').trim()].filter(Boolean).join('\n')
    })
    .join('\n\n')
}

/** All notes of one reference as one markdown text: numbered sections, their excerpts and bodies. */
export function referenceOverviewMarkdown(notes: readonly ReadingNote[], t: TFunction): string {
  if (notes.length === 0) return t('notesPage.overviewEmptyText')
  return notes
    .map((note, index) =>
      [
        `## ${index + 1}. ${note.title}`,
        excerptsMarkdown(blockLinksOf(note), t),
        note.markdown || t('notesPage.noNoteContent')
      ]
        .filter(Boolean)
        .join('\n\n')
    )
    .join('\n\n---\n\n')
}

/** The context the AI panel sends along: what is open and its markdown. */
export function notesContextPrompt(
  input: { title: string; note?: ReadingNote | null; referenceId?: string; markdown: string },
  t: TFunction
): string {
  const lines = [
    `## ${t('notesPage.context.heading')}`,
    `- ${t('notesPage.context.title')}: ${input.title}`,
    input.note ? `- ${t('notesPage.context.noteId')}: ${input.note.id}` : '',
    input.note?.scope ? `- ${t('notesPage.context.scope')}: ${input.note.scope}` : '',
    input.referenceId ? `- ${t('notesPage.context.referenceId')}: ${input.referenceId}` : '',
    input.markdown
  ]
  // absent facts and an empty note leave no blank lines behind
  return lines.filter(Boolean).join('\n')
}

/**
 * The AI panel keeps one conversation per open note, per reference overview and one for the empty page.
 * These keys are stored with the conversations, so they keep the form 2.0.46 used.
 */
export function chatScopeKey(target: NotesTarget | null): string {
  if (!target) return 'notes:home:empty'
  if (target.kind === 'mindmap') return `notes:mindmap:${target.mapId}`
  return target.kind === 'note' ? `notes:note:${target.noteId}` : `notes:reference-overview:${target.referenceId}`
}

/** Project the AI panel works in: the note's, else the overview's, else the first project, else a fixed id. */
export function chatProjectId(
  note: ReadingNote | null | undefined,
  target: NotesTarget | null,
  projects: readonly Project[]
): string {
  const overviewProject = target?.kind === 'overview' ? target.projectId : undefined
  return note?.projectId || overviewProject || projects[0]?.id || 'global-notes'
}

/** A click selects only that note; Ctrl/⌘ adds it to the selection or takes it out. */
export function clickSelection(current: ReadonlySet<string>, noteId: string, toggle: boolean): Set<string> {
  if (!toggle) return new Set([noteId])
  const next = new Set(current)
  if (next.has(noteId)) next.delete(noteId)
  else next.add(noteId)
  return next
}

/** The notes a delete from `noteId`'s menu removes: the whole selection when the note is part of it. */
export function notesToDelete(selection: ReadonlySet<string>, noteId: string): string[] {
  return selection.has(noteId) && selection.size > 1 ? [...selection] : [noteId]
}

/** The selection without ids that no longer exist; the same set when nothing was dropped. */
export function pruneSelection(selection: Set<string>, notes: readonly ReadingNote[]): Set<string> {
  const alive = new Set(notes.map((note) => note.id))
  const kept = [...selection].filter((id) => alive.has(id))
  return kept.length === selection.size ? selection : new Set(kept)
}

/**
 * The target to show after the note list changed: the first note when nothing is open, the first
 * note (or nothing) when the open note is gone, otherwise the current one.
 */
export function settleTarget(target: NotesTarget | null, notes: readonly ReadingNote[]): NotesTarget | null {
  const first: NotesTarget | null = notes[0] ? { kind: 'note', noteId: notes[0].id } : null
  if (!target) return first
  if (target.kind === 'note' && !notes.some((note) => note.id === target.noteId)) return first
  return target
}

/** What the page address asks to open: `?mindmap=<id>&node=<id>` (a notice link) or `?note=<id>`. */
export function targetFromSearch(search: URLSearchParams): { target: NotesTarget; nodeId?: string } | null {
  const mapId = search.get('mindmap')
  if (mapId) {
    const nodeId = search.get('node')
    return nodeId ? { target: { kind: 'mindmap', mapId }, nodeId } : { target: { kind: 'mindmap', mapId } }
  }
  const noteId = search.get('note')
  return noteId ? { target: { kind: 'note', noteId } } : null
}
