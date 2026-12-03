import fs from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { buildOpenCodeEngineConfig } from '../engineConfig'

vi.mock('../agentRegistry', () => ({ listCustomAgents: vi.fn(async () => []) }))

describe('the OpenCode engine config', () => {
  it('lists the built-in skill folder even before EasyIdea has installed a skill into it', async () => {
    // a new profile: no skill folder exists until something creates it
    const created = new Set<string>()
    vi.mocked(fs.mkdirSync).mockImplementation((dir) => {
      created.add(String(dir))
      return undefined
    })
    vi.mocked(fs.statSync).mockImplementation(((dir: fs.PathLike) => {
      if (created.has(String(dir))) return { isDirectory: () => true }
      throw Object.assign(new Error(`ENOENT: ${String(dir)}`), { code: 'ENOENT' })
    }) as unknown as typeof fs.statSync)

    const config = await buildOpenCodeEngineConfig()

    expect(config.skills.map((dir: string) => dir.replace(/\\/g, '/'))).toEqual(['/mock/userData/.claude/skills'])
  })
})
