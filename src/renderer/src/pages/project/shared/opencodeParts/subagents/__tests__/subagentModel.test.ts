import { describe, expect, it } from 'vitest'

import type { OpenCodeToolMessagePart } from '../../../../plan-mode/openCodeMessageParts'
import {
  buildSubagentTaskCardModel,
  countSubagentToolCalls,
  formatSubagentElapsed,
  formatTokenCount,
  isSubagentTaskPart,
  readChildSessionStatus,
  resolveSubagentChildSessionId,
  shouldShowSubagentAgentTag,
  sumSessionTokens
} from '../subagentModel'

const names = { 'literature-search': '文献检索' }

function taskPart(overrides: Partial<OpenCodeToolMessagePart> = {}): OpenCodeToolMessagePart {
  return {
    id: 'part-1',
    type: 'tool',
    toolCallId: 'call-1',
    toolName: 'Task',
    status: 'done',
    input: {
      subagent_type: 'literature-search',
      description: 'Find recent papers on underwater acoustic target recognition',
      prompt: 'Search for 2023-2026 papers...'
    },
    output: 'Sub-agent is working in the background. You will receive its result when it finishes.',
    providerMetadata: { sessionId: 'ses_child1' },
    ...overrides
  }
}

describe('task part → card model', () => {
  it('reads the child session id from history metadata, live raw parts and V1 output', () => {
    expect(resolveSubagentChildSessionId(taskPart())).toBe('ses_child1')
    expect(
      resolveSubagentChildSessionId(
        taskPart({ providerMetadata: { opencode: {}, raw: { state: { metadata: { sessionId: 'ses_live' } } } } })
      )
    ).toBe('ses_live')
    expect(
      resolveSubagentChildSessionId(
        taskPart({ providerMetadata: undefined, output: 'task_id: ses_v1abc (for resuming)\n\n<task_result>' })
      )
    ).toBe('ses_v1abc')
    expect(resolveSubagentChildSessionId(taskPart({ providerMetadata: undefined, output: 'done' }))).toBeUndefined()
  })

  it('maps a background task before the child session loads to running', () => {
    const model = buildSubagentTaskCardModel(taskPart(), { agentNames: names })
    expect(model).toMatchObject({
      agentId: 'literature-search',
      agentName: '文献检索',
      background: true,
      childSessionId: 'ses_child1',
      description: 'Find recent papers on underwater acoustic target recognition',
      prompt: 'Search for 2023-2026 papers...',
      status: 'running'
    })
  })

  it('follows the child session status, times and tool count', () => {
    const running = buildSubagentTaskCardModel(taskPart(), {
      agentNames: names,
      session: { id: 'ses_child1', time: { created: 1000, updated: 5000 }, easyidea: { status: 'running' } },
      toolCallCount: 3
    })
    expect(running).toMatchObject({ status: 'running', startedAt: 1000, finishedAt: undefined, toolCallCount: 3 })

    const done = buildSubagentTaskCardModel(taskPart(), {
      session: {
        id: 'ses_child1',
        time: { created: 1000, updated: 9000 },
        easyidea: { status: 'idle', tokens: { input: 500, output: 100, reasoning: 0, cache: { read: 400, write: 0 } } }
      }
    })
    expect(done).toMatchObject({
      status: 'done',
      startedAt: 1000,
      finishedAt: 9000,
      agentName: 'literature-search',
      totalTokens: 1000
    })

    const failed = buildSubagentTaskCardModel(taskPart(), {
      session: { id: 'ses_child1', time: { created: 1000, updated: 2000 }, easyidea: { status: 'failed' } }
    })
    expect(failed.status).toBe('failed')
  })

  it('shows a sub-agent the user stopped as stopped, not done', () => {
    // after Stop the engine leaves the child idle with the outcome `interrupted`
    const stopped = buildSubagentTaskCardModel(taskPart(), {
      session: {
        id: 'ses_child1',
        time: { created: 1000, updated: 4000 },
        easyidea: { status: 'idle', outcome: 'interrupted' }
      }
    })
    expect(stopped).toMatchObject({ status: 'stopped', finishedAt: 4000 })
    expect(readChildSessionStatus({ easyidea: { status: 'idle', outcome: 'succeeded' } })).toBe('done')
  })

  it('handles starting, launch errors, synchronous V1 tasks and missing child sessions', () => {
    expect(
      buildSubagentTaskCardModel(taskPart({ status: 'running', providerMetadata: undefined, output: undefined })).status
    ).toBe('starting')
    expect(buildSubagentTaskCardModel(taskPart({ status: 'running' })).status).toBe('running')
    expect(
      buildSubagentTaskCardModel(taskPart({ status: 'error' }), {
        session: { easyidea: { status: 'running' } }
      }).status
    ).toBe('failed')
    // V1 sidecar: the task tool returns when the sub-agent is done
    expect(buildSubagentTaskCardModel(taskPart({ output: '<task_result>found 5 papers</task_result>' })).status).toBe(
      'done'
    )
    expect(buildSubagentTaskCardModel(taskPart(), { sessionUnavailable: true }).status).toBe('done')
  })

  it('accepts the V2 `agent` input and recognises task parts but not noop ones', () => {
    const part = taskPart({ input: { agent: 'data-analysis', description: 'Fit the model' } })
    expect(buildSubagentTaskCardModel(part).agentId).toBe('data-analysis')
    expect(isSubagentTaskPart(part)).toBe(true)
    expect(isSubagentTaskPart({ toolName: 'task', input: { subagent_type: 'literature-search' } })).toBe(true)
    expect(isSubagentTaskPart({ toolName: 'Task', input: { subagent_type: 'noop' } })).toBe(false)
    expect(isSubagentTaskPart({ toolName: 'Read', input: {} })).toBe(false)
  })
})

describe('child sessions', () => {
  it('counts tool calls without hidden noop tasks', () => {
    const messages = [
      { info: { role: 'user' }, parts: [{ type: 'text', text: 'task' }] },
      {
        info: { role: 'assistant' },
        parts: [
          { type: 'tool', tool: 'read', state: { status: 'completed' } },
          { type: 'text', text: 'reading' },
          { type: 'tool', tool: 'task', state: { status: 'completed', input: { subagent_type: 'noop' } } }
        ]
      },
      { info: { role: 'assistant' }, parts: [{ type: 'tool', tool: 'grep', state: { status: 'running' } }] }
    ]
    expect(countSubagentToolCalls(messages)).toBe(2)
    expect(countSubagentToolCalls(undefined)).toBe(0)
  })

  it('formats elapsed time', () => {
    expect(formatSubagentElapsed(undefined)).toBe('')
    expect(formatSubagentElapsed(12_400)).toBe('12s')
    expect(formatSubagentElapsed(185_000)).toBe('3m 5s')
    expect(formatSubagentElapsed(298_000)).toBe('4m 58s')
    expect(formatSubagentElapsed(3_720_000)).toBe('1h 2m')
    expect(formatSubagentElapsed(43_451_000)).toBe('12h 4m')
  })

  it('sums tokens and formats token counts', () => {
    expect(sumSessionTokens({ input: 1000, output: 200, reasoning: 50, cache: { read: 4000, write: 100 } })).toBe(5350)
    expect(sumSessionTokens({ input: 10 })).toBe(10)
    expect(sumSessionTokens(undefined)).toBeUndefined()
    expect(formatTokenCount(undefined)).toBe('')
    expect(formatTokenCount(950)).toBe('950')
    expect(formatTokenCount(12_000)).toBe('12k')
    expect(formatTokenCount(12_345)).toBe('12.3k')
    expect(formatTokenCount(528_400)).toBe('528.4k')
    expect(formatTokenCount(999_960)).toBe('1M')
    expect(formatTokenCount(1_234_567)).toBe('1.2M')
  })

  it('tags only non-general agent types', () => {
    expect(shouldShowSubagentAgentTag('general')).toBe(false)
    expect(shouldShowSubagentAgentTag('')).toBe(false)
    expect(shouldShowSubagentAgentTag('literature-search')).toBe(true)
  })
})
