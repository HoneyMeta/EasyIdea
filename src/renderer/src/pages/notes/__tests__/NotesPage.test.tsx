/**
 * My Notes as the user meets it: the tree of global / project / reference notes, opening and editing a
 * note (written back to the same row), creating and deleting notes, the overall note of a reference
 * and the AI panel. Dexie, the note service, the editor and the chat panel are in-memory stand-ins.
 */
import type { ReadingNote } from '@renderer/types/readingNote'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { message, Modal } from 'antd'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const data = vi.hoisted(() => ({
  version: 0,
  listeners: new Set<() => void>(),
  projects: [] as Array<{ id: string; name: string; dataPath: string }>,
  references: [] as Array<{ id: string; projectId: string; title: string }>,
  notes: [] as ReadingNote[],
  changed() {
    this.version += 1
    for (const listener of this.listeners) listener()
  }
}))

const service = vi.hoisted(() => ({
  list: vi.fn(async () => data.notes.filter((note) => !note.deletedAt)),
  create: vi.fn(async (input: Partial<ReadingNote>) => {
    const note = {
      id: `new-${data.notes.length + 1}`,
      title: input.title ?? '',
      markdown: input.markdown ?? '',
      scope: input.scope,
      projectId: input.projectId,
      blockLinksJson: '[]',
      affineSnapshotJson: '',
      source: 'user',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z'
    } as ReadingNote
    data.notes.push(note)
    data.changed()
    return note
  }),
  update: vi.fn(async (id: string, patch: Partial<ReadingNote>) => {
    const note = data.notes.find((entry) => entry.id === id)
    if (note) Object.assign(note, patch)
    data.changed()
    return note ?? null
  }),
  delete: vi.fn(async (id: string) => {
    const note = data.notes.find((entry) => entry.id === id)
    if (note) note.deletedAt = '2026-12-02T00:00:00.000Z'
    data.changed()
    return Boolean(note)
  })
}))

const chat = vi.hoisted(() => ({ props: {} as Record<string, any>, appendToInput: vi.fn() }))

// the mind maps: two maps, a stand-in for the map editor and the map's outline for the AI panel
const mindMaps = vi.hoisted(() => ({
  maps: [
    { id: 'daily', kind: 'daily', title: '', createdAt: 1, updatedAt: 1 },
    { id: 'm2', kind: 'user', title: 'Thesis plan', createdAt: 2, updatedAt: 2 }
  ],
  ensureDailyMap: vi.fn(async () => undefined)
}))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join(',')})` : key),
    i18n: { language: 'en-US' }
  })
}))
vi.mock('@renderer/databases', () => ({
  db: {
    projects: { toArray: async () => [...data.projects] },
    references: { toArray: async () => [...data.references] }
  }
}))
vi.mock('@renderer/services/ReadingNotesService', () => ({
  ReadingNotesService: service,
  parseReadingNoteBlockLinks: (note: ReadingNote) => JSON.parse(note.blockLinksJson || '[]')
}))
vi.mock('@renderer/components/Notes/readingNoteMarkdown', () => ({
  renderReadingNoteMarkdownHtml: (markdown: string) => `<p>${markdown}</p>`
}))
// the editor: its markdown in a text box, plus the two actions the page wires up
vi.mock('@renderer/components/Notes/AffineNoteEditor', () => ({
  default: (props: Record<string, any>) => (
    <div data-testid="editor" data-note={props.noteId} data-images={props.imageAssetDirectory}>
      <textarea
        aria-label="note text"
        defaultValue={props.markdown}
        onChange={(event) => props.onChange(event.target.value, `snapshot:${event.target.value}`)}
      />
      <button type="button" onClick={() => props.onSelectionMenuAction('add-to-chat', ' picked text ')}>
        add selection
      </button>
      {(props.blockLinks ?? []).map((link: { blockId: string }) => (
        <button key={link.blockId} type="button" onClick={() => props.onNavigateBlock(link)}>
          source {link.blockId}
        </button>
      ))}
    </div>
  )
}))
vi.mock('@renderer/pages/project/shared/ModuleChatPanel', async () => {
  const React = await import('react')
  return {
    MODULE_CHAT_COLLAPSED_WIDTH: 44,
    default: React.forwardRef((props: Record<string, any>, ref) => {
      chat.props = props
      React.useImperativeHandle(ref, () => ({ appendToInput: chat.appendToInput }))
      return <aside data-testid="chat" data-scope={props.sessionScopeKey} data-project={props.projectId} />
    })
  }
})
// Dexie's hook: the default value until the query answers, and a fresh answer after every change
vi.mock('dexie-react-hooks', async () => {
  const React = await import('react')
  return {
    useLiveQuery: (querier: () => unknown, deps: unknown[] = [], initial?: unknown) => {
      const [value, setValue] = React.useState(initial)
      const version = React.useSyncExternalStore(
        (listener) => {
          data.listeners.add(listener)
          return () => data.listeners.delete(listener)
        },
        () => data.version
      )
      React.useEffect(() => {
        let live = true
        void Promise.resolve(querier()).then((result) => live && setValue(() => result))
        return () => {
          live = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [version, ...deps])
      return value
    }
  }
})

vi.mock('../mindmap/useMindMapData', () => ({ useMindMaps: () => mindMaps.maps }))
vi.mock('../mindmap/MindMapWorkspace', () => ({
  default: (props: Record<string, any>) => (
    <div
      data-testid="mindmap"
      data-map={props.map.id}
      data-title={props.title}
      data-focus={props.focusRequest?.nodeId ?? ''}
    />
  )
}))
vi.mock('../mindmap/mindMapContext', () => ({
  mindMapContextPrompt: async (mapId: string, title: string) => `outline of ${mapId}: ${title}`
}))
vi.mock('@renderer/services/mindMap/store', () => ({
  ensureDailyMap: mindMaps.ensureDailyMap,
  createMindMap: vi.fn(),
  renameMindMap: vi.fn(),
  deleteMindMap: vi.fn(async () => true)
}))

import NotesPage from '../NotesPage'

const note = (id: string, extra: Partial<ReadingNote>): ReadingNote => ({
  id,
  scope: 'global',
  title: `Note ${id}`,
  markdown: `text ${id}`,
  affineSnapshotJson: '',
  blockLinksJson: '[]',
  source: 'user',
  createdAt: '2026-11-01T08:00:00.000Z',
  updatedAt: '2026-11-02T09:30:00.000Z',
  ...extra
})

const excerpt = {
  referenceId: 'r1',
  blockId: 'b7',
  pageNumber: 2,
  rects: [],
  text: 'Voronoi cells',
  sectionTitle: 'Method'
}

function seed() {
  data.projects = [
    { id: 'p1', name: 'Casting defects', dataPath: 'D:/Projects/casting' },
    { id: 'p2', name: 'Empty project', dataPath: 'D:/Projects/empty' }
  ]
  data.references = [
    { id: 'r1', projectId: 'p1', title: 'Voronoi paper' },
    { id: 'r2', projectId: 'p1', title: 'Paper without notes' }
  ]
  data.notes = [
    note('g1', { title: 'Global idea' }),
    note('pn', { scope: 'project', projectId: 'p1', title: 'Method comparison' }),
    note('rn', {
      scope: 'reference',
      projectId: 'p1',
      referenceId: 'r1',
      title: 'Crack shapes',
      markdown: 'tessellation',
      blockLinksJson: JSON.stringify([excerpt])
    })
  ]
}

function Where() {
  const location = useLocation()
  return (
    <output data-testid="where" data-search={location.search}>
      {location.pathname}
    </output>
  )
}

function renderPage(children?: ReactNode, entry = '/notes') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <NotesPage />
      <Where />
      {children}
    </MemoryRouter>
  )
}

const tree = () => screen.getByText('notesPage.myNotes', { selector: 'strong' }).closest('aside') as HTMLElement
const editorTitle = () => document.querySelector('#notes-page main section > div:first-child') as HTMLElement

let confirm: { onOk?: () => unknown; title?: unknown } | null
beforeEach(() => {
  seed()
  confirm = null
  vi.spyOn(Modal, 'confirm').mockImplementation((config) => {
    confirm = config as typeof confirm
    return { destroy: vi.fn(), update: vi.fn() } as any
  })
  vi.spyOn(message, 'success').mockImplementation((() => undefined) as any)
  vi.spyOn(message, 'error').mockImplementation((() => undefined) as any)
  vi.spyOn(message, 'warning').mockImplementation((() => undefined) as any)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  service.update.mockClear()
  service.create.mockClear()
  service.delete.mockClear()
  chat.appendToInput.mockClear()
})

describe('My Notes page', () => {
  it('lists global notes, project notes and reference notes under their project and reference', async () => {
    renderPage()
    const panel = within(tree())
    expect(await panel.findByText('Global idea')).toBeTruthy()
    expect(panel.getByText('notesPage.notesCount(3)')).toBeTruthy()
    expect(panel.getByText('Casting defects')).toBeTruthy()
    expect(panel.getByText('Method comparison')).toBeTruthy()
    expect(panel.getByText('Voronoi paper')).toBeTruthy()
    expect(panel.getByText('notesPage.overallNote')).toBeTruthy()
    expect(panel.getByText('Crack shapes')).toBeTruthy()
    // a reference without notes and a project without any are not listed
    expect(panel.queryByText('Paper without notes')).toBeNull()
    expect(panel.queryByText('Empty project')).toBeNull()

    // closing a group hides its notes
    fireEvent.click(panel.getByText('notesPage.groupGlobal'))
    expect(panel.queryByText('Global idea')).toBeNull()
  })

  it('opens the first note at once and another note on click, with its scope in the header', async () => {
    renderPage()
    await waitFor(() => expect(screen.getByTestId('editor').dataset.note).toBe('g1'))
    expect(editorTitle().textContent).toContain('Global idea')
    expect(editorTitle().textContent).toContain('notesPage.scopeGlobal')

    fireEvent.click(within(tree()).getByText('Method comparison'))
    await waitFor(() => expect(screen.getByTestId('editor').dataset.note).toBe('pn'))
    expect(editorTitle().textContent).toContain('notesPage.scopeProject')
    // images of a project note go into the project's folder
    expect(screen.getByTestId('editor').dataset.images).toBe('D:/Projects/casting/notes/assets/pn')
  })

  it('writes edits back to the same note after a pause in typing', async () => {
    renderPage()
    const box = await screen.findByLabelText('note text')
    fireEvent.change(box, { target: { value: 'text g1, edited' } })
    expect(service.update).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(service.update).toHaveBeenCalledWith('g1', {
        markdown: 'text g1, edited',
        affineSnapshotJson: 'snapshot:text g1, edited',
        source: 'user'
      })
    )
    expect(data.notes.find((entry) => entry.id === 'g1')?.markdown).toBe('text g1, edited')
  })

  it('does not write when only line endings or outer blanks changed', async () => {
    renderPage()
    fireEvent.change(await screen.findByLabelText('note text'), { target: { value: 'text g1\r\n\n' } })
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(service.update).not.toHaveBeenCalled()
  })

  it('writes a waiting edit at once when another note is edited', async () => {
    renderPage()
    fireEvent.change(await screen.findByLabelText('note text'), { target: { value: 'first edit' } })
    fireEvent.click(within(tree()).getByText('Method comparison'))
    await waitFor(() => expect(screen.getByTestId('editor').dataset.note).toBe('pn'))
    fireEvent.change(screen.getByLabelText('note text'), { target: { value: 'second edit' } })

    expect(service.update).toHaveBeenCalledWith('g1', expect.objectContaining({ markdown: 'first edit' }))
    await waitFor(() =>
      expect(service.update).toHaveBeenCalledWith('pn', expect.objectContaining({ markdown: 'second edit' }))
    )
  })

  it('creates a global note from the empty page and opens it', async () => {
    data.notes = []
    renderPage()
    fireEvent.click(await screen.findByText('notesPage.createGlobalNote'))
    await waitFor(() =>
      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'global', title: 'notesPage.newGlobalNote', markdown: '', source: 'user' })
      )
    )
    await waitFor(() => expect(screen.getByTestId('editor').dataset.note).toBe('new-1'))
    expect(message.success).toHaveBeenCalledWith('notesPage.createNoteSuccess')
  })

  it('creates a project note from the New menu', async () => {
    renderPage()
    fireEvent.click(await within(tree()).findByText('notesPage.create'))
    fireEvent.mouseEnter(await screen.findByText('notesPage.menuProjectNote'))
    fireEvent.click(await screen.findByText('Empty project'))
    await waitFor(() =>
      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'project', projectId: 'p2', title: 'notesPage.newProjectNote' })
      )
    )
  })

  it('deletes the selected notes after confirming', async () => {
    renderPage()
    const panel = within(tree())
    fireEvent.click(await panel.findByText('Global idea'))
    fireEvent.click(panel.getByText('Method comparison'), { ctrlKey: true })
    await waitFor(() => expect(editorTitle().textContent).toContain('notesPage.selectedNotesCount(2)'))

    fireEvent.contextMenu(panel.getByText('Method comparison'))
    fireEvent.click(await screen.findByText('notesPage.deleteNotesContextLabel(2)'))
    expect(confirm?.title).toBe('notesPage.deleteNotesConfirmTitle(2)')
    await act(async () => {
      await confirm?.onOk?.()
    })

    expect(service.delete.mock.calls.map(([id]) => id).sort()).toEqual(['g1', 'pn'])
    expect(message.success).toHaveBeenCalledWith('notesPage.deletedNotesCount(2)')
    await waitFor(() => expect(panel.queryByText('Global idea')).toBeNull())
    // the remaining note opens
    await waitFor(() => expect(screen.getByTestId('editor').dataset.note).toBe('rn'))
  })

  it('shows a reference’s overall note, whose excerpts open the reference reader', async () => {
    renderPage()
    fireEvent.click(await within(tree()).findByText('notesPage.overallNote'))
    expect(await screen.findByText('1. Crack shapes')).toBeTruthy()
    expect(editorTitle().textContent).toContain('notesPage.referenceOverallTitle(Voronoi paper)')
    expect(screen.queryByTestId('editor')).toBeNull()
    expect(chat.props.sessionScopeKey).toBe('notes:reference-overview:r1')

    fireEvent.click(screen.getByText('notesPage.sourceFragment 1 · P2 · Method'))
    expect(screen.getByTestId('where').textContent).toBe('/project/p1/references/view/r1')
  })

  it('works with the AI panel on the open note', async () => {
    renderPage()
    await waitFor(() => expect(screen.getByTestId('chat').dataset.scope).toBe('notes:note:g1'))
    expect(chat.props.moduleType).toBe('references')
    expect(chat.props.projectId).toBe('p1')
    expect(chat.props.quickPhrases.map((phrase: { label: string }) => phrase.label)).toEqual([
      'notesPage.quickOrganizeLabel',
      'notesPage.quickExtractLabel',
      'notesPage.quickReviewLabel'
    ])
    expect(chat.props.contextPromptBuilder()).toContain('- notesPage.context.noteId: g1')

    fireEvent.click(screen.getByText('add selection'))
    expect(chat.appendToInput).toHaveBeenCalledWith('\n\nnotesPage.noteFragmentPrefix\npicked text')
  })
})

describe('Mind maps on My Notes', () => {
  it('lists the daily map and the user maps above the notes, and opens a map with its own AI conversation', async () => {
    renderPage()
    const panel = within(tree())
    const group = await panel.findByTestId('mindmap-group')
    const globalGroup = panel.getByText('notesPage.groupGlobal')
    expect(group.compareDocumentPosition(globalGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(group).getByText('mindMap.daily.title')).toBeTruthy()
    expect(within(group).getByText('Thesis plan')).toBeTruthy()
    expect(mindMaps.ensureDailyMap).toHaveBeenCalled()

    fireEvent.click(within(group).getByText('mindMap.daily.title'))
    await waitFor(() => expect(screen.getByTestId('mindmap').dataset.map).toBe('daily'))
    expect(screen.queryByTestId('editor')).toBeNull()
    expect(editorTitle().textContent).toContain('mindMap.daily.title')
    expect(chat.props.sessionScopeKey).toBe('notes:mindmap:daily')
    expect(chat.props.selectedContextTitle).toBe('mindMap.context.current')
    expect(chat.props.emptyState).toMatchObject({ badge: 'mindMap.chatEmpty.badge', title: 'mindMap.chatEmpty.title' })
    expect(await chat.props.contextPromptBuilder()).toBe('outline of daily: mindMap.daily.title')
    expect(chat.props.quickPhrases.map((phrase: { label: string }) => phrase.label)).toEqual([
      'mindMap.quick.studyPathLabel',
      'mindMap.quick.summaryLabel',
      'mindMap.quick.gapsLabel'
    ])

    // back to a note
    fireEvent.click(within(tree()).getByText('Method comparison'))
    await waitFor(() => expect(screen.getByTestId('editor').dataset.note).toBe('pn'))
    expect(chat.props.emptyState).toMatchObject({
      badge: 'notesPage.chatEmpty.badge',
      title: 'notesPage.chatEmpty.titleOpen'
    })
  })

  it('opens the map node a notice links to, then clears the address', async () => {
    renderPage(undefined, '/notes?mindmap=daily&node=n7')
    const map = await screen.findByTestId('mindmap')
    expect(map.dataset.map).toBe('daily')
    expect(map.dataset.focus).toBe('n7')
    await waitFor(() => expect(screen.getByTestId('where').dataset.search).toBe(''))
    expect(screen.queryByTestId('editor')).toBeNull()
  })

  it('opens the note a link names', async () => {
    renderPage(undefined, '/notes?note=rn')
    await waitFor(() => expect(screen.getByTestId('editor').dataset.note).toBe('rn'))
  })

  it('falls back to the daily map when the open map is gone', async () => {
    renderPage(undefined, '/notes?mindmap=deleted')
    await waitFor(() => expect(screen.getByTestId('mindmap').dataset.map).toBe('daily'))
  })
})
