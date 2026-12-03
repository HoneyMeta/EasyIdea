import AuthService from '@renderer/services/AuthService'
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/services/LoggerService', () => ({
  loggerService: {
    withContext: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    })
  }
}))

vi.mock('@renderer/services/AuthService', () => ({
  default: {
    authFetch: vi.fn()
  }
}))

// 上传确认框单独测（CloudPdfParseConsent.test），这里视为用户已同意
vi.mock('@renderer/services/CloudPdfParseConsent', () => ({
  ensureCloudPdfParseConsent: vi.fn(async () => undefined)
}))

import {
  buildPaddlePreviewText,
  derivePaddleResultJsonlPath,
  describePaddleOcrFailure,
  formatPaddleOcrFailure,
  PADDLE_OCR_MAX_UPLOAD_BYTES,
  parsePaddleSemanticBlocks,
  parsePdfWithOfficialPaddleOcr,
  richMarkdownToPlainText
} from '@renderer/services/PaddleOcrOfficialService'

const authFetchMock = vi.mocked(AuthService.authFetch)

const SIMPLE_JSONL_LINE = JSON.stringify({
  result: {
    layoutParsingResults: [
      {
        markdown: {
          text: '# Recovered Title\n\nBody text',
          images: { 'imgs/figure-1.png': 'https://paddle.example.com/expired/figure-1.png' }
        },
        outputImages: { layout_det_res: 'https://paddle.example.com/expired/layout.jpg' }
      }
    ]
  }
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function installWindowApi(options: { size?: number; pdfBytes?: Uint8Array } = {}) {
  const writes: Array<{ path: string; data: unknown }> = []
  ;(window as any).api = {
    fs: {
      read: vi.fn(async (_path: string, encoding?: string) =>
        encoding === 'base64' ? 'cGRmLWJ5dGVz' : (options.pdfBytes ?? new Uint8Array())
      )
    },
    file: {
      statExternal: vi.fn(async () => ({ exists: true, isDirectory: false, size: options.size ?? 1024 })),
      deleteExternalDir: vi.fn(async () => undefined),
      mkdir: vi.fn(async () => undefined),
      write: vi.fn(async (path: string, data: unknown) => {
        writes.push({ path, data })
      })
    }
  }
  return writes
}

async function buildPdfWithoutTrailer(): Promise<Uint8Array> {
  const document = await PDFDocument.create()
  document.addPage([300, 400])
  document.addPage([300, 400])
  const bytes = await document.save({ useObjectStreams: false })
  const xrefAt = new TextDecoder('latin1').decode(bytes).lastIndexOf('\nxref')
  return bytes.subarray(0, xrefAt)
}

describe('PaddleOcrOfficialService', () => {
  beforeEach(() => {
    authFetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('maps cloud, proxy and network failures to readable messages', () => {
    const timeout = '云端解析超时或连接中断'
    expect(describePaddleOcrFailure('HTTP 502 PADDLEOCR_FAILED PADDLEOCR_JOB_TIMEOUT')).toContain(timeout)
    expect(describePaddleOcrFailure('HTTP 504')).toContain(timeout)
    expect(describePaddleOcrFailure('Failed to fetch')).toContain(timeout)
    expect(describePaddleOcrFailure('net::ERR_CONNECTION_RESET')).toContain(timeout)
    expect(describePaddleOcrFailure('HTTP 413 OCR_FILE_TOO_LARGE')).toContain('50 MB')
    expect(describePaddleOcrFailure('HTTP 401 UNAUTHORIZED Authentication required')).toContain('登录')
    expect(
      describePaddleOcrFailure(
        'HTTP 502 PADDLEOCR_FAILED PADDLEOCR_SUBMIT_FAILED:400:{"errorCode":12001,"errorMsg":"x"}'
      )
    ).toContain('额度已用完')
    expect(describePaddleOcrFailure('HTTP 502 PADDLEOCR_FAILED PADDLEOCR_JOB_FAILED:parse error')).toContain(
      '无法读取该 PDF'
    )
    expect(describePaddleOcrFailure('something unexpected')).toBe('something unexpected')
    expect(formatPaddleOcrFailure('HTTP 504')).toMatch(/^云端解析超时.*［HTTP 504］$/)
  })

  it('rejects PDFs above the PaddleOCR upload limit before uploading anything', async () => {
    installWindowApi({ size: PADDLE_OCR_MAX_UPLOAD_BYTES + 1 })

    await expect(
      parsePdfWithOfficialPaddleOcr({ pdfPath: 'F:/paper/big.pdf', referenceId: 'ref-big', projectDataPath: 'F:/data' })
    ).rejects.toThrow('超过云端解析上限 50 MB')
    expect(authFetchMock).not.toHaveBeenCalled()
  })

  it('turns a dropped connection into the readable timeout message', async () => {
    installWindowApi()
    authFetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    await expect(
      parsePdfWithOfficialPaddleOcr({
        pdfPath: 'F:/paper/long.pdf',
        referenceId: 'ref-long',
        projectDataPath: 'F:/data'
      })
    ).rejects.toThrow('云端解析超时或连接中断')
  })

  it('skips malformed jsonl lines and keeps the text when figure downloads fail', async () => {
    const writes = installWindowApi()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('expired', { status: 403 }))
    )
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ success: true, data: { jsonlText: `{not json\n${SIMPLE_JSONL_LINE}` } })
    )

    const result = await parsePdfWithOfficialPaddleOcr({
      pdfPath: 'F:/paper/source.pdf',
      referenceId: 'ref-2',
      projectDataPath: 'F:/data'
    })

    expect(result.combinedMarkdown).toContain('Recovered Title')
    expect(result.imagePaths).toEqual([])
    expect(writes.some((write) => write.path.endsWith('document.md'))).toBe(true)
  })

  it('retries once with a structurally repaired copy when the cloud parser cannot read the PDF', async () => {
    const writes = installWindowApi({ pdfBytes: await buildPdfWithoutTrailer() })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    )
    authFetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: 'PADDLEOCR_FAILED', message: 'PADDLEOCR_JOB_FAILED:document open failed' }, 502)
      )
      .mockResolvedValueOnce(jsonResponse({ success: true, data: { jsonlText: SIMPLE_JSONL_LINE } }))

    const result = await parsePdfWithOfficialPaddleOcr({
      pdfPath: 'F:/paper/broken.pdf',
      referenceId: 'ref-3',
      projectDataPath: 'F:/data'
    })

    expect(result.combinedMarkdown).toContain('Recovered Title')
    expect(authFetchMock).toHaveBeenCalledTimes(2)
    const retryBody = JSON.parse(String(authFetchMock.mock.calls[1]?.[1]?.body))
    expect(retryBody.fileName).toBe('source.repaired.pdf')
    const repairedWrite = writes.find((write) => write.path.endsWith('source.repaired.pdf'))
    expect(repairedWrite).toBeDefined()
    expect((await PDFDocument.load(repairedWrite!.data as Uint8Array)).getPageCount()).toBe(2)
  })

  it('does not retry with a repaired copy for failures unrelated to the file', async () => {
    installWindowApi({ pdfBytes: await buildPdfWithoutTrailer() })
    authFetchMock.mockResolvedValueOnce(
      jsonResponse({ error: 'UNAUTHORIZED', message: 'Authentication required' }, 401)
    )

    await expect(
      parsePdfWithOfficialPaddleOcr({ pdfPath: 'F:/paper/a.pdf', referenceId: 'ref-4', projectDataPath: 'F:/data' })
    ).rejects.toThrow('登录')
    expect(authFetchMock).toHaveBeenCalledTimes(1)
  })

  it('converts markdown and html into plain text for metadata extraction', () => {
    const markdown = `
# Paper Title

<p>Abstract</p>
<p>This is a <strong>structured</strong> abstract.</p>

![figure](imgs/figure.png)

| A | B |
| - | - |
| 1 | 2 |
`

    expect(richMarkdownToPlainText(markdown)).toContain('Paper Title')
    expect(richMarkdownToPlainText(markdown)).toContain('Abstract')
    expect(richMarkdownToPlainText(markdown)).toContain('structured abstract.')
    expect(richMarkdownToPlainText(markdown)).not.toContain('figure.png')
  })

  it('builds a truncated preview from OCR markdown', () => {
    const longMarkdown = `# Title\n\n${'content '.repeat(600)}`
    const preview = buildPaddlePreviewText(longMarkdown, 80)

    expect(preview.length).toBeGreaterThan(80)
    expect(preview).toContain('...(完整内容见Markdown)')
  })

  it('extracts semantic blocks from official Paddle jsonl and maps image markdown', () => {
    const jsonl = JSON.stringify({
      result: {
        layoutParsingResults: [
          {
            markdown: {
              text: '<img src="imgs/figure-1.png" alt="Image" width="60%" />'
            },
            prunedResult: {
              width: 1000,
              height: 2000,
              parsing_res_list: [
                {
                  block_label: 'header',
                  block_id: 0,
                  block_bbox: [0, 0, 100, 30],
                  block_content: 'ignored header'
                },
                {
                  block_label: 'image',
                  block_id: 1,
                  block_bbox: [100, 200, 700, 900],
                  block_content: ''
                },
                {
                  block_label: 'table',
                  block_id: 2,
                  block_order: 5,
                  block_bbox: [120, 980, 900, 1400],
                  block_content: '<table><tr><td>A</td><td>B</td></tr></table>'
                }
              ]
            }
          }
        ]
      }
    })

    const blocks = parsePaddleSemanticBlocks(jsonl)

    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatchObject({
      label: 'image',
      labelDisplayName: '插图',
      pageNumber: 1,
      markdown: '<img src="imgs/figure-1.png" alt="Image" width="60%" />',
      text: '图像块'
    })
    expect(blocks[0].rects[0]).toEqual({
      left: 0.1,
      top: 0.1,
      width: 0.6,
      height: 0.35
    })
    expect(blocks[1]).toMatchObject({
      label: 'table',
      labelDisplayName: '表格'
    })
  })

  it('normalizes chart blocks into markdown tables and derives result jsonl path', () => {
    const jsonl = JSON.stringify({
      result: {
        layoutParsingResults: [
          {
            markdown: {
              text: ''
            },
            prunedResult: {
              width: 1200,
              height: 1600,
              parsing_res_list: [
                {
                  block_label: 'chart',
                  block_id: 9,
                  block_bbox: [300, 400, 900, 980],
                  block_content: 'Model | Accuracy\nA | 91.5\nB | 92.8'
                }
              ]
            }
          }
        ]
      }
    })

    const blocks = parsePaddleSemanticBlocks(jsonl)

    expect(blocks).toHaveLength(1)
    expect(blocks[0].markdown).toContain('| Model | Accuracy |')
    expect(blocks[0].markdown).toContain('| --- | --- |')
    expect(derivePaddleResultJsonlPath('/tmp/reference/document.md')).toBe('/tmp/reference/result.jsonl')
  })

  it('skips empty text blocks that would otherwise create weird blank overlays', () => {
    const jsonl = JSON.stringify({
      result: {
        layoutParsingResults: [
          {
            markdown: {
              text: ''
            },
            prunedResult: {
              width: 1000,
              height: 1600,
              parsing_res_list: [
                {
                  block_label: 'text',
                  block_id: 1,
                  block_bbox: [100, 200, 700, 260],
                  block_content: ''
                },
                {
                  block_label: 'text',
                  block_id: 2,
                  block_bbox: [100, 300, 700, 420],
                  block_content: 'Actual paragraph'
                }
              ]
            }
          }
        ]
      }
    })

    const blocks = parsePaddleSemanticBlocks(jsonl)

    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toBe('Actual paragraph')
  })

  it('keeps empty continuation rects when Paddle groups them into the same block', () => {
    const jsonl = JSON.stringify({
      result: {
        layoutParsingResults: [
          {
            markdown: {
              text: ''
            },
            prunedResult: {
              width: 1200,
              height: 1600,
              parsing_res_list: [
                {
                  block_label: 'text',
                  block_id: 19,
                  block_order: 14,
                  group_id: 19,
                  block_bbox: [70, 1216, 581, 1257],
                  block_content:
                    'In recent years, benefiting from advances in computing hardware and breakthroughs in deep learning theory, deep learning has achieved remarkable results in computer vision, natural language processing, and speech recognition.'
                },
                {
                  block_label: 'text',
                  block_id: 20,
                  block_order: 15,
                  group_id: 19,
                  block_bbox: [606, 894, 1120, 1137],
                  block_content: ''
                }
              ]
            }
          }
        ]
      }
    })

    const blocks = parsePaddleSemanticBlocks(jsonl)

    expect(blocks).toHaveLength(1)
    expect(blocks[0].text).toContain('remarkable results in computer vision')
    expect(blocks[0].rects).toEqual([
      {
        left: 0.0583,
        top: 0.76,
        width: 0.4258,
        height: 0.0256
      },
      {
        left: 0.505,
        top: 0.5587,
        width: 0.4283,
        height: 0.1519
      }
    ])
  })

  it('parses PDFs through EasyIdea managed PaddleOCR jsonl API and writes existing local artifacts', async () => {
    const jsonl = JSON.stringify({
      result: {
        layoutParsingResults: [
          {
            markdown: {
              text: '# Paper Title\n\nOCR body'
            },
            prunedResult: {
              width: 1000,
              height: 1600,
              parsing_res_list: [
                {
                  block_label: 'text',
                  block_id: 1,
                  block_bbox: [100, 200, 700, 260],
                  block_content: 'OCR body'
                }
              ]
            }
          }
        ]
      }
    })
    const writes: Array<{ path: string; data: unknown }> = []
    const mkdir = vi.fn(async () => undefined)
    const pdfBase64 = 'cGRmLWJ5dGVz'

    ;(window as any).api = {
      fs: {
        read: vi.fn(async (_path: string, encoding?: string) => (encoding === 'base64' ? pdfBase64 : new Uint8Array()))
      },
      file: {
        deleteExternalDir: vi.fn(async () => undefined),
        mkdir,
        write: vi.fn(async (path: string, data: unknown) => {
          writes.push({ path, data })
        })
      }
    }
    authFetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, data: { jsonlText: jsonl } }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    )

    const result = await parsePdfWithOfficialPaddleOcr({
      pdfPath: 'F:/paper/source.pdf',
      referenceId: 'ref-1',
      projectDataPath: 'F:/project-data'
    })

    expect(authFetchMock).toHaveBeenCalledWith(
      '/api/easyidea/v1/ocr/paddle-jsonl',
      expect.objectContaining({ method: 'POST' })
    )
    const body = JSON.parse(String(authFetchMock.mock.calls[0]?.[1]?.body))
    expect(body).toMatchObject({
      fileBase64: pdfBase64,
      fileName: 'source.pdf',
      fileType: 'pdf',
      mimeType: 'application/pdf'
    })
    expect(mkdir).toHaveBeenCalledWith('F:/project-data/references/ref-1_paddleocr')
    expect(result.markdownPath).toBe('F:/project-data/references/ref-1_paddleocr/document.md')
    expect(result.jsonlPath).toBe('F:/project-data/references/ref-1_paddleocr/result.jsonl')
    expect(result.combinedMarkdown).toContain('Paper Title')
    expect(writes.some((write) => write.path.endsWith('/result.jsonl') && write.data === jsonl)).toBe(true)
    expect(writes.some((write) => write.path.endsWith('/document.md'))).toBe(true)
  })
})
