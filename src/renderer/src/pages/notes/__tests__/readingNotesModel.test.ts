import type { Project, Reference } from '@renderer/types/easyidea'
import type { ReadingNote, ReadingNoteBlockLink } from '@renderer/types/readingNote'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/databases', () => ({ db: {} }))

import {
  buildNotesTree,
  chatProjectId,
  chatScopeKey,
  clickSelection,
  formatNoteTime,
  markdownChanged,
  notesContextPrompt,
  type NotesTarget,
  notesToDelete,
  pruneSelection,
  referenceOverviewMarkdown,
  settleTarget,
  targetFromSearch
} from '../readingNotesModel'

const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join(',')})` : key) as unknown as TFunction

const project = (id: string, name = id) => ({ id, name, dataPath: `D:/p/${id}` }) as Project
const reference = (id: string, projectId: string) => ({ id, projectId, title: `Paper ${id}` }) as Reference
const link = (extra: Partial<ReadingNoteBlockLink> = {}): ReadingNoteBlockLink => ({
  referenceId: 'r1',
  blockId: 'b1',
  pageNumber: 0,
  rects: [],
  text: '',
  ...extra
})
const note = (id: string, scope: ReadingNote['scope'], extra: Partial<ReadingNote> = {}): ReadingNote => ({
  id,
  scope,
  title: `Note ${id}`,
  markdown: `text of ${id}`,
  affineSnapshotJson: '',
  blockLinksJson: '[]',
  source: 'user',
  createdAt: '2026-11-01T08:00:00.000Z',
  updatedAt: '2026-11-02T09:30:00.000Z',
  ...extra
})

describe('buildNotesTree', () => {
  const projects = [project('p1'), project('p2'), project('p3')]
  const references = [reference('r1', 'p1'), reference('r2', 'p1'), reference('r3', 'p2'), reference('r4', 'p3')]

  it('lists global notes first and groups the rest by project and reference', () => {
    const notes = [
      note('g1', 'global'),
      note('a', 'project', { projectId: 'p1' }),
      note('b', 'reference', { projectId: 'p1', referenceId: 'r2' }),
      note('c', 'reference', { projectId: 'p1', referenceId: 'r2' }),
      note('d', 'reference', { projectId: 'p2', referenceId: 'r3' }),
      note('g2', 'global')
    ]
    const tree = buildNotesTree(notes, projects, references)

    expect(tree.global.map((n) => n.id)).toEqual(['g1', 'g2'])
    expect(
      tree.projects.map((group) => ({
        project: group.project.id,
        notes: group.notes.map((n) => n.id),
        references: group.references.map((entry) => [entry.reference.id, entry.notes.map((n) => n.id)]),
        total: group.total
      }))
    ).toEqual([
      // r1 has no notes and is left out; p3 has nothing and is left out
      { project: 'p1', notes: ['a'], references: [['r2', ['b', 'c']]], total: 3 },
      { project: 'p2', notes: [], references: [['r3', ['d']]], total: 1 }
    ])
  })

  it('leaves out notes whose project or reference is gone', () => {
    const notes = [
      note('orphan', 'project', { projectId: 'deleted-project' }),
      note('lost', 'reference', { projectId: 'p1', referenceId: 'deleted-reference' })
    ]
    expect(buildNotesTree(notes, projects, references)).toEqual({ global: [], projects: [] })
  })

  it('follows the project and reference order of the database', () => {
    const notes = [
      note('x', 'project', { projectId: 'p3' }),
      note('y', 'project', { projectId: 'p1' }),
      note('z', 'reference', { projectId: 'p1', referenceId: 'r2' }),
      note('w', 'reference', { projectId: 'p1', referenceId: 'r1' })
    ]
    const tree = buildNotesTree(notes, projects, references)
    expect(tree.projects.map((group) => group.project.id)).toEqual(['p1', 'p3'])
    expect(tree.projects[0].references.map((entry) => entry.reference.id)).toEqual(['r1', 'r2'])
  })
})

describe('header and save rules', () => {
  it('shows times as MM/DD HH:mm, and "just now" without a usable time', () => {
    expect(formatNoteTime('2026-11-02T09:30:00.000Z', 'now')).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/)
    expect(formatNoteTime(undefined, 'now')).toBe('now')
    expect(formatNoteTime('not a date', 'now')).toBe('now')
  })

  it('ignores line endings and outer blank space when deciding whether to save', () => {
    expect(markdownChanged('a\r\nb\n\n', 'a\nb')).toBe(false)
    expect(markdownChanged('a\nb!', 'a\nb')).toBe(true)
  })
})

describe('text for the AI panel', () => {
  it('summarises a reference overview with numbered notes, their excerpts and texts', () => {
    const notes = [
      note('n1', 'reference', {
        title: 'Voronoi',
        markdown: 'crack shapes',
        blockLinksJson: JSON.stringify([
          link({ pageNumber: 2, sectionTitle: 'Method', text: ' tessellation ' }),
          link()
        ])
      }),
      note('n2', 'reference', { title: 'Empty', markdown: '' })
    ]
    expect(referenceOverviewMarkdown(notes, t)).toBe(
      [
        '## 1. Voronoi\n\n> notesPage.sourceFragment 1 · P2 · Method\ntessellation\n\n> notesPage.sourceFragment 2\n\ncrack shapes',
        '## 2. Empty\n\nnotesPage.noNoteContent'
      ].join('\n\n---\n\n')
    )
    expect(referenceOverviewMarkdown([], t)).toBe('notesPage.overviewEmptyText')
  })

  it('describes the open note without blank lines', () => {
    const open = note('n9', 'global', { markdown: 'body' })
    expect(notesContextPrompt({ title: 'My note', note: open, markdown: open.markdown }, t)).toBe(
      [
        '## notesPage.context.heading',
        '- notesPage.context.title: My note',
        '- notesPage.context.noteId: n9',
        '- notesPage.context.scope: global',
        'body'
      ].join('\n')
    )
    expect(notesContextPrompt({ title: 'Paper · all', referenceId: 'r7', markdown: '' }, t)).toBe(
      '## notesPage.context.heading\n- notesPage.context.title: Paper · all\n- notesPage.context.referenceId: r7'
    )
  })

  it('keeps the conversation keys of 2.0.46', () => {
    expect(chatScopeKey(null)).toBe('notes:home:empty')
    expect(chatScopeKey({ kind: 'note', noteId: 'n1' })).toBe('notes:note:n1')
    expect(chatScopeKey({ kind: 'overview', referenceId: 'r1', projectId: 'p1' })).toBe('notes:reference-overview:r1')
    expect(chatScopeKey({ kind: 'mindmap', mapId: 'daily' })).toBe('notes:mindmap:daily')
  })

  it('reads the map node or the note the address asks for', () => {
    expect(targetFromSearch(new URLSearchParams('mindmap=daily&node=n7'))).toEqual({
      target: { kind: 'mindmap', mapId: 'daily' },
      nodeId: 'n7'
    })
    expect(targetFromSearch(new URLSearchParams('mindmap=m2'))).toEqual({ target: { kind: 'mindmap', mapId: 'm2' } })
    expect(targetFromSearch(new URLSearchParams('note=n1'))).toEqual({ target: { kind: 'note', noteId: 'n1' } })
    expect(targetFromSearch(new URLSearchParams(''))).toBeNull()
  })

  it('works in the note’s project, else the overview’s, else the first project', () => {
    const projects = [project('first'), project('second')]
    const overview: NotesTarget = { kind: 'overview', referenceId: 'r1', projectId: 'second' }
    expect(chatProjectId(note('n', 'project', { projectId: 'p9' }), overview, projects)).toBe('p9')
    expect(chatProjectId(null, overview, projects)).toBe('second')
    expect(chatProjectId(note('g', 'global'), null, projects)).toBe('first')
    expect(chatProjectId(null, null, [])).toBe('global-notes')
  })
})

describe('selection', () => {
  it('selects one note per click and toggles with Ctrl/⌘', () => {
    expect([...clickSelection(new Set(['a', 'b']), 'c', false)]).toEqual(['c'])
    expect([...clickSelection(new Set(['a']), 'b', true)]).toEqual(['a', 'b'])
    expect([...clickSelection(new Set(['a', 'b']), 'a', true)]).toEqual(['b'])
  })

  it('deletes the whole selection only from a note that belongs to it', () => {
    const selection = new Set(['a', 'b'])
    expect(notesToDelete(selection, 'a')).toEqual(['a', 'b'])
    expect(notesToDelete(selection, 'z')).toEqual(['z'])
    expect(notesToDelete(new Set(['a']), 'a')).toEqual(['a'])
  })

  it('drops ids of notes that are gone and keeps the same set otherwise', () => {
    const selection = new Set(['a', 'b'])
    expect(pruneSelection(selection, [note('a', 'global'), note('b', 'global')])).toBe(selection)
    expect([...pruneSelection(selection, [note('b', 'global')])]).toEqual(['b'])
  })

  it('opens the first note when nothing is open or the open note is gone', () => {
    const notes = [note('a', 'global'), note('b', 'global')]
    const overview: NotesTarget = { kind: 'overview', referenceId: 'r1' }
    const open: NotesTarget = { kind: 'note', noteId: 'b' }
    expect(settleTarget(null, notes)).toEqual({ kind: 'note', noteId: 'a' })
    expect(settleTarget({ kind: 'note', noteId: 'gone' }, notes)).toEqual({ kind: 'note', noteId: 'a' })
    expect(settleTarget({ kind: 'note', noteId: 'gone' }, [])).toBeNull()
    expect(settleTarget(open, notes)).toBe(open)
    expect(settleTarget(overview, notes)).toBe(overview)
    const map: NotesTarget = { kind: 'mindmap', mapId: 'daily' }
    expect(settleTarget(map, [])).toBe(map)
    expect(settleTarget(null, [])).toBeNull()
  })
})
