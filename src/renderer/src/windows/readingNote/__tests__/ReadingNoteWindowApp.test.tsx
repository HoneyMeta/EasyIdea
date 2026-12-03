import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const notes = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => key } }))
vi.mock('@renderer/databases', () => ({ db: { projects: { get: vi.fn(async () => undefined) } } }))
vi.mock('@renderer/components/Notes/AffineNoteEditor', () => ({ default: () => <div data-testid="note-editor" /> }))
vi.mock('@renderer/services/ReadingNotesService', () => ({
  ReadingNotesService: notes,
  serializeReadingNoteAffineSnapshot: vi.fn()
}))
vi.mock('@renderer/services/NoteAssetStorageService', () => ({ buildReadingNoteAssetDirectory: () => '' }))
vi.mock('../../shared/WindowShell', () => ({
  WindowShell: ({ children }: { children?: ReactNode }) => <>{children}</>
}))
// runs the query once per dependency change, like Dexie's hook: the default value until the query resolves
vi.mock('dexie-react-hooks', async () => {
  const React = await import('react')
  return {
    useLiveQuery: (querier: () => unknown, deps: unknown[] = [], initial?: unknown) => {
      const [value, setValue] = React.useState(initial)
      React.useEffect(() => {
        let live = true
        void Promise.resolve(querier()).then((result) => live && setValue(() => result))
        return () => {
          live = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps)
      return value
    }
  }
})

import ReadingNoteWindowApp from '../ReadingNoteWindowApp'

beforeEach(() => {
  notes.get.mockReset()
  window.history.replaceState({}, '', '/?noteId=note-1')
})
afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
})

describe('reading-note window', () => {
  it('says the note is not found when it does not exist, instead of loading for ever', async () => {
    notes.get.mockResolvedValue(undefined)
    render(<ReadingNoteWindowApp />)
    expect(await screen.findByText('readingNote.notFound')).toBeTruthy()
    expect(screen.queryByText('readingNote.loading')).toBeNull()
  })

  it('opens the editor for a note that exists', async () => {
    notes.get.mockResolvedValue({ id: 'note-1', title: 'A note', markdown: '# A', projectId: 'p1' })
    render(<ReadingNoteWindowApp />)
    expect(await screen.findByTestId('note-editor')).toBeTruthy()
  })

  it('says the note is not found when it was deleted', async () => {
    notes.get.mockResolvedValue({ id: 'note-1', title: 'A note', markdown: '', deletedAt: 1 })
    render(<ReadingNoteWindowApp />)
    expect(await screen.findByText('readingNote.notFound')).toBeTruthy()
  })
})
