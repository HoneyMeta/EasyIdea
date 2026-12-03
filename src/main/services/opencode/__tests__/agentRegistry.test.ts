import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  applyReadOnlyPermissions,
  isReadOnlyPermissionSet,
  OPENCODE_AGENT_ID_PATTERN,
  validateOpenCodeAgentId
} from '@shared/openCodeAgents'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  deleteCustomAgent,
  listAgents,
  OPENCODE_V2_AGENTS_DIR,
  parseAgentMarkdown,
  saveCustomAgent,
  serializeAgentMarkdown
} from '../agentRegistry'
import { buildSubagentDispatchGuidance, EASYIDEA_BUILTIN_SUBAGENTS } from '../builtinAgents'

vi.unmock('node:fs')
vi.unmock('node:os')
vi.unmock('node:path')

describe('agent frontmatter', () => {
  it('parses V2 frontmatter, permissions and the system prompt body', () => {
    const parsed = parseAgentMarkdown(
      [
        '﻿---',
        'description: Reviews methods sections',
        'mode: subagent',
        'model: openai/gpt-5',
        'color: "#2563eb"',
        'name: 方法审稿',
        'temperature: 0.2',
        'permissions:',
        '  - action: edit',
        '    resource: "*"',
        '    effect: deny',
        '  - action: shell',
        '    effect: deny',
        '  - action: webfetch',
        '    resource: "*"',
        '    effect: maybe',
        '---',
        '',
        'You review methods.',
        'Be concise.',
        ''
      ].join('\r\n')
    )

    expect(parsed).toMatchObject({
      color: '#2563eb',
      description: 'Reviews methods sections',
      mode: 'subagent',
      model: 'openai/gpt-5',
      name: '方法审稿',
      system: 'You review methods.\nBe concise.'
    })
    // rules with an unknown effect are dropped; a missing resource means "*"
    expect(parsed.permissions).toEqual([
      { action: 'edit', resource: '*', effect: 'deny' },
      { action: 'shell', resource: '*', effect: 'deny' }
    ])
    expect(parsed.extra).toEqual({ temperature: 0.2 })
    expect(isReadOnlyPermissionSet(parsed.permissions)).toBe(true)
  })

  it('treats a file without frontmatter as a bare system prompt', () => {
    expect(parseAgentMarkdown('Just a prompt\n')).toMatchObject({ description: '', system: 'Just a prompt' })
  })

  it('round-trips through serializeAgentMarkdown', () => {
    const text = serializeAgentMarkdown({
      color: '#16a34a',
      description: 'Finds things: quickly, and "quietly"',
      extra: { temperature: 0.1 },
      mode: 'subagent',
      name: '查找',
      permissions: [{ action: 'edit', resource: '*', effect: 'deny' }],
      system: 'Line one\n\nLine two'
    })

    expect(text.startsWith('---\n')).toBe(true)
    expect(text).toContain('mode: subagent')
    expect(parseAgentMarkdown(text)).toEqual({
      color: '#16a34a',
      description: 'Finds things: quickly, and "quietly"',
      extra: { temperature: 0.1 },
      mode: 'subagent',
      model: undefined,
      name: '查找',
      permissions: [{ action: 'edit', resource: '*', effect: 'deny' }],
      system: 'Line one\n\nLine two'
    })
  })
})

describe('agent id validation', () => {
  it('accepts lowercase ids with digits and hyphens', () => {
    expect(validateOpenCodeAgentId('method-reviewer')).toBeNull()
    expect(validateOpenCodeAgentId('a1')).toBeNull()
    expect(validateOpenCodeAgentId(`a${'b'.repeat(40)}`)).toBeNull()
  })

  it('rejects empty, malformed and too long ids', () => {
    expect(validateOpenCodeAgentId('')).toBe('empty')
    expect(validateOpenCodeAgentId('a')).toBe('invalid')
    expect(validateOpenCodeAgentId('-abc')).toBe('invalid')
    expect(validateOpenCodeAgentId('Abc')).toBe('invalid')
    expect(validateOpenCodeAgentId('my_agent')).toBe('invalid')
    expect(validateOpenCodeAgentId('../evil')).toBe('invalid')
    expect(validateOpenCodeAgentId(`a${'b'.repeat(41)}`)).toBe('invalid')
  })

  it('rejects OpenCode agents and built-in sub-agents', () => {
    for (const id of ['build', 'plan', 'general', 'explore']) {
      expect(validateOpenCodeAgentId(id)).toBe('reserved')
    }
    expect(validateOpenCodeAgentId('literature-search', ['literature-search'])).toBe('builtin')
  })

  it('toggles read-only rules without dropping hand-written rules', () => {
    const custom = [{ action: 'webfetch', resource: '*', effect: 'ask' as const }]
    const readOnly = applyReadOnlyPermissions(custom, true)
    expect(isReadOnlyPermissionSet(readOnly)).toBe(true)
    expect(readOnly).toContainEqual(custom[0])
    expect(applyReadOnlyPermissions(readOnly, false)).toEqual(custom)
    expect(applyReadOnlyPermissions(undefined, false)).toBeUndefined()
  })
})

describe('built-in sub-agents', () => {
  it('have valid unique ids, descriptions and read-only rules where needed', () => {
    const ids = EASYIDEA_BUILTIN_SUBAGENTS.map((agent) => agent.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(7)
    for (const agent of EASYIDEA_BUILTIN_SUBAGENTS) {
      expect(agent.id).toMatch(OPENCODE_AGENT_ID_PATTERN)
      expect(validateOpenCodeAgentId(agent.id)).toBeNull()
      expect(agent.mode).toBe('subagent')
      expect(agent.name).toBeTruthy()
      expect(agent.description.length).toBeGreaterThan(80)
      expect(agent.system).toBeTruthy()
      expect(agent.color).toMatch(/^#[0-9a-f]{6}$/i)
    }
    for (const id of ['presubmit-check', 'code-review', 'quick-explore']) {
      const agent = EASYIDEA_BUILTIN_SUBAGENTS.find((item) => item.id === id)
      expect(isReadOnlyPermissionSet(agent?.permissions)).toBe(true)
    }
  })

  it('builds dispatch guidance that lists agents and asks to wait for background results', () => {
    const guidance = buildSubagentDispatchGuidance(EASYIDEA_BUILTIN_SUBAGENTS)
    for (const agent of EASYIDEA_BUILTIN_SUBAGENTS) {
      expect(guidance).toContain(`- ${agent.id}: `)
    }
    expect(guidance).toMatch(/in parallel/)
    expect(guidance).toMatch(/background/)
    // ad-hoc `general` sub-agents are always available: the guidance stays, without the agent list
    const adHocOnly = buildSubagentDispatchGuidance([{ id: 'noop', description: 'x' }])
    expect(adHocOnly).toMatch(/agent: `general`/)
    expect(adHocOnly).not.toMatch(/Specialized agents/)
    expect(adHocOnly).not.toContain('- noop:')
  })
})

describe('custom agent files', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-agents-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('uses the OpenCode 2 config directory under ~/.easyidea', () => {
    expect(OPENCODE_V2_AGENTS_DIR).toBe(path.join(os.homedir(), '.easyidea', 'opencode-v2', 'config', 'agents'))
  })

  it('creates, updates, lists and deletes an agent', async () => {
    const created = await saveCustomAgent(
      {
        mode: 'create',
        id: 'method-reviewer',
        name: '方法审稿',
        description: 'Reviews the methods section of a manuscript.',
        system: 'Check the methods.',
        readOnly: true
      },
      dir
    )
    expect(created).toMatchObject({ builtin: false, id: 'method-reviewer', name: '方法审稿', readOnly: true })
    expect(created.color).toMatch(/^#/)

    const filePath = path.join(dir, 'method-reviewer.md')
    const text = fs.readFileSync(filePath, 'utf8')
    expect(text).toContain('mode: subagent')
    expect(text).toContain('action: shell')

    // a hand-added key survives an edit from the settings page
    fs.writeFileSync(filePath, text.replace('mode: subagent', 'mode: subagent\ntemperature: 0.3'))

    await expect(
      saveCustomAgent({ mode: 'create', id: 'method-reviewer', description: 'x', system: 'y', readOnly: false }, dir)
    ).rejects.toThrow(/exists/)

    const updated = await saveCustomAgent(
      {
        mode: 'update',
        id: 'method-reviewer',
        description: 'Reviews methods and statistics.',
        system: 'Check methods and stats.',
        readOnly: false,
        color: created.color
      },
      dir
    )
    expect(updated).toMatchObject({ name: 'method-reviewer', readOnly: false, permissions: undefined })
    expect(parseAgentMarkdown(fs.readFileSync(filePath, 'utf8')).extra).toEqual({ temperature: 0.3 })

    const all = await listAgents(dir)
    expect(all.filter((agent) => agent.builtin)).toHaveLength(EASYIDEA_BUILTIN_SUBAGENTS.length)
    expect(all.find((agent) => agent.id === 'method-reviewer')).toMatchObject({
      description: 'Reviews methods and statistics.',
      system: 'Check methods and stats.'
    })

    await deleteCustomAgent('method-reviewer', dir)
    expect(fs.existsSync(filePath)).toBe(false)
    await expect(deleteCustomAgent('method-reviewer', dir)).rejects.toThrow(/not_found/)
  })

  it('refuses invalid, reserved and built-in ids and empty fields', async () => {
    const base = { mode: 'create' as const, description: 'd', system: 's', readOnly: false }
    await expect(saveCustomAgent({ ...base, id: 'Bad Id' }, dir)).rejects.toThrow(/invalid_id/)
    await expect(saveCustomAgent({ ...base, id: 'general' }, dir)).rejects.toThrow(/reserved_id/)
    await expect(saveCustomAgent({ ...base, id: 'literature-search' }, dir)).rejects.toThrow(/reserved_id/)
    await expect(saveCustomAgent({ ...base, id: 'ok-id', description: ' ' }, dir)).rejects.toThrow(/empty_description/)
    await expect(saveCustomAgent({ ...base, id: 'ok-id', system: '' }, dir)).rejects.toThrow(/empty_system/)
    await expect(saveCustomAgent({ ...base, mode: 'update', id: 'ok-id' }, dir)).rejects.toThrow(/not_found/)
    await expect(deleteCustomAgent('literature-search', dir)).rejects.toThrow(/builtin_readonly/)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('lists nothing custom when the directory does not exist and ignores files shadowing built-ins', async () => {
    expect((await listAgents(path.join(dir, 'missing'))).every((agent) => agent.builtin)).toBe(true)

    fs.writeFileSync(path.join(dir, 'literature-search.md'), '---\ndescription: fake\nmode: subagent\n---\nfake')
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not an agent')
    const all = await listAgents(dir)
    expect(all.filter((agent) => agent.id === 'literature-search')).toHaveLength(1)
    expect(all.find((agent) => agent.id === 'literature-search')?.builtin).toBe(true)
    expect(all.some((agent) => agent.id === 'notes')).toBe(false)
  })
})
