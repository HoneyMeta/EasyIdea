import { describe, expect, it, vi } from 'vitest'

import { DocxOpenRequestQueue, type DocxOpenRequestQueueDeps } from '../DocxOpenRequestQueue'

function createQueue(overrides: Partial<DocxOpenRequestQueueDeps> = {}) {
  const existing = new Set(['C:\\docs\\a.docx', 'C:\\docs\\b.docx', 'C:\\docs\\论文 终稿.docx'])
  const validate = vi.fn((filePath: string): string | null => (existing.has(filePath) ? filePath : null))
  const deps = {
    validate,
    deliver: vi.fn<DocxOpenRequestQueueDeps['deliver']>(() => true),
    reveal: vi.fn(),
    platform: 'win32' as const,
    ...overrides
  }
  return { queue: new DocxOpenRequestQueue(deps), deps, validate }
}

describe('DocxOpenRequestQueue', () => {
  it('queues requests that arrive before the renderer is ready and hands them over on consume', () => {
    const { queue, deps } = createQueue()

    expect(queue.enqueue(['C:\\docs\\a.docx'])).toEqual(['C:\\docs\\a.docx'])
    expect(queue.enqueue(['C:\\docs\\论文 终稿.docx'])).toEqual(['C:\\docs\\论文 终稿.docx'])
    expect(deps.deliver).not.toHaveBeenCalled()
    expect(queue.pendingPaths).toEqual(['C:\\docs\\a.docx', 'C:\\docs\\论文 终稿.docx'])

    expect(queue.consume(7)).toEqual(['C:\\docs\\a.docx', 'C:\\docs\\论文 终稿.docx'])
    expect(queue.pendingPaths).toEqual([])
    expect(queue.isRendererReady).toBe(true)
    // consume hands the files over itself; they are not pushed a second time
    expect(deps.deliver).not.toHaveBeenCalled()
  })

  it('pushes new requests straight to a ready renderer', () => {
    const { queue, deps } = createQueue()
    expect(queue.consume(3)).toEqual([])

    queue.enqueue(['C:\\docs\\b.docx'])
    expect(deps.deliver).toHaveBeenCalledWith(3, ['C:\\docs\\b.docx'])
    expect(queue.pendingPaths).toEqual([])
  })

  it('drops missing files, non-docx paths and case-insensitive duplicates of queued files', () => {
    const { queue, validate } = createQueue()
    expect(queue.enqueue(['C:\\docs\\missing.docx', 'C:\\docs\\a.docx'])).toEqual(['C:\\docs\\a.docx'])
    validate.mockImplementation((filePath: string) => filePath)
    expect(queue.enqueue(['c:\\DOCS\\A.docx'])).toEqual([])
    expect(queue.pendingPaths).toEqual(['C:\\docs\\a.docx'])
  })

  it('reveals the main window only when there is something to show', () => {
    const { queue, deps } = createQueue()
    queue.enqueue(['C:\\docs\\missing.docx'])
    expect(deps.reveal).not.toHaveBeenCalled()
    expect(queue.consume(1)).toEqual([])
    expect(deps.reveal).not.toHaveBeenCalled()

    queue.enqueue(['C:\\docs\\a.docx'])
    expect(deps.reveal).toHaveBeenCalledTimes(1)
  })

  it('queues again after the renderer detaches (reload, crash, handler unmounted)', () => {
    const { queue, deps } = createQueue()
    queue.consume(5)
    queue.detach(5)
    expect(queue.isRendererReady).toBe(false)

    queue.enqueue(['C:\\docs\\a.docx'])
    expect(deps.deliver).not.toHaveBeenCalled()
    expect(queue.consume(6)).toEqual(['C:\\docs\\a.docx'])
  })

  it('ignores a detach from a renderer that is no longer the target', () => {
    const { queue, deps } = createQueue()
    queue.consume(5)
    queue.consume(9)
    queue.detach(5)
    queue.enqueue(['C:\\docs\\a.docx'])
    expect(deps.deliver).toHaveBeenCalledWith(9, ['C:\\docs\\a.docx'])
  })

  it('keeps the files when delivery fails and waits for the next consume', () => {
    const { queue, deps } = createQueue({ deliver: vi.fn(() => false) })
    queue.consume(2)
    queue.enqueue(['C:\\docs\\a.docx'])

    expect(deps.deliver).toHaveBeenCalledTimes(1)
    expect(queue.isRendererReady).toBe(false)
    expect(queue.pendingPaths).toEqual(['C:\\docs\\a.docx'])

    queue.enqueue(['C:\\docs\\b.docx'])
    expect(deps.deliver).toHaveBeenCalledTimes(1)
    expect(queue.consume(4)).toEqual(['C:\\docs\\a.docx', 'C:\\docs\\b.docx'])
  })
})
