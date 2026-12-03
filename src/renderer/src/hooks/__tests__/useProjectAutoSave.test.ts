import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useProjectAutoSave } from '../useProjectAutoSave'

const records = vi.hoisted(() => ({ project: undefined as { id: string; dataPath: string } | undefined }))
const exportProjectData = vi.hoisted(() => vi.fn<(projectId: string) => Promise<void>>(async () => undefined))
const logError = vi.hoisted(() => vi.fn())

// every live query of the hook sees the project record (the other ones only serve as change signals)
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => records.project }))
vi.mock('@renderer/databases', () => ({ db: { projects: { get: vi.fn(async () => records.project) } } }))
vi.mock('@renderer/services/ProjectExportService', () => ({ exportProjectData }))
vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ error: logError, info: vi.fn(), warn: vi.fn(), debug: vi.fn() }) }
}))

afterEach(() => {
  vi.clearAllMocks()
  records.project = undefined
})

describe('useProjectAutoSave', () => {
  it('backs the project up when its page closes', async () => {
    records.project = { id: 'p1', dataPath: 'F:/projects/p1' }
    const { unmount } = renderHook(() => useProjectAutoSave('p1'))

    unmount()

    await waitFor(() => expect(exportProjectData).toHaveBeenCalledWith('p1'))
  })

  it('does not try to back up a project that was just deleted', async () => {
    records.project = { id: 'p1', dataPath: 'F:/projects/p1' }
    const { rerender, unmount } = renderHook(() => useProjectAutoSave('p1'))

    records.project = undefined // deleted from the projects page while its tab was still open
    rerender()
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(exportProjectData).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })
})
