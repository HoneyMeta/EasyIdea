import { readFile, stat } from 'node:fs/promises'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { parsePluginMetadata, parseSkillMetadata } from '../markdownParser'

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn(),
  readdir: vi.fn(),
  stat: vi.fn()
}))

vi.mock('../fileOperations', () => ({
  getDirectorySize: vi.fn(async () => 2048)
}))

// "example: user:" inside a plain scalar is invalid YAML, which forces the line-based fallback.
const brokenAgent = [
  '---',
  'name: helper',
  'description: Use when example: user: "hi"',
  'tools: ["Read", "Grep"]',
  '---',
  'Body'
].join('\n')
const brokenSkill = [
  '---',
  'name:  survey-writer ',
  'description: Use when example: user: "hi"',
  'tools: Read, Grep',
  '---',
  'Body'
].join('\n')
const cleanSkill = ['---', 'tags:', '  - review', '  - latex', 'version: 1.2.0', '---', 'Body'].join('\n')

let files: Record<string, string>
// the parser may join with either separator depending on the platform
const key = (p: string) => p.split('\\').join('/')

beforeEach(() => {
  vi.clearAllMocks()
  files = {}
  vi.mocked(stat).mockImplementation((async (p: string) => {
    if (!(key(p) in files)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return { size: files[key(p)].length }
  }) as unknown as typeof stat)
  vi.mocked(readFile).mockImplementation((async (p: string) => files[key(p)]) as unknown as typeof readFile)
})

describe('parsePluginMetadata', () => {
  it('salvages invalid front matter and keeps the fields', async () => {
    files['/abs/agents/helper.md'] = brokenAgent

    const meta = await parsePluginMetadata('/abs/agents/helper.md', 'agents/helper.md', 'agents', 'agent')

    expect(meta).toMatchObject({
      name: 'helper',
      filename: 'helper.md',
      sourcePath: 'agents/helper.md',
      category: 'agents',
      type: 'agent',
      tools: ['Read', 'Grep'],
      size: brokenAgent.length
    })
    expect(meta.description).toContain('example: user')
    expect(meta.contentHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('falls back to the file name when there is no name', async () => {
    files['/abs/commands/run-tests.md'] = 'No front matter at all'
    const meta = await parsePluginMetadata('/abs/commands/run-tests.md', 'commands/run-tests.md', 'commands', 'command')
    expect(meta.name).toBe('run-tests')
    expect(meta.tools).toBeUndefined()
  })
})

describe('parseSkillMetadata', () => {
  it('salvages invalid front matter, trims the name and splits comma lists', async () => {
    files['/abs/skills/survey/SKILL.md'] = brokenSkill

    const meta = await parseSkillMetadata('/abs/skills/survey', 'skills/survey', 'skills')

    expect(meta).toMatchObject({
      name: 'survey-writer',
      filename: 'survey',
      type: 'skill',
      tools: ['Read', 'Grep'],
      size: 2048
    })
    expect(meta.description).toContain('example: user')
  })

  it('reads lowercase skill.md, YAML lists, and defaults the name to the folder', async () => {
    files['/abs/skills/review/skill.md'] = cleanSkill

    const meta = await parseSkillMetadata('/abs/skills/review', 'skills/review', 'skills')

    expect(meta.name).toBe('review')
    expect(meta.tags).toEqual(['review', 'latex'])
    expect(meta.version).toBe('1.2.0')
  })

  it('reports a missing SKILL.md and a relative folder as plugin errors', async () => {
    await expect(parseSkillMetadata('/abs/skills/empty', 'skills/empty', 'skills')).rejects.toMatchObject({
      type: 'FILE_NOT_FOUND'
    })
    await expect(parseSkillMetadata('skills/relative', 'skills/relative', 'skills')).rejects.toMatchObject({
      type: 'INVALID_METADATA'
    })
  })
})
