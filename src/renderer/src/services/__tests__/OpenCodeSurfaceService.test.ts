import { describe, expect, it } from 'vitest'

import {
  buildOpenCodeSurfaceInternalContextPrompt,
  buildOpenCodeSurfaceMessageContent
} from '../OpenCodeSurfaceService'

describe('OpenCodeSurfaceService', () => {
  it('does not create direct local file parts for remote workspace paths', () => {
    const content = buildOpenCodeSurfaceMessageContent({
      contextItems: [
        {
          id: 'ctx-1',
          label: 'a.py',
          fileName: 'a.py',
          filePath: '/home/easyidea/a.py',
          metadata: {
            remoteWorkspace: true
          }
        }
      ],
      contextTitle: '当前文件',
      prompt: '改成英文'
    })

    expect(content).toBe('改成英文')

    const internalPrompt = buildOpenCodeSurfaceInternalContextPrompt({
      contextItems: [
        {
          id: 'ctx-1',
          label: 'a.py',
          fileName: 'a.py',
          filePath: '/home/easyidea/a.py',
          metadata: {
            remoteWorkspace: true
          }
        }
      ],
      contextTitle: '当前文件'
    })
    expect(internalPrompt).toContain('/home/easyidea/a.py')
  })

  it('does not create direct local file parts for context-only file context', () => {
    const content = buildOpenCodeSurfaceMessageContent({
      contextItems: [
        {
          id: 'ctx-2',
          label: 'a.py',
          fileName: 'a.py',
          filePath: 'C:/repo/a.py',
          metadata: {
            contextOnly: true
          }
        }
      ],
      contextTitle: '当前文件',
      prompt: '改成英文'
    })

    expect(content).toBe('改成英文')

    const internalPrompt = buildOpenCodeSurfaceInternalContextPrompt({
      contextItems: [
        {
          id: 'ctx-2',
          label: 'a.py',
          fileName: 'a.py',
          filePath: 'C:/repo/a.py',
          metadata: {
            contextOnly: true
          }
        }
      ],
      contextTitle: '当前文件'
    })
    expect(internalPrompt).toContain('C:/repo/a.py')
  })

  it('passes image attachments as image parts', () => {
    const image = 'data:image/png;base64,abc123'
    const content = buildOpenCodeSurfaceMessageContent({
      images: [image],
      prompt: '请读取这张图并重构为可编辑示意图'
    })

    expect(Array.isArray(content)).toBe(true)
    const parts = content as Array<{ type: string; image?: string; text?: string }>
    expect(parts).toContainEqual({ type: 'image', image })
    expect(parts.at(-1)).toMatchObject({ type: 'text', text: '请读取这张图并重构为可编辑示意图' })
  })

  it('keeps ordinary supplemental files as file parts and drops internal ones', () => {
    const content = buildOpenCodeSurfaceMessageContent({
      prompt: '请处理附加上下文',
      supplementalFiles: [
        {
          filename: 'ordinary-context.md',
          metadata: {
            runtimeSelectionId: 'rsel-123',
            contentKind: 'equationInTable'
          },
          text: '{"runtimeSelectionId":"rsel-123"}'
        },
        {
          filename: 'easyidea-internal-task-context.md',
          internal: true,
          text: 'hidden system context'
        }
      ]
    })

    expect(Array.isArray(content)).toBe(true)
    const parts = content as Array<{
      filename?: string
      metadata?: Record<string, unknown>
      mime?: string
      type: string
    }>
    const supplemental = parts.find((part) => part.filename === 'ordinary-context.md')
    expect(supplemental?.mime).toBe('text/markdown')
    expect(supplemental?.metadata).toMatchObject({
      contentKind: 'equationInTable',
      runtimeSelectionId: 'rsel-123'
    })
    expect(parts.some((part) => part.filename === 'easyidea-internal-task-context.md')).toBe(false)
  })

  it('moves internal supplemental files into the hidden context prompt', () => {
    const content = buildOpenCodeSurfaceMessageContent({
      prompt: '精简这个公式',
      supplementalFiles: [
        {
          filename: 'slash-context.md',
          internal: true,
          metadata: {
            runtimeSelectionId: 'rsel-123',
            contentKind: 'equationInTable'
          },
          text: '{"runtimeSelectionId":"rsel-123"}'
        }
      ]
    })

    expect(content).toBe('精简这个公式')

    const internalPrompt = buildOpenCodeSurfaceInternalContextPrompt({
      supplementalFiles: [
        {
          filename: 'slash-context.md',
          internal: true,
          metadata: {
            runtimeSelectionId: 'rsel-123',
            contentKind: 'equationInTable'
          },
          text: '{"runtimeSelectionId":"rsel-123"}'
        }
      ]
    })
    expect(internalPrompt).toContain('### slash-context.md')
    expect(internalPrompt).toContain('"runtimeSelectionId":"rsel-123"')
  })

  it('can send hidden context as a filtered user part for existing OpenCode sessions', () => {
    const content = buildOpenCodeSurfaceMessageContent({
      includeInternalContextAsTextPart: true,
      prompt: '这部分改成斜体',
      supplementalFiles: [
        {
          filename: 'slash-context.md',
          internal: true,
          metadata: {
            runtimeSelectionId: 'rsel-new',
            contentKind: 'plainText'
          },
          text: '- runtimeSelectionId: rsel-new\n- 选中文本：图注文本'
        }
      ]
    })

    expect(Array.isArray(content)).toBe(true)
    const parts = content as Array<{ text?: string; type: string }>
    expect(parts.at(-1)).toEqual({ type: 'text', text: '这部分改成斜体' })
    expect(parts.at(-2)?.text).toContain('## EasyIdea Hidden Context')
    expect(parts.at(-2)?.text).toContain('runtimeSelectionId: rsel-new')
    expect(parts.at(-2)?.text).toContain('latest DOCX/slash selection')
  })
})
