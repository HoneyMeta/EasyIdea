import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

vi.mock('../ScopedSkillService', () => ({
  ScopedSkillService: {
    createLocal: vi.fn(),
    readContent: vi.fn(),
    uninstall: vi.fn()
  }
}))

vi.mock('../SkillBindingService', () => ({
  SkillBindingService: {
    getBinding: vi.fn(),
    remove: vi.fn(),
    upsert: vi.fn()
  }
}))

vi.mock('../referenceReaderPrompts', () => ({
  buildReferenceReaderJobSkillBody: () => '# Reference Reader Job'
}))

import {
  BUILTIN_DATAHUB_IMAGE_SKILL_FILENAME,
  BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME,
  BUILTIN_OFFICE_DOCX_SKILL_FILENAME,
  BUILTIN_OFFICE_PDF_SKILL_FILENAME,
  BUILTIN_OFFICE_PPTX_SKILL_FILENAME,
  BUILTIN_OFFICE_XLSX_SKILL_FILENAME,
  BUILTIN_REPORT_IMAGE_PPT_SKILL_FILENAME,
  BUILTIN_WRITING_AI_RATE_DETECT_SKILL_FILENAME,
  BUILTIN_WRITING_AI_REDUCE_SKILL_FILENAME,
  BuiltInSkillService
} from '../BuiltInSkillService'
import { ScopedSkillService } from '../ScopedSkillService'

const repoRoot = path.resolve(__dirname, '../../../../..')

describe('BuiltInSkillService office skills', () => {
  it('defines the HTML-first EasyIdea PPTX workflow and bundled resource directory', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === BUILTIN_OFFICE_PPTX_SKILL_FILENAME
    )

    expect(definition).toBeDefined()
    expect(definition?.resourceDir).toBe('pptx')
    expect(definition?.body).toContain('report_get_styles')
    expect(definition?.body).toContain('report_save_html_slide')
    expect(definition?.body).toContain('OpenCode Only')
    expect(definition?.body).toContain('must not call another AI model or hide nested AI reasoning inside the tool')
    expect(definition?.body).toContain('fix-and-verify cycle')
    expect(definition?.body).toContain('office_pptx_create is a plain-text fallback ONLY')
  })

  it('defines the report image-PPT workflow with image tools and sequential visual consistency rules', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === BUILTIN_REPORT_IMAGE_PPT_SKILL_FILENAME
    )

    expect(definition).toBeDefined()
    expect(definition?.moduleKeys).toEqual(['report'])
    expect(definition?.autoBind).toBe(false)
    expect(definition?.tools).toEqual(
      expect.arrayContaining([
        'report_get_styles',
        'report_save_html_slide',
        'report_replace_slide',
        'datahub_image_get_quota',
        'datahub_image_generate',
        'datahub_image_edit',
        'datahub_image_commit',
        'datahub_upsert_citation'
      ])
    )
    expect(definition?.body).toContain('逐页生成图片')
    expect(definition?.body).toContain('图片式 PPT 先规划 outline')
    expect(definition?.body).toContain('不要并行批量生图')
    expect(definition?.body).toContain('promptPlan.reference_transfer_rule')
    expect(definition?.body).toContain('1536x1024，是 3:2，不是 16:9')
    expect(definition?.body).toContain('report_validate_html_deck')
  })

  it('defines the DataHub image workflow with one-shot OpenCode-only planning, contract, and audit rules', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === BUILTIN_DATAHUB_IMAGE_SKILL_FILENAME
    )

    expect(definition).toBeDefined()
    expect(definition?.moduleKeys).toEqual(['datahub'])
    expect(definition?.autoBind).toBe(false)
    expect(definition?.tools).toEqual(
      expect.arrayContaining([
        'datahub_get_item',
        'datahub_image_get_quota',
        'datahub_image_generate',
        'datahub_image_edit',
        'datahub_image_commit',
        'datahub_upsert_citation'
      ])
    )
    expect(definition?.body).toContain('OpenCode Only')
    expect(definition?.body).toContain('MCP 不得嵌套调用任何文本 AI、视觉 AI 或 prompt 优化 AI')
    expect(definition?.body).toContain('OpenCode 自己的 Task 工具除外')
    expect(definition?.body).toContain('单张最终图生成/改图')
    expect(definition?.body).toContain('不要规划多抽图、候选图批量生成、S0-S7 多阶段工作流、8 张草图、6 张候选图')
    expect(definition?.body).toContain('一次性生成/改图、生成后一次性审计说明')
    expect(definition?.body).toContain('image_contract')
    expect(definition?.body).toContain('必画节点、必画关系、禁止关系、箭头方向规则、主流程面积权重、detail panel 预算')
    expect(definition?.body).toContain('finalFigureBrief')
    expect(definition?.body).toContain('figure_text_split')
    expect(definition?.body).toContain('caption_responsibility')
    expect(definition?.body).toContain('箭头只能表示真实的信息流、样本流、控制流、推理流、更新关系或流程方向')
    expect(definition?.body).toContain('主流程必须是最大视觉区域和第一阅读路径')
    expect(definition?.body).toContain('detail panel 不能压过整体框架')
    expect(definition?.body).toContain('通过 / 有小问题 / 有明显问题 / 无法完成')
    expect(definition?.body).toContain('没有看到图片，未做视觉检查')
    expect(definition?.body).not.toContain('visible_preview_checked=false')
    expect(definition?.body).toContain('不要自动二次调用 datahub_image_generate / datahub_image_edit')
  })

  it('defines the EasyIdea DOCX skill without bundled resources, and PDF/XLSX resources, with OpenCode-only deterministic workflows', () => {
    const definitions = BuiltInSkillService.listDefinitions()
    const docx = definitions.find((candidate) => candidate.filename === BUILTIN_OFFICE_DOCX_SKILL_FILENAME)
    const pdf = definitions.find((candidate) => candidate.filename === BUILTIN_OFFICE_PDF_SKILL_FILENAME)
    const xlsx = definitions.find((candidate) => candidate.filename === BUILTIN_OFFICE_XLSX_SKILL_FILENAME)

    expect(docx).toBeDefined()
    expect(docx?.resourceDir).toBeUndefined()
    expect(docx?.useResourceSkillMd).toBeUndefined()
    expect(docx?.legacyInstallMarkers?.length).toBeGreaterThan(0)
    expect(docx?.tools).toEqual(
      expect.arrayContaining([
        'office_docx_read',
        'office_docx_create',
        'office_docx_replace_text',
        'writing_docx_get_live_sessions',
        'writing_docx_execute_action',
        'writing_docx_get_capabilities',
        'writing_docx_get_context',
        'writing_docx_begin_offline_transaction',
        'writing_docx_offline_get_structure',
        'writing_docx_offline_execute_action',
        'writing_docx_commit_offline_transaction',
        'writing_docx_abort_offline_transaction',
        'writing_docx_list_targets',
        'writing_docx_save_revision',
        'writing_docx_import_report'
      ])
    )
    expect(docx?.body).toContain('OpenCode Only')
    expect(docx?.body).toContain('`.docx` is the rich-document source of truth')
    expect(docx?.body).toContain('writing_docx_save_revision')
    expect(docx?.body).toContain('`writing_docx_save_revision` is only for fixed review candidates')
    expect(docx?.body).toContain('docx.offline.text.replaceByLocator')
    expect(docx?.body).toContain('`equationInTable`')
    expect(docx?.body).toContain('must use the offline transaction workflow')
    expect(docx?.body).toContain('blockedByStructure:true')
    expect(docx?.body).toContain('blockedByCommentPreviewWorkflow:true')
    expect(docx?.body).toContain('blockedByOfflineTransaction:true')
    expect(docx?.body).toContain('EasyIdea live candidate comment preview')
    expect(docx?.body).toContain('candidateCreated:true')
    expect(docx?.body).toContain('missingCitations')
    expect(docx?.body).toContain('Legacy `.eipaper` files must be converted to DOCX first')
    expect(docx?.body).toContain('must not call another AI model or hide nested AI reasoning inside the tool')
    // closed-file office tools and the one full-document polish route
    expect(docx?.body).toContain('office_docx_create({ outputPath')
    expect(docx?.body).toContain('totalReplacements')
    expect(docx?.body).toContain(
      'writing_docx_list_targets({ filePath, kind:"polish", status:"rewriting", limit:5, offset:0 })'
    )
    expect(docx?.body).toContain('read-only, no transaction')
    expect(docx?.body).toContain('Transactions time out after 30 minutes')
    // written from scratch: no third-party scripts, unpack/XML workflow, Python, or old ONLYOFFICE behaviour
    for (const forbidden of [
      'scripts/',
      'unpack.py',
      'pack.py',
      'validate.py',
      'accept_changes.py',
      'comment.py',
      'templates/',
      'official-guide.md',
      'LICENSE.txt',
      'Anthropic',
      'python -m pip',
      'EASYIDEA_PYTHON',
      'unpackedDir',
      'docx.offline.skill.sync',
      'fixed-review-locator-read',
      'reload',
      'freeze',
      'ONLYOFFICE'
    ]) {
      expect(docx?.body, forbidden).not.toContain(forbidden)
    }

    expect(pdf?.resourceDir).toBe('pdf')
    expect(pdf?.body).toContain('forms-guide.md')
    expect(pdf?.body).toContain('scripts/pdf_form_fill.py')
    expect(pdf?.body).toContain('scripts/pdf_overlay.py')
    expect(pdf?.body).toContain('must not call another AI model or hide nested AI reasoning inside the tool')

    expect(xlsx?.resourceDir).toBe('xlsx')
    expect(xlsx?.body).toContain('scripts/xlsx_recalc.py')
    expect(xlsx?.body).toContain('scripts/xlsx_check.py')
    expect(xlsx?.body).toContain('zero known formula errors')
    expect(xlsx?.body).toContain('must not call another AI model or hide nested AI reasoning inside the tool')
  })

  describe('EasyIdea-authored PDF / PPTX / XLSX skill folders', () => {
    const officeSkills = [
      {
        filename: BUILTIN_OFFICE_PDF_SKILL_FILENAME,
        dir: 'pdf',
        files: [
          'LICENSE.txt',
          'SKILL.md',
          'forms-guide.md',
          'guide.md',
          'scripts/pdf_extract.py',
          'scripts/pdf_fonts.py',
          'scripts/pdf_form_fields.py',
          'scripts/pdf_form_fill.py',
          'scripts/pdf_info.py',
          'scripts/pdf_overlay.py',
          'scripts/pdf_pages.py',
          'scripts/pdf_render.py',
          'scripts/pdf_util.py'
        ]
      },
      {
        filename: BUILTIN_OFFICE_PPTX_SKILL_FILENAME,
        dir: 'pptx',
        files: [
          'LICENSE.txt',
          'SKILL.md',
          'create-pptxgenjs.md',
          'edit-existing.md',
          'scripts/ooxml.py',
          'scripts/pptx_outline.py',
          'scripts/pptx_render.py',
          'templates/deck_starter.mjs'
        ]
      },
      {
        filename: BUILTIN_OFFICE_XLSX_SKILL_FILENAME,
        dir: 'xlsx',
        files: [
          'LICENSE.txt',
          'SKILL.md',
          'guide.md',
          'scripts/ooxml.py',
          'scripts/xlsx_check.py',
          'scripts/xlsx_recalc.py'
        ]
      }
    ]

    const listFiles = (dir: string): string[] =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) =>
          entry.isDirectory()
            ? listFiles(path.join(dir, entry.name)).map((child) => `${entry.name}/${child}`)
            : [entry.name]
        )
        .filter((name) => !name.includes('__pycache__'))
        .sort()

    it.each(officeSkills)('$dir ships exactly the expected EasyIdea files', ({ dir, files }) => {
      const resourceDir = path.join(repoRoot, 'resources/builtin-skills', dir)
      expect(listFiles(resourceDir)).toEqual([...files].sort())
      const license = fs.readFileSync(path.join(resourceDir, 'LICENSE.txt'), 'utf8')
      expect(license).toContain('Copyright (c) 2026 HoneyMeta (EasyIdea)')
      expect(license).toContain('SPDX-License-Identifier: AGPL-3.0-only')
      for (const file of files) {
        const text = fs.readFileSync(path.join(resourceDir, file), 'utf8')
        expect(text, file).not.toMatch(/Anthropic|official-guide|markitdown/i)
      }
      for (const script of files.filter((file) => /\.(py|mjs)$/.test(file))) {
        const text = fs.readFileSync(path.join(resourceDir, script), 'utf8')
        expect(text.slice(0, 300), script).toContain('Copyright (c) 2026 HoneyMeta (EasyIdea)')
        expect(text.slice(0, 300), script).toContain('SPDX-License-Identifier: AGPL-3.0-only')
      }
    })

    it.each(officeSkills)('$dir skill text only references files that exist', ({ filename, dir }) => {
      const definition = BuiltInSkillService.listDefinitions().find((candidate) => candidate.filename === filename)
      expect(definition?.resourceDir).toBe(dir)
      const body = definition?.body ?? ''
      const referenced = [...body.matchAll(/`((?:scripts|templates)\/[\w.-]+\.(?:py|mjs)|[\w-]+\.md)/g)].map(
        (match) => match[1]
      )
      expect(referenced.length).toBeGreaterThan(2)
      for (const file of new Set(referenced)) {
        expect(fs.existsSync(path.join(repoRoot, 'resources/builtin-skills', dir, file)), file).toBe(true)
      }
      for (const forbidden of [
        'Anthropic',
        'official',
        'vendors',
        'scripts/office/',
        'markitdown',
        '`scripts/recalc.py'
      ]) {
        expect(body, forbidden).not.toContain(forbidden)
      }
    })

    it.each(officeSkills)(
      'keeps the bundled $dir SKILL.md in sync with the TypeScript definition',
      ({ filename, dir }) => {
        const definition = BuiltInSkillService.listDefinitions().find((candidate) => candidate.filename === filename)
        const skillMd = fs
          .readFileSync(path.join(repoRoot, 'resources/builtin-skills', dir, 'SKILL.md'), 'utf8')
          .replace(/\r\n/g, '\n')
        const frontmatter = skillMd.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
        const body = skillMd.slice(skillMd.indexOf('\n---\n') + 5).trim()
        const tools = [...frontmatter.matchAll(/^\s+-\s+"([^"]+)"$/gm)].map((match) => match[1])

        expect(body).toBe(definition?.body.trim())
        expect(tools).toEqual(definition?.tools)
        expect(frontmatter).toContain(`name: ${JSON.stringify(definition?.name)}`)
        expect(frontmatter).toContain(`description: ${JSON.stringify(definition?.description)}`)
      }
    )

    it('ships one identical copy of the shared OOXML helper in the PPTX and XLSX skills', () => {
      const read = (dir: string) =>
        fs.readFileSync(path.join(repoRoot, 'resources/builtin-skills', dir, 'scripts/ooxml.py'), 'utf8')
      expect(read('pptx')).toBe(read('xlsx'))
    })

    it('reinstalls office skills whose installed copy still carries the old third-party resources', async () => {
      // ensureBuiltInModuleSkills caches its promise per module instance: use fresh modules so the
      // other ensure tests in this file still see a first run.
      vi.resetModules()
      const { BuiltInSkillService: freshService } = await import('../BuiltInSkillService')
      const { ScopedSkillService: freshScoped } = await import('../ScopedSkillService')
      const officeFilenames = officeSkills.map((skill) => skill.filename)
      vi.mocked(freshScoped.readContent).mockImplementation(async ({ filename }) => {
        if (officeFilenames.includes(filename)) {
          return '---\nname: old\n---\nThis built-in skill vendors the Anthropic resources. MUST read `official-guide.md`.'
        }
        throw new Error('not installed')
      })

      try {
        await freshService.ensureBuiltInModuleSkills()

        const uninstalled = vi.mocked(freshScoped.uninstall).mock.calls.map(([options]) => options.filename)
        expect(uninstalled.sort()).toEqual([...officeFilenames].sort())
        for (const skill of officeSkills) {
          const created = vi
            .mocked(freshScoped.createLocal)
            .mock.calls.find(([options]) => options.filename === skill.filename)?.[0]
          expect(created?.resourceDir).toBe(skill.dir)
          // the new text must not match a legacy marker, or every ensure would reinstall it again
          for (const marker of ['official-guide.md', 'vendors the Anthropic', 'scripts/office/']) {
            expect(created?.content, marker).not.toContain(marker)
          }
        }
      } finally {
        // the mocked module object is shared with the rest of this file; leave no call history behind
        vi.mocked(freshScoped.uninstall).mockClear()
        vi.mocked(freshScoped.createLocal).mockClear()
        vi.mocked(freshScoped.readContent).mockReset()
      }
    })
  })

  it('defines a live DOCX workbench skill without generic source-file replacement tools', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME
    )

    expect(definition).toBeDefined()
    expect(definition?.moduleKeys).toEqual(['writing'])
    expect(definition?.resourceDir).toBe('docx-workbench-live')
    expect(definition?.useResourceSkillMd).toBe(true)
    expect(definition?.tools).toEqual(
      expect.arrayContaining([
        'writing_docx_get_capabilities',
        'writing_docx_execute_action',
        'writing_docx_get_context',
        'writing_docx_begin_offline_transaction',
        'writing_docx_offline_get_structure',
        'writing_docx_offline_execute_action',
        'writing_docx_commit_offline_transaction',
        'writing_docx_abort_offline_transaction',
        'writing_docx_get_live_sessions',
        'writing_docx_list_targets',
        'writing_docx_create_target',
        'writing_docx_get_structure',
        'writing_docx_select_target',
        'writing_docx_save_revision',
        'writing_docx_replace_image',
        'writing_docx_resolve_insert_position',
        'writing_docx_insert_image',
        'writing_docx_import_report',
        'writing_docx_accept_target',
        'writing_docx_reject_target',
        'writing_docx_retry_target'
      ])
    )
    expect(definition?.tools).not.toContain('office_docx_replace_text')
    expect(definition?.tools).not.toContain('file_replace')
    expect(definition?.body).toContain('OpenCode Only')
    expect(definition?.body).toContain('Never call office_docx_replace_text')
    expect(definition?.body).toContain('Never read the active `.docx` binary')
    expect(definition?.body).toContain('currently open DOCX')
    expect(definition?.body).toContain('unrelated chats, closed DOCX files, or standalone Office DOCX workflows')
    expect(definition?.body).toContain('easyidea-domain_writing_docx_get_context')
    expect(definition?.body).toContain('easyidea-domain_writing_docx_get_capabilities')
    expect(definition?.body).toContain('easyidea-domain_writing_docx_execute_action')
    expect(definition?.body).toContain('easyidea-domain_writing_docx_begin_offline_transaction')
    expect(definition?.body).toContain('docx.offline.equation.replaceByLocator')
    expect(definition?.body).toContain('docx.offline.table.cell.set')
    expect(definition?.body).toContain('easyidea-domain_writing_docx_get_live_sessions')
    expect(definition?.body).toContain('easyidea-domain_writing_docx_save_revision')
    expect(definition?.body).toContain('blockedByCommentPreviewWorkflow:true')
    expect(definition?.body).toContain('blockedByStructure:true')
    expect(definition?.body).toContain('blockedByOfflineTransaction:true')
    expect(definition?.body).toContain(
      'Fixed review candidates — polish, plagiarism reduction, AI-rate reduction, and imported plagiarism / AI-rate report targets — go through `easyidea-domain_writing_docx_save_revision`'
    )
    expect(definition?.body).toContain('Do not dump Skill text, tool catalogs, slash metadata JSON')
    expect(definition?.body).toContain('mathObjectVerified:true')
    expect(definition?.body).toContain('cellVerified:true')
    expect(definition?.body).toContain('exactSectionTargetVerified:true')
    expect(definition?.body).toContain('easyidea-domain_mcp_call_tool')
    expect(definition?.body).toContain('domain:easyidea-domain:writing_docx_get_context')
    expect(definition?.body).toContain('Never call invented names such as WritingDocxGetContext')
    // one consistent full-document polish route; locators are paragraph-relative
    expect(definition?.body).toContain(
      'easyidea-domain_writing_docx_list_targets({ filePath, kind:"polish", status:"rewriting", limit:5, offset:0 })'
    )
    expect(definition?.body).toContain('(read-only, no transaction)')
    expect(definition?.body).toContain('locator = { paraId, paragraphIndex, range:{start,end}, text, hash }')
    expect(definition?.body).toContain('Transactions time out after 30 minutes')
    expect(definition?.body).toContain('ONE undo step')
    for (const forbidden of [
      'fixed-review-locator-read',
      'unpackedDir',
      'documentXmlPath',
      'docx.offline.skill.sync',
      'Anthropic',
      'freeze',
      'silent reload',
      'mutationPrevented'
    ]) {
      expect(definition?.body, forbidden).not.toContain(forbidden)
    }
  })

  it('removes an old DOCX skill install that still carries copied third-party resources before rewriting it', async () => {
    vi.mocked(ScopedSkillService.readContent).mockImplementation(async ({ filename }) => {
      if (filename === BUILTIN_OFFICE_DOCX_SKILL_FILENAME) {
        return '---\nname: old\n---\nRead official-guide.md and run scripts/office/unpack.py'
      }
      throw new Error('not installed')
    })

    await BuiltInSkillService.ensureBuiltInModuleSkills()

    expect(ScopedSkillService.uninstall).toHaveBeenCalledTimes(1)
    expect(ScopedSkillService.uninstall).toHaveBeenCalledWith({
      scope: 'global',
      filename: BUILTIN_OFFICE_DOCX_SKILL_FILENAME
    })
    const docxCreate = vi
      .mocked(ScopedSkillService.createLocal)
      .mock.calls.find(([options]) => options.filename === BUILTIN_OFFICE_DOCX_SKILL_FILENAME)?.[0]
    expect(docxCreate).toBeDefined()
    expect(docxCreate?.resourceDir).toBeUndefined()
    expect(docxCreate?.content).not.toContain('scripts/office/')
  })

  it('keeps the bundled live DOCX SKILL.md in sync with the TypeScript skill body and tool list', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME
    )
    const skillMd = fs
      .readFileSync(path.join(repoRoot, 'resources/builtin-skills/docx-workbench-live/SKILL.md'), 'utf8')
      .replace(/\r\n/g, '\n')
    const frontmatter = skillMd.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
    const body = skillMd.slice(skillMd.indexOf('\n---\n') + 5).trim()
    const tools = [...frontmatter.matchAll(/^\s+-\s+"([^"]+)"$/gm)].map((match) => match[1])

    expect(body).toBe(definition?.body.trim())
    expect(tools).toEqual(definition?.tools)
    expect(frontmatter).toContain(`name: "${definition?.name}"`)
    expect(frontmatter).toContain(`description: "${definition?.description}"`)
  })

  it('defines the DOCX AI-rate detection skill as an OpenCode-only report workflow', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === BUILTIN_WRITING_AI_RATE_DETECT_SKILL_FILENAME
    )

    expect(definition).toBeDefined()
    expect(definition?.moduleKeys).toEqual(['writing'])
    expect(definition?.tools).toEqual(
      expect.arrayContaining([
        'writing_docx_ai_rate_begin_detection',
        'writing_docx_ai_rate_record_result',
        'writing_docx_ai_rate_export_report',
        'writing_docx_import_report'
      ])
    )
    expect(definition?.body).toContain('OpenCode Only')
    expect(definition?.body).toContain('MCP 工具只读取 DOCX plain text、切分片段、保存记录、生成 PDF 和导入标注')
    expect(definition?.body).toContain('traceFeatures 是确定性文本信号清单')
    expect(definition?.body).toContain('chunks/nextChunks')
    expect(definition?.body).toContain('如果 begin_detection 返回 reused:true，继续该 job，不要重新 begin_detection')
    expect(definition?.body).toContain('results 数组批量留档')
    expect(definition?.body).toContain('直到 readyToExport:true')
    expect(definition?.body).toContain('标题、关键词、目录、参考文献')
    expect(definition?.body).toContain('aigcValue < 0.30')
    expect(definition?.body).toContain('最终报告只应展示正文、摘要、结论中 aigcValue >= 0.30')
    expect(definition?.body).toContain('初始 sensitivity 为 medium')
    expect(definition?.body).toContain('high：更仔细核对 traceFeatures.riskSignals')
    expect(definition?.body).toContain('不能只因为学术正式、引用密集、技术术语多')
    expect(definition?.body).toContain('aigcValue >= 0.70')
    expect(definition?.body).toContain('writing_docx_import_report')
    expect(definition?.body).toContain('不要修改 DOCX 正文')
  })

  it('defines the DOCX AI-rate reduction skill as a signal-inversion rewrite workflow', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === BUILTIN_WRITING_AI_REDUCE_SKILL_FILENAME
    )

    expect(definition).toBeDefined()
    expect(definition?.body).toContain('reason/signals 反向消解风险')
    expect(definition?.body).toContain('AI率信号反向消解')
    expect(definition?.body).toContain('贡献清单化、意义套话、过度平滑')
    expect(definition?.body).toContain('保存前必须自检')
    expect(definition?.body).toContain('不得杜撰实验、数据、文献或结论')
  })
})
