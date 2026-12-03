import { describe, expect, it, vi } from 'vitest'

const buildSlashReferenceContextMock = vi.hoisted(() => vi.fn(async () => ''))

vi.mock('@renderer/services/ReferenceReaderService', () => ({
  buildReaderContextPayloadText: vi.fn(() => '')
}))

vi.mock('@renderer/services/SlashReferenceService', () => ({
  buildSlashReferenceContext: buildSlashReferenceContextMock,
  SlashReferenceIndexItem: {}
}))

import { buildModuleChatContextPayload } from '../moduleChatContextPayload'

describe('moduleChatContextPayload', () => {
  it('includes file path details for selected file context', async () => {
    const payload = await buildModuleChatContextPayload({
      effectiveSlashProjectId: 'project-1',
      moduleType: 'coding',
      selectedContext: [
        {
          id: 'file-1',
          label: 'a.py',
          filePath: '/home/easyidea/a.py',
          selection: { startLine: 1, endLine: 1 }
        }
      ],
      selectedContextTitle: '当前文件'
    })

    expect(payload.contextPrompt).toContain('a.py')
    expect(payload.contextPrompt).toContain('ID: file-1')
    expect(payload.contextPrompt).toContain('Path: /home/easyidea/a.py')
    expect(payload.contextPrompt).toContain('Selection: L1-L1')
  })

  it('preserves slash reference metadata for docx live chat references', async () => {
    buildSlashReferenceContextMock.mockResolvedValueOnce('## 已引用上下文\n\n### 一秒写作｜DOCX 选区\n- 选中文本：x=y')

    const payload = await buildModuleChatContextPayload({
      effectiveSlashProjectId: 'project-1',
      includeSlashReferences: true,
      moduleType: 'writing',
      selectedSlashReferences: [
        {
          key: 'writing:docx:1-2:abc',
          moduleType: 'writing',
          itemId: 'docx:file.docx:1-2',
          title: 'file.docx 选区',
          metadata: {
            kind: 'docx-live-selection',
            runtimeSelectionId: 'rsel-123',
            contentKind: 'equationInTable'
          }
        }
      ]
    })

    expect(payload.supplementalFiles?.some((file) => file.filename === 'slash-context-metadata.md')).toBe(false)
    expect(payload.supplementalFiles?.some((file) => file.filename === 'easyidea-domain-tools.md')).toBe(false)
    const slashContextFile = payload.supplementalFiles?.find((file) => file.filename === 'slash-context.md')
    expect(slashContextFile?.metadata).toMatchObject({
      slashReferenceCount: 1,
      docxLiveSelections: [
        {
          metadata: expect.objectContaining({
            contentKind: 'equationInTable',
            runtimeSelectionId: 'rsel-123'
          })
        }
      ]
    })
    expect(slashContextFile?.text).toContain('已引用上下文')
  })
})
