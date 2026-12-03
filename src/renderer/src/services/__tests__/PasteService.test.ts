import type { FileMetadata } from '@renderer/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { handleChatPaste, type PasteTarget } from '../PasteService'

vi.mock('@renderer/utils', () => ({
  getFileExtension: (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase(),
  isSupportedFile: async (path: string, exts: Set<string>) => exts.has(path.slice(path.lastIndexOf('.')))
}))

const fileApi = {
  createTempFile: vi.fn(async (name: string) => `/tmp/${name}`),
  write: vi.fn<(path: string, content: unknown) => Promise<undefined>>(async () => undefined),
  get: vi.fn(async (path: string) => ({ id: path, path }) as unknown as FileMetadata),
  getPathForFile: vi.fn<(file: File) => string>(() => '')
}
const toast = { info: vi.fn(), error: vi.fn() }

/** A pasted image without a path; jsdom's File has no arrayBuffer. */
const image = (name: string) =>
  Object.assign(new File(['1'], name, { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) })

function pasteEvent(content: { text?: string; files?: File[] }) {
  const event = {
    clipboardData: { getData: () => content.text ?? '', files: content.files ?? [] },
    preventDefault: vi.fn()
  }
  return event as unknown as ClipboardEvent & { preventDefault: ReturnType<typeof vi.fn> }
}

function target(overrides: Partial<PasteTarget> = {}) {
  let files: FileMetadata[] = []
  const options: PasteTarget = {
    accepts: ['.png', '.txt'],
    addFiles: (update) => {
      files = update(files)
    },
    longTextAsFile: true,
    longTextThreshold: 10,
    afterLongText: vi.fn(),
    translate: (key) => key,
    ...overrides
  }
  return { options, files: () => files.map((file) => file.path) }
}

beforeEach(() => {
  vi.clearAllMocks()
  fileApi.getPathForFile.mockImplementation(() => '')
  vi.stubGlobal('api', { file: fileApi })
  vi.stubGlobal('toast', toast)
})

describe('handleChatPaste', () => {
  it('leaves short text to the input', async () => {
    const event = pasteEvent({ text: 'short' })
    const { options, files } = target()
    expect(await handleChatPaste(event, options)).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(files()).toEqual([])
  })

  it('turns long text into a text attachment when enabled', async () => {
    const event = pasteEvent({ text: 'a much longer text' })
    const { options, files } = target()
    expect(await handleChatPaste(event, options)).toBe(true)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(fileApi.createTempFile).toHaveBeenCalledWith('pasted_text.txt')
    expect(fileApi.write).toHaveBeenCalledWith('/tmp/pasted_text.txt', 'a much longer text')
    expect(files()).toEqual(['/tmp/pasted_text.txt'])
    expect(options.afterLongText).toHaveBeenCalledTimes(1)
  })

  it('keeps long text as text when the option is off', async () => {
    const { options } = target({ longTextAsFile: false })
    expect(await handleChatPaste(pasteEvent({ text: 'a much longer text' }), options)).toBe(false)
  })

  it('attaches files from disk with an accepted type and reports the others', async () => {
    fileApi.getPathForFile.mockImplementation((file: File) => `/disk/${file.name}`)
    const event = pasteEvent({ files: [new File(['x'], 'a.txt'), new File(['y'], 'b.exe'), new File(['z'], 'c.png')] })
    const { options, files } = target()
    expect(await handleChatPaste(event, options)).toBe(true)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(files()).toEqual(['/disk/a.txt', '/disk/c.png'])
    expect(toast.info).toHaveBeenCalledWith('chat.input.file_not_supported')
  })

  it('saves pasted image data to a temporary file and takes only the first image', async () => {
    const images = [image('shot.png'), image('two.png')]
    const { options, files } = target()
    expect(await handleChatPaste(pasteEvent({ files: images }), options)).toBe(true)
    expect(fileApi.createTempFile).toHaveBeenCalledTimes(1)
    expect(fileApi.write.mock.calls[0][1]).toBeInstanceOf(Uint8Array)
    expect(files()).toEqual(['/tmp/shot.png'])
  })

  it('rejects image data of a type the chat does not accept', async () => {
    const { options, files } = target({ accepts: ['.txt'] })
    await handleChatPaste(pasteEvent({ files: [image('shot.png')] }), options)
    expect(files()).toEqual([])
    expect(toast.info).toHaveBeenCalledWith('chat.input.file_not_supported')
  })

  it('shows an error when attaching fails, and still takes the paste over', async () => {
    fileApi.createTempFile.mockRejectedValueOnce(new Error('disk full'))
    const { options } = target()
    const event = pasteEvent({ files: [image('shot.png')] })
    expect(await handleChatPaste(event, options)).toBe(true)
    expect(toast.error).toHaveBeenCalledWith('chat.input.file_error')
  })

  it('lets the input handle a paste with neither text nor files', async () => {
    const { options } = target()
    expect(await handleChatPaste(pasteEvent({}), options)).toBe(false)
  })
})
