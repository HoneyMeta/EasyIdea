import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

vi.mock('../ScopedSkillService', () => ({
  ScopedSkillService: {
    createLocal: vi.fn(),
    readContent: vi.fn()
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

import { buildWritableLatexTemplateList, LATEX_TEMPLATES } from '../../pages/project/writing/latexTemplates'
import { BuiltInSkillService } from '../BuiltInSkillService'

const repoRoot = path.resolve(__dirname, '../../../../..')
const crossToolSource = fs.readFileSync(
  path.join(repoRoot, 'src/renderer/src/pages/project/cross-generate/crossGenerateTools.ts'),
  'utf8'
)
const workbenchToolSource = fs.readFileSync(
  path.join(repoRoot, 'src/renderer/src/services/ProjectWorkbenchMcpTools.ts'),
  'utf8'
)

const RESEARCH_SKILLS = [
  'builtin-presubmission-check',
  'builtin-reviewer-response',
  'builtin-mock-review',
  'builtin-literature-review',
  'builtin-thesis-format-check'
]

function getDefinition(filename: string) {
  const definition = BuiltInSkillService.listDefinitions().find((candidate) => candidate.filename === filename)
  expect(definition, filename).toBeDefined()
  return definition!
}

describe('research workflow built-in skills', () => {
  it.each(RESEARCH_SKILLS)('%s only lists tools that exist', (filename) => {
    const definition = getDefinition(filename)
    expect(definition.tools?.length).toBeGreaterThan(0)
    for (const tool of definition.tools || []) {
      const defined = crossToolSource.includes(`name: '${tool}'`) || workbenchToolSource.includes(`name: '${tool}'`)
      expect(defined, `${filename} -> ${tool}`).toBe(true)
    }
  })

  it.each(RESEARCH_SKILLS)('%s forbids invented content', (filename) => {
    expect(getDefinition(filename).body).toMatch(/不编造|不要编造|绝不编造|不能编造/)
  })

  it('registers the Chinese thesis and proposal templates for the writing module', () => {
    const ids = buildWritableLatexTemplateList().map((template) => template.id)
    expect(ids).toEqual(expect.arrayContaining(['ctex_article', 'cn_thesis', 'cn_proposal']))
    expect(LATEX_TEMPLATES.cn_thesis.recipe).toBe('xelatex')
    expect(getDefinition('builtin-thesis-format-check').body).toContain('cn_thesis')
  })

  it('bundles the geng-skills scripts for the pre-submission check', () => {
    const definition = getDefinition('builtin-presubmission-check')
    expect(definition.resourceDir).toBe('geng-integrity')
    const resourceDir = path.join(repoRoot, 'resources/builtin-skills/geng-integrity')
    for (const file of ['scripts/geng_check.py', 'references/image_red_flags.md', 'requirements.txt', 'LICENSE.txt']) {
      expect(fs.existsSync(path.join(resourceDir, file)), file).toBe(true)
    }
    // 自查定位：不下不端结论，依赖缺失要能降级
    expect(definition.body).toContain('不下"造假/学术不端"结论')
    expect(definition.body).toContain('htmlPath=report.html')
  })

  it('makes the reviewer response quote comments from the split result', () => {
    const body = getDefinition('builtin-reviewer-response').body
    expect(body).toContain('writing_split_reviewer_comments')
    expect(body).toContain('**意见原文不要自己抄写**')
  })

  it('keeps the literature review inside the project library', () => {
    const definition = getDefinition('builtin-literature-review')
    expect(definition.moduleKeys).toEqual(['references', 'writing'])
    expect(definition.body).toContain('不引用文献库以外的文献')
    expect(definition.body).toContain('undefinedKeys 必须为空')
    const referencesGuide = BuiltInSkillService.listDefinitions().find((candidate) =>
      candidate.filename.includes('references-guide')
    )
    expect(referencesGuide?.body).toContain('(builtin-literature-review)')
  })

  it('routes the new workflows from the writing guide', () => {
    const guide = BuiltInSkillService.listDefinitions().find((candidate) =>
      candidate.filename.includes('writing-guide')
    )
    const guideBody = guide?.body || ''
    for (const filename of RESEARCH_SKILLS) {
      expect(guideBody).toContain(`(${filename})`)
    }
  })
})
