/** FileManager and TokenService: attachments in the file store, and token estimates. */
import type { FileMetadata } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Imported once up front: loading FileManager pulls in a large module graph, which under a full
// parallel run can take longer than a single test's timeout.
import FileManager from '../FileManager'
import { estimateMessagesUsage, estimateTextTokens, estimateUserPromptUsage } from '../TokenService'

const rows = vi.hoisted(() => new Map<string, any>())
const blocks = vi.hoisted(() => ({ entities: {} as Record<string, any> }))

vi.mock('@renderer/databases', () => ({
  default: {
    files: {
      get: async (id: string) => (rows.has(id) ? { ...rows.get(id) } : undefined),
      add: async (row: any) => void rows.set(row.id, row),
      update: async (id: string, row: any) => void rows.set(id, { ...rows.get(id), ...row }),
      delete: async (id: string) => void rows.delete(id)
    }
  }
}))
vi.mock('@renderer/store', () => ({
  default: {
    getState: () => ({
      runtime: { filesPath: '/data/Files' },
      messageBlocks: { ids: Object.keys(blocks.entities), entities: blocks.entities }
    })
  }
}))
vi.mock('@renderer/i18n', () => ({ default: { t: (key: string) => key.split('.').pop() } }))

const fileApi = { upload: vi.fn(), delete: vi.fn(), read: vi.fn() }

beforeEach(() => {
  rows.clear()
  vi.clearAllMocks()
  vi.stubGlobal('api', { file: fileApi })
})

const file = (extra: Partial<FileMetadata>) => ({ id: 'f1', ext: '.txt', count: 1, ...extra }) as FileMetadata

describe('FileManager', () => {
  it('records uploads and counts repeated ones', async () => {
    fileApi.upload.mockImplementation(async (sent: FileMetadata) => ({ ...sent, id: `stored-${sent.id}` }))

    const [first] = await FileManager.uploadFiles([file({ id: 'a' })])
    expect(first.id).toBe('stored-a')
    await FileManager.uploadFiles([file({ id: 'a' })])
    expect(rows.get('stored-a').count).toBe(2)
  })

  it('deletes the stored file only when its last user goes, or when forced', async () => {
    rows.set('f1', file({ count: 2 }))

    await FileManager.deleteFile('f1')
    expect(rows.get('f1')).toMatchObject({ count: 1, path: '/data/Files/f1.txt' })
    expect(fileApi.delete).not.toHaveBeenCalled()

    await FileManager.deleteFile('f1')
    expect(rows.has('f1')).toBe(false)
    expect(fileApi.delete).toHaveBeenCalledWith('f1.txt')

    rows.set('f2', file({ id: 'f2', count: 5 }))
    await FileManager.deleteFile('f2', true)
    expect(rows.has('f2')).toBe(false)
  })

  it('opens the folder of scripts instead of the script', async () => {
    expect(FileManager.getSafePath(file({ ext: '.pdf', path: '/docs/a.pdf' }))).toBe('/docs/a.pdf')
    for (const ext of ['.sh', '.bat', '.cmd', '.ps1', '.vbs', '.reg']) {
      expect(FileManager.getSafePath(file({ ext, path: `/scripts/x${ext}` }))).toBe('/scripts')
    }
  })

  it.each([
    [{ origin_name: 'pasted_text.txt', ext: '.txt' }, '2026-01-02 pasted_text.txt'],
    [{ origin_name: 'temp_file_image_3.png', ext: '.png' }, '2026-01-02 pasted_image.png'],
    [{ origin_name: 'temp_file_3.png', ext: '.png' }, 'temp_file_3.png'],
    [{ origin_name: 'paper.pdf', ext: '.pdf' }, 'paper.pdf'],
    [{ origin_name: '' }, '']
  ])('names %j as %j', async (extra, shown) => {
    expect(FileManager.formatFileName(file({ created_at: '2026-01-02T10:00:00Z', ...extra }))).toBe(shown)
  })
})

describe('TokenService', () => {
  const message = (id: string, role: string, blockIds: string[], extra: object = {}) =>
    ({ id, role, blocks: blockIds, assistantId: 'a', topicId: 't', status: 'success', createdAt: '', ...extra }) as any

  beforeEach(() => {
    blocks.entities = {
      text: { id: 'text', type: 'main_text', content: 'hello there' },
      think: { id: 'think', type: 'thinking', content: 'pondering' },
      doc: { id: 'doc', type: 'file', file: { id: 'd', ext: '.md', type: 'text', size: 10 } },
      pic: { id: 'pic', type: 'file', file: { id: 'p', ext: '.png', type: 'image', size: 2000 } }
    }
    fileApi.read.mockResolvedValue('attached notes')
  })

  it('counts typed text and images, with images adding to the total only', async () => {
    const text = estimateTextTokens('a short prompt')
    const usage = await estimateUserPromptUsage({
      content: 'a short prompt',
      files: [{ type: 'image', size: 1000 } as any]
    })
    expect(usage).toEqual({ prompt_tokens: text, completion_tokens: text, total_tokens: text + 10 - 7 })
    expect(await estimateUserPromptUsage({})).toEqual({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 })
  })

  it('estimates an exchange from the context and the reply, reusing reported usage', async () => {
    const assistant = { id: 'a', prompt: 'Be brief.', settings: { contextCount: 10 } } as any
    const conversation = [
      message('u1', 'user', ['text', 'doc']),
      message('a1', 'assistant', ['text'], { usage: { total_tokens: 40, completion_tokens: 15 } }),
      message('u2', 'user', ['text'], { usage: { total_tokens: 25, completion_tokens: 2 } }),
      message('a2', 'assistant', ['text', 'think'])
    ]
    const usage = await estimateMessagesUsage({ assistant, messages: conversation })

    const prompt = estimateTextTokens('Be brief.' + ['hello there', 'attached notes'].join('\n')) + 15 + 25
    const completion = estimateTextTokens('hello there pondering')
    expect(usage).toEqual({ prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion })
    expect(conversation).toHaveLength(4)
    expect(fileApi.read).toHaveBeenCalledWith('d.md', true)
  })
})
