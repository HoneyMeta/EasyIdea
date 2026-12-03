import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import AdmZip from 'adm-zip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.unmock('node:fs')
vi.unmock('node:fs/promises')
vi.unmock('node:os')
vi.unmock('node:path')

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn()
    })
  }
}))

vi.mock('../EIPaperImportService', () => ({
  eipaperImportService: {
    importReport: vi.fn()
  }
}))

describe('WritingDocxMigrationService', () => {
  let tempDir: string

  beforeEach(async () => {
    vi.clearAllMocks()
    tempDir = await fs.mkdtemp(path.join(tmpdir(), 'easyidea-docx-migration-'))
  })

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { force: true, recursive: true })
    }
  })

  it('migrates legacy EIPaper annotations to DOCX revisions, comments, and notes without touching the source', async () => {
    const sourcePath = path.join(tempDir, 'paper.eipaper')
    const occupiedDocxPath = path.join(tempDir, 'paper.docx')
    await fs.writeFile(occupiedDocxPath, 'existing')
    await fs.writeFile(
      sourcePath,
      JSON.stringify({
        kind: 'easyidea.paper',
        version: 3,
        markdown: 'Alpha beta gamma delta',
        bodyText: 'Alpha beta gamma delta',
        annotations: [
          {
            id: 'accepted-1',
            kind: 'polish',
            origin: 'user',
            start: 0,
            end: 5,
            status: 'accepted',
            sourceExcerpt: 'Alpha',
            createdAt: '2026-05-16T00:00:00.000Z',
            updatedAt: '2026-05-16T00:00:00.000Z'
          },
          {
            id: 'proposal-1',
            kind: 'polish',
            origin: 'user',
            start: 6,
            end: 10,
            status: 'proposal',
            sourceExcerpt: 'beta',
            proposalText: 'better beta',
            proposalSummary: 'Improve wording',
            createdAt: '2026-05-16T00:00:00.000Z',
            updatedAt: '2026-05-16T00:00:00.000Z'
          },
          {
            id: 'pending-1',
            kind: 'plagiarism',
            origin: 'report',
            start: 11,
            end: 16,
            status: 'pending',
            sourceExcerpt: 'gamma',
            createdAt: '2026-05-16T00:00:00.000Z',
            updatedAt: '2026-05-16T00:00:00.000Z'
          }
        ]
      }),
      'utf8'
    )

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.migrateEIPaper({ sourcePath })

    expect(result.success).toBe(true)
    expect(result.outputPath).toBe(path.join(tempDir, 'paper-docx.docx'))
    expect(await fs.readFile(sourcePath, 'utf8')).toContain('"easyidea.paper"')
    expect(result.migratedAnnotationCount).toBe(2)
    expect(result.unmappedAnnotationCount).toBe(1)
    expect(result.notesPath).toBe(path.join(tempDir, 'paper.eipaper-migration-notes.md'))

    const zip = new AdmZip(result.outputPath as string)
    const documentXml = zip.readAsText('word/document.xml')
    const commentsXml = zip.readAsText('word/comments.xml')
    const notes = await fs.readFile(result.notesPath as string, 'utf8')

    expect(documentXml).toContain('w:del')
    expect(documentXml).toContain('w:ins')
    expect(documentXml).toContain('better beta')
    expect(commentsXml).toContain('Improve wording')
    expect(commentsXml).toContain('Status: pending')
    expect(notes).toContain('accepted-1')
  })

  it('falls back to AI-rate fragment matching when report import collapses DOCX text into a huge target', async () => {
    const docxPath = path.join(tempDir, 'paper.docx')
    const reportPath = path.join(tempDir, 'aigc-report.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const originalText = [
      '第一段：在国家海洋战略深入推进的背景下，水声目标识别技术已成为热点。',
      '第二段：针对水下噪声环境下识别精度低、计算量大这两个问题，本文提出方法。'
    ].join('\n')
    const reportText = [
      '原文内容 疑似AI写作率',
      '第一段：在国家海洋战略深入推进的背景下，水声目标识别技术已成为热点。 1 AIGC值：0.751',
      '第二段：针对水下噪声环境下识别精度低、计算量大这两个问题，本文提出方法。 2 AIGC值：0.398'
    ].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'medium',
          score: 50,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 50,
      reportKind: 'ai_rate',
      reportText,
      sessionId: 'report-session',
      sourceName: 'aigc-report.pdf',
      sourcePath: reportPath,
      unmatchedBlocks: ['first', 'second'],
      vendor: 'aigc',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(2)
    expect(result.notes[0]).toContain('匹配正文标注 2 个')
    expect(
      result.targets.every((target) => (target.range?.end || 0) - (target.range?.start || 0) < originalText.length)
    ).toBe(true)
    expect(result.targets.map((target) => target.metadata?.matchedBy)).toEqual(['probe', 'probe'])
  })

  it('reads DOCX body text from document.xml when importing a report without renderer plain text', async () => {
    const docxPath = path.join(tempDir, 'paper.docx')
    const reportPath = path.join(tempDir, 'aigc-report.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const originalText = '第一段内容\n\n第二段内容'
    const zip = new AdmZip()
    zip.addFile(
      'word/document.xml',
      Buffer.from(
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
          '<w:body>',
          '<w:p><w:r><w:t>第一段内容</w:t></w:r></w:p>',
          '<w:p><w:r><w:t>第二段内容</w:t></w:r></w:p>',
          '</w:body>',
          '</w:document>'
        ].join(''),
        'utf8'
      )
    )
    zip.writeZip(docxPath)
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockImplementationOnce(async (request) => {
      expect(request.originalText).toBe(originalText)
      return {
        annotations: [
          {
            createdAt: now,
            end: 5,
            id: 'target-from-docx-xml',
            kind: 'ai_rate',
            origin: 'report',
            riskLevel: 'high',
            score: 80,
            sectionId: null,
            sourceExcerpt: '报告片段',
            sourcePath: reportPath,
            start: 0,
            status: 'pending',
            updatedAt: now
          }
        ],
        overallScore: 80,
        reportKind: 'ai_rate',
        reportText: '第一段内容 AIGC值：0.8',
        sessionId: 'report-session',
        sourceName: 'aigc-report.pdf',
        sourcePath: reportPath,
        unmatchedBlocks: [],
        vendor: 'aigc',
        notes: []
      }
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText: '',
      reportPath
    })

    expect(result.targets).toHaveLength(1)
    expect(result.targets[0]?.text).toBe('第一段内容')
  })

  it('falls back to plagiarism fragment matching when report import collapses DOCX text into a huge target', async () => {
    const docxPath = path.join(tempDir, 'paper.docx')
    const reportPath = path.join(tempDir, 'plagiarism-report.docx')
    const now = '2026-05-18T00:00:00.000Z'
    const originalText = [
      '第一段：在国家海洋战略深入推进的背景下，水声目标识别技术已成为热点。',
      '第二段：针对水下噪声环境下识别精度低、计算量大这两个问题，本文提出方法。'
    ].join('\n\n')
    const reportText = [
      '原文内容 重复率检测结果',
      '第一段：在国家海洋战略深入推进的背景下，水声目标识别技术已成为热点。 文字复制比：0.751',
      '第二段：针对水下噪声环境下识别精度低、计算量大这两个问题，本文提出方法。 文字复制比：0.398'
    ].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-target',
          kind: 'plagiarism',
          origin: 'report',
          riskLevel: 'medium',
          score: 50,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 50,
      reportKind: 'plagiarism',
      reportText,
      sessionId: 'report-session',
      sourceName: 'plagiarism-report.docx',
      sourcePath: reportPath,
      unmatchedBlocks: [
        '第一段：在国家海洋战略深入推进的背景下，水声目标识别技术已成为热点。',
        '第二段：针对水下噪声环境下识别精度低、计算量大这两个问题，本文提出方法。',
        '未出现在正文中的检测报告片段'
      ],
      vendor: 'cnki',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'plagiarism',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(2)
    expect(result.notes[0]).toContain('匹配正文标注 2 个')
    expect(
      result.targets.every((target) => (target.range?.end || 0) - (target.range?.start || 0) < originalText.length)
    ).toBe(true)
    expect(result.targets.map((target) => target.metadata?.matchedBy)).toEqual(['direct', 'direct'])
  })

  it('splits a single large plagiarism report block into multiple DOCX targets', async () => {
    const docxPath = path.join(tempDir, 'paper.docx')
    const reportPath = path.join(tempDir, 'plagiarism-large-block.docx')
    const now = '2026-05-18T00:00:00.000Z'
    const paragraphs = [
      '海洋覆盖地球表面约71%的面积，蕴藏着丰富的资源和能量，在国家安全和经济发展中占据重要战略地位。',
      '水声目标识别技术能够服务海洋监测、国防安全和资源开发，是海洋信息感知体系中的关键环节。',
      '针对复杂水下噪声环境，本文提出融合时频特征与深度学习模型的方法，以提升目标识别的稳定性。'
    ]
    const originalText = paragraphs.join('\n\n')
    const reportText = [
      '原文内容 重复率检测结果',
      `${paragraphs[0]} 文字复制比：76.1%`,
      `${paragraphs[1]} 文字复制比：62.5%`,
      `${paragraphs[2]} 文字复制比：48.9%`
    ].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-target',
          kind: 'plagiarism',
          origin: 'report',
          riskLevel: 'medium',
          score: 50,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 50,
      reportKind: 'plagiarism',
      reportText,
      sessionId: 'report-session',
      sourceName: 'plagiarism-large-block.docx',
      sourcePath: reportPath,
      unmatchedBlocks: [paragraphs.join('\n')],
      vendor: 'cnki',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'plagiarism',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(3)
    expect(result.notes[0]).toContain('匹配正文标注 3 个')
    expect(result.targets.map((target) => target.text)).toEqual(paragraphs)
  })

  it('splits scored AI-rate report lines into multiple DOCX targets', async () => {
    const docxPath = path.join(tempDir, 'paper.docx')
    const reportPath = path.join(tempDir, 'ai-large-block.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const paragraphs = [
      '本文围绕水声目标识别任务展开研究，重点分析复杂噪声条件下特征表达不稳定的问题。',
      '实验结果表明，所提方法在多类目标识别场景中具有较好的鲁棒性和泛化能力。'
    ]
    const originalText = paragraphs.join('\n')
    const reportText = [
      '原文内容 疑似AI写作率',
      `${paragraphs[0]} AIGC值：0.812`,
      `${paragraphs[1]} AIGC值：0.643`
    ].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-ai-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'medium',
          score: 70,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 70,
      reportKind: 'ai_rate',
      reportText,
      sessionId: 'report-session',
      sourceName: 'ai-large-block.pdf',
      sourcePath: reportPath,
      unmatchedBlocks: [],
      vendor: 'aigc',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(2)
    expect(result.notes[0]).toContain('匹配正文标注 2 个')
    expect(result.targets.map((target) => target.text)).toEqual(paragraphs)
    expect(result.targets.map((target) => target.score)).toEqual([81.2, 64.3])
  })

  it('ignores AI-rate report reason lines when matching DOCX targets', async () => {
    const docxPath = path.join(tempDir, 'paper-ai-reasons.docx')
    const reportPath = path.join(tempDir, 'ai-reasons.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const paragraphs = [
      '本文围绕水声目标识别任务展开研究，重点分析复杂噪声条件下特征表达不稳定的问题。',
      '实验结果表明，所提方法在多类目标识别场景中具有较好的鲁棒性和泛化能力。'
    ]
    const originalText = paragraphs.join('\n')
    const reportText = [
      '原文内容 疑似AI写作率',
      paragraphs[0],
      '检测原因：结构较模板化，背景铺陈较泛化。',
      'AIGC值：0.812',
      paragraphs[1],
      '备注：句式较均衡，但包含实验结果。',
      'AIGC值：0.643'
    ].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-ai-reason-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'medium',
          score: 70,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 70,
      reportKind: 'ai_rate',
      reportText,
      sessionId: 'report-session',
      sourceName: 'ai-reasons.pdf',
      sourcePath: reportPath,
      unmatchedBlocks: [],
      vendor: 'aigc',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(2)
    expect(result.targets.map((target) => target.text)).toEqual(paragraphs)
    expect(result.targets.map((target) => target.score)).toEqual([81.2, 64.3])
    expect(result.targets.some((target) => String(target.sourceExcerpt || '').includes('检测原因'))).toBe(false)
    expect(result.targets.some((target) => String(target.sourceExcerpt || '').includes('备注'))).toBe(false)
  })

  it('matches AI-rate report fragments across citation markers without truncating to the first sentence', async () => {
    const docxPath = path.join(tempDir, 'paper-ai-citations.docx')
    const reportPath = path.join(tempDir, 'ai-citations.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const originalFragment =
      '传统水声目标识别技术主要依赖预先设计的特征描述符和浅层分类器[4] [7]，面临特征设计依赖专家知识、难以应对复杂水声环境等本质性挑战[8]。近年来，深度学习技术凭借其强大的特征学习能力在水声目标识别领域取得了突破性进展[20-22]，CNN、RNN、Transformer等深度架构在识别精度上大幅超越了传统方法[23-26]。然而，深度模型性能的提升往往伴随着网络规模的扩大和计算复杂度的激增[15]。'
    const reportFragment =
      '传统水声目标识别技术主要依赖预先设计的特征描述符和浅层分类器，面临特征设计依赖专家知识、难以应对复杂水声环境等本质性挑战。近年来，深度学习技术凭借其强大的特征学习能力在水声目标识别领域取得了突破性进展，CNN、RNN、Transformer等深度架构在识别精度上大幅超越了传统方法。然而，深度模型性能的提升往往伴随着网络规模的扩大和计算复杂度的激增。'
    const originalText = [
      '1.2.1 轻量化方法',
      originalFragment,
      '为追求高识别精度而设计的复杂网络结构导致参数规模庞大。'
    ].join('\n')
    const reportText = ['原文内容 疑似AI写作率', `${reportFragment} AIGC值：0.700`].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-ai-citation-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'high',
          score: 70,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 70,
      reportKind: 'ai_rate',
      reportText,
      sessionId: 'report-session',
      sourceName: 'ai-citations.pdf',
      sourcePath: reportPath,
      unmatchedBlocks: [],
      vendor: 'aigc',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(1)
    expect(result.targets[0]?.text).toBe(originalFragment)
    expect(result.targets[0]?.sourceExcerpt).toBe(originalFragment)
    expect(result.targets[0]?.metadata?.detectedText).toBe(originalFragment)
    expect(result.targets[0]?.metadata?.sourceExcerpt).toBe(originalFragment)
    expect(result.targets[0]?.range).toEqual({
      start: originalText.indexOf(originalFragment),
      end: originalText.indexOf(originalFragment) + originalFragment.length
    })
  })

  it('expands AI-rate probe matches to the full fragment instead of the leading portion', async () => {
    const docxPath = path.join(tempDir, 'paper-ai-probe-full-range.docx')
    const reportPath = path.join(tempDir, 'ai-probe-full-range.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const originalFragment =
      '当前轻量化技术主要包括以下几类策略。首先，网络架构优化方法通过设计高效的基础单元来减少计算量[28]，MobileNet系列通过深度可分离卷积大幅降低了计算复杂度，ShuffleNet通过通道混洗操作实现了高效的特征重用，EfficientNet通过神经架构搜索在精度和效率之间找到了最优平衡点。其次，模型压缩技术通过剪枝冗余连接或参数量化来精简已训练好的大模型[16]，剪枝方法可以移除对最终性能贡献较小的神经元或通道，而量化则通过降低权重和激活值的数值精度来减少存储和计算开销。'
    const reportFragment =
      '当前轻量化技术主要包括以下几类策略。首先，网络架构优化方法通过设计高效的基础单元来减少计算量，MobileNet系列通过深度可分离卷积大幅降低了计算复杂度，ShuffleNet通过通道混洗操作实现了高效的特征重用，EfficientNet通过神经架构搜索在精度和效率之间找到了最优平衡点。其次，模型压缩技术通过剪枝冗余连接或参数量化来精简已训练好的大模型，裁剪方法可以移除对最终性能贡献较小的神经元或通道，而量化则通过降低权重和激活值的数值精度来减少存储和计算开销。'
    const originalText = ['1.2.1 轻量化方法', originalFragment, '下一段用于确认范围不会继续吞掉后文。'].join('\n')
    const reportText = ['原文内容 疑似AI写作率', `${reportFragment} AIGC值：0.690`].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-ai-probe-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'high',
          score: 69,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 69,
      reportKind: 'ai_rate',
      reportText,
      sessionId: 'report-session',
      sourceName: 'ai-probe-full-range.pdf',
      sourcePath: reportPath,
      unmatchedBlocks: [],
      vendor: 'aigc',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(1)
    expect(result.targets[0]?.sourceExcerpt).toContain('降低权重和激活值的数值精度来减少存储和计算开销。')
    expect(result.targets[0]?.metadata?.matchedBy).toBe('probe')
    expect(result.targets[0]?.range).toEqual({
      start: originalText.indexOf(originalFragment),
      end: originalText.indexOf(originalFragment) + originalFragment.length
    })
  })

  it('matches AI-rate fallback fragments when the AIGC score is on the first wrapped PDF line', async () => {
    const docxPath = path.join(tempDir, 'paper-ai-wrapped-score.docx')
    const reportPath = path.join(tempDir, 'ai-wrapped-score.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const originalFragment =
      '传统水声目标识别技术主要依赖预先设计的特征描述符和浅层分类器[4] [7]，面临特征设计依赖专家知识、难以应对复杂水声环境等本质性挑战[8]。近年来，深度学习技术凭借其强大的特征学习能力在水声目标识别领域取得了突破性进展[20-22]，CNN、RNN、Transformer等深度架构在识别精度上大幅超越了传统方法[23-26]。然而，深度模型性能的提升往往伴随着网络规模的扩大和计算复杂度的激增[15]。'
    const originalText = ['1.2.1 轻量化方法', originalFragment, '后续段落用于确认匹配不会吞掉下一段。'].join('\n')
    const reportText = [
      '原文内容 疑似AI写作率',
      '传统水声目标识别技术主要依赖预先设计的特征描述符和浅层分类器 AIGC值：0.720',
      '[4] [7]，面临特征设计依赖专家知识、难以应对复杂水声环境等本质性挑战[8]。',
      '近年来，深度学习技术凭借其强大的特征学习能力在水声目标识别领域取得了突破性进展[20-22]，CNN、RNN、Transfor',
      'mer等深度架构在识别精度上大幅超越了传统方法[23-26]。然而，深度模型性能的提升往往伴随着网络规模的扩大和计算复杂度的激增[15]。',
      '检测原因：句式衔接较均衡，背景陈述偏概括。'
    ].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: originalText.length,
          id: 'collapsed-ai-wrapped-score-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'high',
          score: 72,
          sectionId: null,
          sourceExcerpt: originalText,
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 72,
      reportKind: 'ai_rate',
      reportText,
      sessionId: 'report-session',
      sourceName: 'ai-wrapped-score.pdf',
      sourcePath: reportPath,
      unmatchedBlocks: [],
      vendor: 'aigc',
      notes: ['collapsed']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(1)
    expect(result.targets[0]?.text).toBe(originalFragment)
    expect(result.targets[0]?.score).toBe(72)
    expect(result.targets[0]?.sourceExcerpt).toBe(originalFragment)
    expect(result.targets[0]?.metadata?.detectedText).toBe(originalFragment)
    expect(String(result.targets[0]?.metadata?.reportExcerpt || '')).not.toContain('检测原因')
    expect(result.targets[0]?.range).toEqual({
      start: originalText.indexOf(originalFragment),
      end: originalText.indexOf(originalFragment) + originalFragment.length
    })
  })

  it('does not import AI-rate report fragments below 30 percent', async () => {
    const docxPath = path.join(tempDir, 'paper-low-ai.docx')
    const reportPath = path.join(tempDir, 'ai-low-score.pdf')
    const now = '2026-05-18T00:00:00.000Z'
    const paragraphs = [
      '第一段：本文围绕水声目标识别任务展开研究，分析复杂噪声条件下特征表达不稳定的问题。',
      '第二段：实验结果表明，所提方法在多类目标识别场景中具有较好的鲁棒性和泛化能力。'
    ]
    const originalText = paragraphs.join('\n')
    const reportText = [
      '原文内容 疑似AI写作率',
      `${paragraphs[0]} AIGC值：0.290`,
      `${paragraphs[1]} AIGC值：0.310`
    ].join('\n')

    await fs.writeFile(docxPath, 'placeholder')
    await fs.writeFile(reportPath, 'placeholder')

    const { eipaperImportService } = await import('../EIPaperImportService')
    vi.mocked(eipaperImportService.importReport).mockResolvedValueOnce({
      annotations: [
        {
          createdAt: now,
          end: paragraphs[0].length,
          id: 'low-ai-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'low',
          score: 29,
          sectionId: null,
          sourceExcerpt: paragraphs[0],
          sourcePath: reportPath,
          start: 0,
          status: 'pending',
          updatedAt: now
        },
        {
          createdAt: now,
          end: originalText.length,
          id: 'kept-ai-target',
          kind: 'ai_rate',
          origin: 'report',
          riskLevel: 'low',
          score: 31,
          sectionId: null,
          sourceExcerpt: paragraphs[1],
          sourcePath: reportPath,
          start: paragraphs[0].length + 1,
          status: 'pending',
          updatedAt: now
        }
      ],
      overallScore: 31,
      reportKind: 'ai_rate',
      reportText,
      sessionId: 'report-session',
      sourceName: 'ai-low-score.pdf',
      sourcePath: reportPath,
      unmatchedBlocks: [],
      vendor: 'aigc',
      notes: ['mocked']
    })

    const { WritingDocxMigrationService } = await import('../WritingDocxMigrationService')
    const service = new WritingDocxMigrationService()
    const result = await service.importReport({
      filePath: docxPath,
      kind: 'ai_rate',
      originalText,
      reportPath
    })

    expect(result.targets).toHaveLength(1)
    expect(paragraphs[1]).toContain(result.targets[0]?.sourceExcerpt || '')
    expect(result.targets[0]?.score).toBe(31)
  })
})
