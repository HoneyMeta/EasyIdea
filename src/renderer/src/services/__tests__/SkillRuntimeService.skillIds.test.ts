/**
 * The skill part of the prompt has to name skills the way OpenCode's `skill` tool accepts them.
 * OpenCode 2 registers every skill under its folder name (`.claude/skills/<folder>/SKILL.md` has the
 * id `<folder>`), and the tool takes `{ id }`; a display name such as "内置 Skill · HTML-first 汇报" or
 * the source path `easyidea-builtin:<folder>` is answered with "Unable to load skill".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  installed: [] as any[],
  contents: new Map<string, string>(),
  bindings: [] as any[]
}))

vi.mock('@renderer/databases', () => ({ db: {} }))
vi.mock('@renderer/store', () => ({
  default: { getState: () => ({ workspaceContext: { promptContext: '' } }), dispatch: () => undefined }
}))
vi.mock('../ScopedSkillService', () => ({
  ScopedSkillService: {
    listInstalled: async ({ scope }: { scope: string }) => (scope === 'global' ? h.installed : []),
    readContent: async ({ filename }: { filename: string }) => {
      const content = h.contents.get(filename)
      if (content === undefined) throw new Error(`no skill ${filename}`)
      return content
    },
    createLocal: vi.fn(),
    uninstall: vi.fn()
  }
}))
vi.mock('../SkillBindingService', () => ({
  SkillBindingService: {
    listGlobalBindings: async () => h.bindings,
    getEffectiveBindings: async () => h.bindings,
    getBinding: vi.fn(),
    upsert: vi.fn(),
    remove: vi.fn()
  }
}))
vi.mock('../WorkspaceInstructionService', () => ({
  WorkspaceInstructionService: { load: async () => ({ workspaceRoot: null, instructions: [] }) }
}))
vi.mock('../WorkspaceMcpConfigService', () => ({ WorkspaceMcpConfigService: { load: async () => null } }))
vi.mock('../referenceReaderPrompts', () => ({ buildReferenceReaderJobSkillBody: () => '# Reference Reader Job' }))

import { BuiltInSkillService } from '../BuiltInSkillService'
import { SkillRuntimeService } from '../SkillRuntimeService'

/** Installs a built-in skill the way ensureBuiltInModuleSkills does: folder = definition filename. */
function installBuiltIn(filename: string, bound: boolean) {
  const definition = BuiltInSkillService.listDefinitions().find((candidate) => candidate.filename === filename)
  expect(definition, filename).toBeDefined()
  h.installed.push({
    filename,
    type: 'skill',
    metadata: {
      filename,
      name: definition!.name,
      description: definition!.description,
      sourcePath: `easyidea-builtin:${filename}`,
      tools: definition!.tools ?? []
    }
  })
  h.contents.set(filename, `---\nname: ${JSON.stringify(definition!.name)}\n---\n\n${definition!.body}\n`)
  if (bound) {
    h.bindings.push({ scope: 'global', filename, provider: 'easyidea-builtin', enabled: true, moduleKeys: ['report'] })
  }
}

/** The entries of EasyIdea's own inventory block, as the model reads them. */
function inventoryOf(prompt: string) {
  const start = prompt.indexOf('OpenCode available skills for this turn:')
  expect(start).toBeGreaterThanOrEqual(0)
  const block = prompt.slice(start, prompt.indexOf('</available_skills>', start))
  return [...block.matchAll(/<skill>([\s\S]*?)<\/skill>/g)].map((match) => {
    const field = (key: string) => match[1].match(new RegExp(`<${key}>([\\s\\S]*?)</${key}>`))?.[1]?.trim()
    return { id: field('id'), name: field('name'), location: field('location') }
  })
}

beforeEach(() => {
  h.installed = []
  h.contents.clear()
  h.bindings = []
})

describe('skills in the prompt of a report-module turn', () => {
  it('list each skill with the id the skill tool accepts and say to pass that id', async () => {
    installBuiltIn('builtin-report-workflow', true)
    installBuiltIn('builtin-report-image-ppt-workflow', true)
    installBuiltIn('builtin-report-guide', false)

    const { promptAdditions } = await SkillRuntimeService.resolve({
      assistantId: 'a1',
      moduleKey: 'report',
      surface: 'assistant'
    })

    const inventory = inventoryOf(promptAdditions)
    expect(inventory.map((entry) => entry.id)).toEqual(['builtin-report-workflow', 'builtin-report-image-ppt-workflow'])
    expect(inventory[0].name).toBe('内置 Skill · HTML-first 汇报')
    expect(promptAdditions).not.toContain('easyidea-builtin:')
    expect(promptAdditions).toMatch(/`skill` tool[^\n]*`id` set to the skill's `<id>`/)
  })

  it('give the same rule in the module guide that is loaded with it', async () => {
    installBuiltIn('builtin-report-workflow', true)
    installBuiltIn('builtin-report-guide', false)

    const { promptAdditions } = await SkillRuntimeService.resolve({
      assistantId: 'a1',
      moduleKey: 'report',
      surface: 'assistant'
    })

    expect(promptAdditions).toContain('Loaded skills for this turn:')
    expect(promptAdditions).toContain('参数 `id` 填技能 ID')
    expect(promptAdditions).not.toContain('确切 `<name>` 为准')
  })
})

describe('the skill-loading rule of the built-in module guides', () => {
  const guides = BuiltInSkillService.listDefinitions().filter((definition) => definition.filename.endsWith('-guide'))

  it('names the id, not the display name, in the guides that carry the loading principles', () => {
    const withPrinciples = guides.filter((guide) => guide.body.includes('## 技能加载原则'))
    expect(withPrinciples.map((guide) => guide.filename)).toEqual(['builtin-writing-guide', 'builtin-report-guide'])
    for (const guide of withPrinciples) expect(guide.body, guide.filename).toContain('参数 `id` 填技能 ID')
    for (const guide of guides) expect(guide.body, guide.filename).not.toContain('确切 `<name>` 为准')
  })

  it('only routes to skill ids that exist as built-in skills', () => {
    const known = new Set(BuiltInSkillService.listDefinitions().map((definition) => definition.filename))
    for (const guide of guides) {
      const routed = [...guide.body.matchAll(/`[^`]+`\((builtin-[\w-]+)\)/g)].map((match) => match[1])
      for (const id of routed) expect(known.has(id), `${guide.filename} -> ${id}`).toBe(true)
    }
  })
})
