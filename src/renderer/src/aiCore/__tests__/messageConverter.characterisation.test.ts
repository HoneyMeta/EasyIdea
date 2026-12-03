/**
 * Characterisation of the message conversion ConversationService relies on: EasyIdea messages (text,
 * thinking, image and file blocks) to AI SDK model messages, with the real file handling and model
 * capability checks and a faked preload bridge. Recorded on the code inherited from the fork.
 */
import type { Message, Model, Provider } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types/file'
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Blocks = { text?: string; files?: any[]; images?: any[]; thinking?: any[] }

const h = vi.hoisted(() => ({
  blocks: new Map<string, Blocks>(),
  providers: {} as Record<string, Provider>,
  bridge: [] as unknown[],
  remote: { status: 'none' as string, purpose: 'assistants' }
}))

vi.mock('@renderer/utils/messageUtils/find', () => ({
  getMainTextContent: (message: Message) => h.blocks.get(message.id)?.text ?? '',
  findFileBlocks: (message: Message) => h.blocks.get(message.id)?.files ?? [],
  findImageBlocks: (message: Message) => h.blocks.get(message.id)?.images ?? [],
  findThinkingBlocks: (message: Message) => h.blocks.get(message.id)?.thinking ?? []
}))
vi.mock('@renderer/services/AssistantService', () => ({
  getProviderByModel: (model: Model) => h.providers[model.provider]
}))
vi.mock('@renderer/store', () => ({
  default: {
    getState: () => ({ llm: { providers: Object.values(h.providers) } }),
    dispatch: vi.fn(),
    subscribe: vi.fn()
  }
}))

import { convertMessagesToSdkMessages } from '../prepareParams'

const provider = (id: string, type: string): Provider =>
  ({ id, type, name: id, apiKey: 'k', apiHost: `https://${id}.test`, models: [] }) as unknown as Provider

const model = (id: string, providerId: string): Model => ({ id, name: id, provider: providerId, group: 'g' })

let count = 0
function message(role: Message['role'], blocks: Blocks): Message {
  const id = `m${++count}`
  h.blocks.set(id, blocks)
  return {
    id,
    role,
    assistantId: 'a',
    topicId: 't',
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'success',
    blocks: []
  } as unknown as Message
}

function file(name: string, type: string, ext: string, size = 1024) {
  return {
    id: `fb-${name}`,
    type: MessageBlockType.FILE,
    status: MessageBlockStatus.SUCCESS,
    messageId: 'x',
    createdAt: '2026-01-01T00:00:00.000Z',
    file: {
      id: `f-${name}`,
      name,
      origin_name: name,
      path: `/files/${name}`,
      size,
      ext,
      type,
      created_at: '',
      count: 1
    }
  }
}

function image(source: { url?: string; file?: { id: string; ext: string; origin_name: string } }) {
  return {
    id: 'ib',
    type: MessageBlockType.IMAGE,
    status: MessageBlockStatus.SUCCESS,
    messageId: 'x',
    createdAt: '',
    ...source
  }
}

const thinking = (content: string) => ({
  id: 'tb',
  type: MessageBlockType.THINKING,
  status: MessageBlockStatus.SUCCESS,
  messageId: 'x',
  createdAt: '',
  content,
  thinking_millsec: 10
})

beforeEach(() => {
  count = 0
  h.blocks.clear()
  h.bridge = []
  h.remote = { status: 'none', purpose: 'assistants' }
  h.providers = {
    openai: provider('openai', 'openai-response'),
    anthropic: provider('anthropic', 'anthropic'),
    gemini: provider('gemini', 'gemini'),
    dashscope: provider('dashscope', 'openai'),
    deepseek: provider('deepseek', 'openai')
  }
  Object.assign(window, {
    api: {
      file: {
        read: vi.fn(async (name: string, extract?: boolean) => {
          h.bridge.push(['read', name, extract ?? false])
          if (name.includes('broken')) throw new Error('unreadable')
          return `  contents of ${name}  `
        }),
        base64Image: vi.fn(async (name: string) => {
          h.bridge.push(['base64Image', name])
          if (name.includes('missing')) throw new Error('gone')
          return { base64: `b64(${name})`, mime: name.endsWith('.jpg') ? 'image/jpg' : 'image/png', data: `data:...` }
        }),
        base64File: vi.fn(async (name: string) => {
          h.bridge.push(['base64File', name])
          return { data: `pdf64(${name})`, mime: 'application/pdf' }
        })
      },
      fileService: {
        retrieve: vi.fn(async (p: Provider, id: string) => {
          h.bridge.push(['retrieve', p.id, id])
          return h.remote.status === 'success'
            ? {
                status: 'success',
                originalFile: { file: { id: 'remote-1', purpose: h.remote.purpose, uri: 'gs://x', filename: 'r.pdf' } }
              }
            : { status: 'none' }
        }),
        upload: vi.fn(async (p: Provider, f: { origin_name: string; purpose?: string }) => {
          h.bridge.push(['upload', p.id, f.origin_name, f.purpose ?? null])
          return { originalFile: { file: { id: 'uploaded-1', filename: `up-${f.origin_name}`, uri: 'gs://y' } } }
        })
      }
    }
  })
})

async function convert(messages: Message[], target: Model) {
  const result = await convertMessagesToSdkMessages(messages, target)
  return { result, bridge: h.bridge }
}

describe('convertMessagesToSdkMessages (recorded)', () => {
  it('plain text conversation with a system message', async () => {
    const messages = [
      message('system', { text: 'be brief' }),
      message('user', { text: 'hello' }),
      message('assistant', { text: '  hi there  ' }),
      message('user', { text: '' }),
      message('assistant', { text: '   ' })
    ]
    expect(await convert(messages, model('deepseek-chat', 'deepseek'))).toMatchSnapshot()
  })

  it('assistant reasoning goes before its text', async () => {
    const messages = [
      message('user', { text: 'q' }),
      message('assistant', { text: 'answer', thinking: [thinking('first'), thinking('second')] })
    ]
    expect(await convert(messages, model('claude-sonnet-4-5', 'anthropic'))).toMatchSnapshot()
  })

  it('images on vision and non-vision models', async () => {
    const images = [
      image({ url: 'data:image/png;base64,QUJD' }),
      image({ url: 'data:image/svg+xml,<svg/>' }),
      image({ url: 'data:;base64,REVG' }),
      image({ url: 'https://img.test/cat.png' }),
      image({ file: { id: 'img1', ext: '.png', origin_name: 'one.png' } }),
      image({ file: { id: 'missing', ext: '.png', origin_name: 'gone.png' } })
    ]
    const build = () => [message('user', { text: 'look', images })]
    expect({
      vision: await convert(build(), model('gpt-4o', 'openai')),
      text: await convert(build(), model('deepseek-chat', 'deepseek'))
    }).toMatchSnapshot()
  })

  it('files by kind and provider', async () => {
    const files = [
      file('notes.txt', FILE_TYPE.TEXT, '.txt'),
      file('broken.txt', FILE_TYPE.TEXT, '.txt'),
      file('paper.pdf', FILE_TYPE.DOCUMENT, '.pdf'),
      file('sheet.xlsx', FILE_TYPE.DOCUMENT, '.xlsx'),
      file('photo.jpg', FILE_TYPE.IMAGE, '.jpg'),
      file('clip.mp4', FILE_TYPE.VIDEO, '.mp4')
    ]
    const results: Record<string, unknown> = {}
    for (const target of [
      model('gpt-4o', 'openai'),
      model('claude-sonnet-4-5', 'anthropic'),
      model('gemini-2.5-pro', 'gemini'),
      model('deepseek-chat', 'deepseek')
    ]) {
      h.bridge = []
      results[target.provider] = await convert([message('user', { text: 'read these', files })], target)
    }
    expect(results).toMatchSnapshot()
  })

  it('files on an assistant message', async () => {
    const files = [file('out.txt', FILE_TYPE.TEXT, '.txt'), file('report.pdf', FILE_TYPE.DOCUMENT, '.pdf')]
    const messages = [message('user', { text: 'q' }), message('assistant', { text: 'see files', files })]
    expect(await convert(messages, model('claude-sonnet-4-5', 'anthropic'))).toMatchSnapshot()
  })

  it('large PDFs: uploaded, too big, or sent by file id', async () => {
    const big = file('big.pdf', FILE_TYPE.DOCUMENT, '.pdf', 40 * 1024 * 1024)
    const results: Record<string, unknown> = {}
    h.bridge = []
    results.anthropicTooBig = await convert(
      [message('user', { text: 'x', files: [big] })],
      model('claude-sonnet-4-5', 'anthropic')
    )
    h.bridge = []
    results.geminiUpload = await convert(
      [message('user', { text: 'x', files: [big] })],
      model('gemini-2.5-pro', 'gemini')
    )
    h.bridge = []
    results.qwenLongUpload = await convert(
      [message('user', { text: 'summarise', files: [file('doc.pdf', FILE_TYPE.DOCUMENT, '.pdf')] })],
      model('qwen-long', 'dashscope')
    )
    h.bridge = []
    h.remote = { status: 'success', purpose: 'file-extract' }
    results.qwenLongKnown = await convert(
      [message('user', { text: '', files: [file('doc.pdf', FILE_TYPE.DOCUMENT, '.pdf')] })],
      model('qwen-long', 'dashscope')
    )
    h.bridge = []
    h.remote = { status: 'success', purpose: 'assistants' }
    results.qwenLongPurposeMismatch = await convert(
      [message('user', { text: 'x', files: [file('doc.pdf', FILE_TYPE.DOCUMENT, '.pdf')] })],
      model('qwen-long', 'dashscope')
    )
    expect(results).toMatchSnapshot()
  })

  it('image editing models get the previous generated image', async () => {
    const generated = image({ url: 'data:image/png;base64,R0VO' })
    const results: Record<string, unknown> = {}
    results.merged = await convert(
      [
        message('user', { text: 'draw a cat' }),
        message('assistant', { images: [generated] }),
        message('user', { text: 'make it blue' })
      ],
      model('gpt-image-1', 'openai')
    )
    h.bridge = []
    results.noPreviousImage = await convert(
      [
        message('user', { text: 'draw' }),
        message('assistant', { text: 'no image' }),
        message('user', { text: 'again' })
      ],
      model('gpt-image-1', 'openai')
    )
    h.bridge = []
    results.noUser = await convert([message('assistant', { images: [generated] })], model('gpt-image-1', 'openai'))
    expect(results).toMatchSnapshot()
  })
})
