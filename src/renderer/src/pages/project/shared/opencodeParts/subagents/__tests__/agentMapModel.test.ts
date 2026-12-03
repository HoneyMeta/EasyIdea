import { describe, expect, it } from 'vitest'

import {
  buildAgentMapTree,
  cleanRootSessionTitle,
  flattenAgentMap,
  readAgentMapStatus,
  readContextTokens,
  readSessionModel
} from '../agentMapModel'
import { resolveAgentMapModelName } from '../agentMapModelName'

const tokens = (input: number, output = 0, read = 0) => ({
  input,
  output,
  reasoning: 0,
  cache: { read, write: 0 }
})

function child(
  id: string,
  title: string,
  options: { created: number; updated?: number; status?: string; agent?: string; tokens?: unknown } = { created: 1 }
) {
  return {
    id,
    title,
    parentID: 'ignored',
    directory: 'D:/papers',
    time: { created: options.created, updated: options.updated ?? options.created },
    easyidea: {
      status: options.status ?? 'idle',
      agent: options.agent ?? 'general',
      model: { providerID: 'easyidea', id: 'easyidea-expert-agent' },
      cost: 0,
      tokens: options.tokens ?? tokens(1000, 200, 300)
    }
  }
}

describe('agent map tree', () => {
  it('builds nested children in dispatch order and counts every sub-agent', () => {
    const tree = buildAgentMapTree({
      rootSessionId: 'ses_root',
      rootSession: {
        id: 'ses_root',
        title: 'EasyIdea · researchclaw · proj · scope · 水声小样本综述',
        easyidea: { status: 'running', model: { providerID: 'easyidea', id: 'easyidea-expert-agent' } }
      },
      contextTokens: 45_200,
      childrenByParent: {
        ses_root: [
          child('ses_b', 'Analyse results', { created: 20, status: 'running' }),
          child('ses_a', 'Search literature', { created: 10, updated: 310_000 })
        ],
        ses_a: [child('ses_a1', 'Screen 2024 papers', { created: 15, status: 'failed', updated: 50 })],
        ses_b: [],
        ses_a1: []
      }
    })

    expect(tree.total).toBe(3)
    expect(tree.running).toBe(1)
    expect(tree.root).toMatchObject({
      id: 'ses_root',
      title: '水声小样本综述',
      status: 'running',
      modelId: 'easyidea-expert-agent',
      providerId: 'easyidea',
      contextTokens: 45_200
    })
    expect(tree.root.children.map((node) => node.title)).toEqual(['Search literature', 'Analyse results'])

    const [search, analyse] = tree.root.children
    expect(search).toMatchObject({
      id: 'ses_a',
      agentId: 'general',
      status: 'done',
      startedAt: 10,
      finishedAt: 310_000,
      totalTokens: 1500,
      directory: 'D:/papers'
    })
    expect(search.children).toHaveLength(1)
    expect(search.children[0]).toMatchObject({ id: 'ses_a1', status: 'failed', finishedAt: 50 })
    // a running sub-agent has no finish time yet
    expect(analyse).toMatchObject({ status: 'running', startedAt: 20 })
    expect(analyse.finishedAt).toBeUndefined()
    expect(flattenAgentMap(tree.root.children).map((node) => node.id)).toEqual(['ses_a', 'ses_a1', 'ses_b'])
  })

  it('drops noop sub-agents, malformed entries and cycles', () => {
    const tree = buildAgentMapTree({
      rootSessionId: 'ses_root',
      childrenByParent: {
        ses_root: [
          child('ses_a', 'Real task', { created: 1 }),
          child('ses_noop', 'compat', { created: 2, agent: 'noop' }),
          { title: 'no id' } as Record<string, unknown>
        ],
        // a broken listing that points back up the tree must not loop
        ses_a: [child('ses_root', 'loop', { created: 3 }), child('ses_a', 'self', { created: 4 })]
      }
    })

    expect(tree.total).toBe(1)
    expect(tree.root.children.map((node) => node.id)).toEqual(['ses_a'])
    expect(tree.root.children[0].children).toEqual([])
    expect(tree.root).toMatchObject({ title: '', status: 'done' })
  })

  it('reads V1 title suffixes and sessions without engine fields', () => {
    const tree = buildAgentMapTree({
      rootSessionId: 'ses_root',
      childrenByParent: {
        ses_root: [{ id: 'ses_v1', title: 'Check code (@code-review subagent)', time: { created: 5 } }]
      }
    })
    expect(tree.root.children[0]).toMatchObject({ agentId: 'code-review', title: 'Check code', status: 'done' })
    expect(tree.root.children[0].totalTokens).toBeUndefined()
  })
})

describe('agent map fields', () => {
  it('maps engine status', () => {
    expect(readAgentMapStatus({ easyidea: { status: 'running' } })).toBe('running')
    expect(readAgentMapStatus({ easyidea: { status: 'idle' } })).toBe('done')
    expect(readAgentMapStatus({ easyidea: { status: 'failed' } })).toBe('failed')
    expect(readAgentMapStatus({})).toBe('done')
    expect(readAgentMapStatus(undefined)).toBe('done')
  })

  it('maps a stopped sub-agent to stopped', () => {
    expect(readAgentMapStatus({ easyidea: { status: 'idle', outcome: 'interrupted' } })).toBe('stopped')
    const tree = buildAgentMapTree({
      rootSessionId: 'root',
      childrenByParent: {
        root: [{ id: 'ses_a', time: { created: 1, updated: 2 }, easyidea: { status: 'idle', outcome: 'interrupted' } }]
      }
    })
    expect(tree.root.children[0]).toMatchObject({ status: 'stopped', finishedAt: 2 })
    expect(tree.running).toBe(0)
  })

  it('reads the model in both id spellings', () => {
    expect(readSessionModel({ easyidea: { model: { providerID: 'p', id: 'm' } } })).toEqual({
      modelId: 'm',
      providerId: 'p'
    })
    expect(readSessionModel({ easyidea: { model: { providerID: 'p', modelID: 'm2' } } })).toEqual({
      modelId: 'm2',
      providerId: 'p'
    })
    expect(readSessionModel({})).toEqual({})
  })

  it('takes context tokens from the last assistant message with tokens', () => {
    const messages = [
      { info: { role: 'assistant', tokens: tokens(9000, 100, 1000) } },
      { info: { role: 'user' } },
      { info: { role: 'assistant', tokens: tokens(12_000, 800, 33_200) } },
      { info: { role: 'assistant', tokens: tokens(0, 0, 0) } },
      { info: { role: 'user' } }
    ]
    expect(readContextTokens(messages)).toBe(45_200)
    expect(readContextTokens([])).toBeUndefined()
    expect(readContextTokens(undefined)).toBeUndefined()
  })

  it('keeps only the name part of EasyIdea session titles', () => {
    expect(cleanRootSessionTitle('EasyIdea · module-chat · p1 · writing · 引言润色')).toBe('引言润色')
    expect(cleanRootSessionTitle('EasyIdea · module-chat · p1 · writing · a · b')).toBe('a · b')
    expect(cleanRootSessionTitle('Plain title')).toBe('Plain title')
    expect(cleanRootSessionTitle(undefined)).toBe('')
  })

  it('shows the model display name when the app knows the model', () => {
    const providers = [
      { id: 'easyidea', models: [{ id: 'easyidea-expert-agent', name: '顶级模型组合 Agent' }] },
      { id: 'other', models: [{ id: 'shared-id', name: 'Other name' }] }
    ]
    expect(resolveAgentMapModelName('easyidea', 'easyidea-expert-agent', providers)).toBe('顶级模型组合 Agent')
    expect(resolveAgentMapModelName('opencode-provider', 'shared-id', providers)).toBe('Other name')
    expect(resolveAgentMapModelName('x', 'unknown-model', providers)).toBe('unknown-model')
    expect(resolveAgentMapModelName('x', undefined, providers)).toBe('')
  })
})
