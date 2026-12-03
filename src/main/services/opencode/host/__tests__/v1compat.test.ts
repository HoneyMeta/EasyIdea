import { afterEach, describe, expect, it, vi } from 'vitest'

import { toV1Messages, toV1Question, toV2FormAnswer, toV2PromptTexts } from '../v1compat/convert'
import { V1EventTranslator } from '../v1compat/events'
import { toV1ToolInput, toV2PermissionRules } from '../v1compat/names'

const ev = (type: string, data: Record<string, unknown>, created = 1) => ({ type, data, created })

describe('v1compat names', () => {
  it('maps V1 rules and tool toggles to V2 permission rules', () => {
    expect(toV2PermissionRules([{ permission: 'bash', pattern: 'git *', action: 'ask' }])).toEqual([
      { action: 'shell', resource: 'git *', effect: 'ask' }
    ])
    expect(toV2PermissionRules({ '*': true, task: false, write: false })).toEqual([
      { action: '*', resource: '*', effect: 'allow' },
      { action: 'subagent', resource: '*', effect: 'deny' },
      { action: 'edit', resource: '*', effect: 'deny' }
    ])
  })

  it('mirrors V2 inputs under their V1 names', () => {
    expect(toV1ToolInput('read', { path: 'a.txt' })).toMatchObject({ path: 'a.txt', filePath: 'a.txt' })
    expect(toV1ToolInput('subagent', { agent: 'literature-search', prompt: 'p' })).toMatchObject({
      subagent_type: 'literature-search'
    })
  })
})

describe('v1compat prompts', () => {
  it('keeps the user question visible when the turn starts with EasyIdea hidden context', () => {
    const hidden =
      '## EasyIdea Hidden Context\n\nThe following context is internal to EasyIdea.\n\n### easyidea-visible-context.md'
    const prompt = toV2PromptTexts([
      { type: 'text', text: hidden },
      { type: 'text', text: '这个节点应包含哪两类数据？' },
      { type: 'file', url: 'file:///a.png' }
    ])
    // the model still reads both parts, in order
    expect(prompt.text).toBe(`${hidden}\n\n这个节点应包含哪两类数据？`)
    expect(prompt.texts).toEqual([
      { text: hidden, synthetic: true },
      { text: '这个节点应包含哪两类数据？', synthetic: false }
    ])
    // ...and history splits them again, so the chat shows the question and hides the context
    const [user] = toV1Messages(
      [
        {
          id: 'msg_u',
          type: 'user',
          time: { created: 1 },
          text: prompt.text,
          metadata: { easyidea: { texts: prompt.texts } }
        }
      ],
      { sessionID: 'ses_1' }
    )
    expect(user.parts.map((part) => [part.text, part.synthetic === true])).toEqual([
      [hidden, true],
      ['这个节点应包含哪两类数据？', false]
    ])
  })

  it('stores no part record for plain prompts', () => {
    expect(toV2PromptTexts([{ type: 'text', text: 'hello' }])).toEqual({ text: 'hello' })
    expect(
      toV2PromptTexts([
        { type: 'text', text: 'ctx', synthetic: true },
        { type: 'text', text: 'q' }
      ]).texts
    ).toEqual([
      { text: 'ctx', synthetic: true },
      { text: 'q', synthetic: false }
    ])
  })
})

describe('v1compat history conversion', () => {
  it('converts user, synthetic, assistant tool and sub-agent messages', () => {
    const messages = toV1Messages(
      [
        {
          id: 'msg_1',
          type: 'user',
          time: { created: 1 },
          text: 'context\n\nhello',
          metadata: {
            easyidea: {
              texts: [
                { text: 'context', synthetic: true },
                { text: 'hello', synthetic: false }
              ]
            }
          }
        },
        {
          id: 'msg_2',
          type: 'assistant',
          time: { created: 2, completed: 3 },
          agent: 'build',
          model: { providerID: 'p', id: 'm' },
          finish: 'tool-calls',
          content: [
            {
              type: 'tool',
              id: 'call_1',
              name: 'subagent',
              state: {
                status: 'completed',
                input: { agent: 'literature-search', description: 'd', prompt: 'p' },
                content: [{ type: 'text', text: 'working in the background' }],
                metadata: { sessionID: 'ses_child', status: 'running' }
              },
              time: { created: 2, completed: 3 }
            }
          ]
        },
        { id: 'msg_3', type: 'synthetic', time: { created: 4 }, text: '<background-result kind="subagent">' },
        { id: 'msg_4', type: 'idle', time: { created: 5 } }
      ],
      { sessionID: 'ses_1', directory: 'F:/p' }
    )

    expect(messages.map((m) => m.info.role)).toEqual(['user', 'assistant', 'user'])
    expect(messages[0].parts.map((p) => [p.text, p.synthetic === true])).toEqual([
      ['context', true],
      ['hello', false]
    ])
    const task = messages[1].parts.find((p) => p.type === 'tool')!
    expect(task.tool).toBe('task')
    expect(task.state.input.subagent_type).toBe('literature-search')
    expect(task.state.metadata.sessionId).toBe('ses_child')
    expect(messages[1].info.parentID).toBe('msg_1')
    expect(messages[2].parts[0].synthetic).toBe(true)
  })

  it('hides the model-facing sub-agent prefix in a child session', () => {
    const [first] = toV1Messages(
      [
        {
          id: 'msg_1',
          type: 'user',
          time: { created: 1 },
          text: 'You are a subagent spawned by another session.\nfind papers'
        }
      ],
      { sessionID: 'ses_child' }
    )
    expect(first.parts[0].text).toBe('find papers')
  })
})

describe('v1compat questions', () => {
  const form = {
    id: 'frm_1',
    sessionID: 'ses_1',
    title: 'Choice',
    fields: [
      {
        key: 'q0',
        type: 'string',
        title: 'Choice',
        description: 'Pick one',
        options: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' }
        ]
      }
    ]
  }

  it('turns a form into a V1 question and maps the answer back', () => {
    const question = toV1Question(form)
    expect(question.questions[0].options.map((o: { label: string }) => o.label)).toEqual(['A', 'B'])
    expect(toV2FormAnswer(form, [['B']])).toEqual({ q0: 'b' })
  })
})

describe('v1compat event translation', () => {
  afterEach(() => vi.useRealTimers())

  const run = (translator: V1EventTranslator, events: ReturnType<typeof ev>[]) =>
    events.flatMap((event) => translator.translate(event))

  it('streams a model step as V1 message/part events', () => {
    const out = run(new V1EventTranslator(), [
      ev('session.execution.started', { sessionID: 's' }),
      ev('session.step.started', {
        sessionID: 's',
        assistantMessageID: 'msg_a',
        agent: 'build',
        model: { providerID: 'p', id: 'm' }
      }),
      ev('session.text.started', { sessionID: 's', assistantMessageID: 'msg_a', ordinal: 0 }),
      ev('session.text.delta', { sessionID: 's', assistantMessageID: 'msg_a', ordinal: 0, delta: 'Hi' }),
      ev('session.text.ended', { sessionID: 's', assistantMessageID: 'msg_a', ordinal: 0, text: 'Hi' }),
      ev('session.step.ended', {
        sessionID: 's',
        assistantMessageID: 'msg_a',
        finish: 'stop',
        tokens: { input: 1, output: 1 }
      }),
      ev('session.execution.succeeded', { sessionID: 's' })
    ])
    expect(out.map((e) => e.type)).toEqual([
      'session.status',
      'message.updated',
      'message.part.updated',
      'message.part.updated',
      'message.part.delta',
      'message.part.updated',
      'message.part.updated',
      'message.updated',
      'session.status',
      'session.idle'
    ])
    expect(out.find((e) => e.type === 'message.part.delta')!.properties.delta).toBe('Hi')
  })

  it('keeps the parent turn open until its background sub-agents report back', () => {
    vi.useFakeTimers()
    const emitted: string[] = []
    const translator = new V1EventTranslator({ emit: (events) => emitted.push(...events.map((e) => e.type)) })
    const types = (events: ReturnType<typeof ev>[]) => run(translator, events).map((e) => e.type)

    types([
      ev('session.execution.started', { sessionID: 'parent' }),
      ev('session.created', { sessionID: 'child', parentID: 'parent', location: { directory: 'F:/p' } })
    ])
    // The parent's round ends while the child still runs: no idle yet.
    expect(types([ev('session.execution.succeeded', { sessionID: 'parent' })])).not.toContain('session.idle')
    // The child finishes; the parent resumes with the report and then really goes idle.
    types([
      ev('session.execution.started', { sessionID: 'child' }),
      ev('session.execution.succeeded', { sessionID: 'child' })
    ])
    types([ev('session.execution.started', { sessionID: 'parent' })])
    expect(types([ev('session.execution.succeeded', { sessionID: 'parent' })])).toContain('session.idle')

    // If the parent never resumes after its last child, it is released after the grace period.
    types([
      ev('session.execution.started', { sessionID: 'p2' }),
      ev('session.created', { sessionID: 'c2', parentID: 'p2' }),
      ev('session.execution.succeeded', { sessionID: 'p2' }),
      ev('session.execution.succeeded', { sessionID: 'c2' })
    ])
    expect(emitted).not.toContain('session.idle')
    vi.advanceTimersByTime(20_000)
    expect(emitted).toContain('session.idle')
  })
})
