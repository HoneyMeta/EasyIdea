/**
 * Stop (`POST /session/:id/abort`) against OpenCode 2's background sub-agents. OpenCode wakes a parent
 * session again whenever one of its sub-agents goes idle, including when that sub-agent was
 * interrupted by the same Stop, so a stopped turn used to carry on unseen and keep calling the model.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { V1CompatRouter } from '../router'

type V2Event = { type: string; data: Record<string, unknown>; created?: number }

/** A fake in-process OpenCode: events are pushed by the test, session calls are recorded. */
function fakeOpenCode() {
  const queue: V2Event[] = []
  let notify: (() => void) | undefined
  const interrupted: string[] = []
  const prompted: string[] = []
  const oc = {
    events: {
      async *subscribe(_filter: unknown, { signal }: { signal: AbortSignal }) {
        while (!signal.aborted) {
          const next = queue.shift()
          if (next) {
            yield next
            continue
          }
          await new Promise<void>((resolve) => {
            notify = resolve
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
        }
      }
    },
    sessions: {
      get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID, agent: 'build', model: {} }),
      diff: async () => [],
      interrupt: async ({ sessionID }: { sessionID: string }) => {
        interrupted.push(sessionID)
      },
      prompt: async ({ sessionID }: { sessionID: string }) => {
        prompted.push(sessionID)
      }
    }
  }
  const push = (type: string, data: Record<string, unknown>) => {
    queue.push({ type, data, created: Date.now() })
    notify?.()
  }
  return { oc, push, interrupted, prompted, pending: () => queue.length }
}

let router: V1CompatRouter | undefined

afterEach(() => {
  router?.stop()
  router = undefined
})

async function setUp() {
  const fake = fakeOpenCode()
  router = new V1CompatRouter({ oc: fake.oc, version: 'test', locationConfig: { put: async () => undefined } })
  router.start()
  fake.push('session.created', { sessionID: 'ses_parent', location: { directory: 'F:/p' } })
  fake.push('session.execution.started', { sessionID: 'ses_parent' })
  fake.push('session.created', { sessionID: 'ses_child', parentID: 'ses_parent', location: { directory: 'F:/p' } })
  fake.push('session.execution.started', { sessionID: 'ses_child' })
  await vi.waitFor(() => expect(fake.pending()).toBe(0))
  return fake
}

const post = (path: string, body?: unknown) =>
  router!.handle(
    new Request(`http://opencode.local${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  )

/** Lets the event pump take the events pushed so far. */
const settle = async (fake: ReturnType<typeof fakeOpenCode>) => {
  await vi.waitFor(() => expect(fake.pending()).toBe(0))
  await new Promise((resolve) => setTimeout(resolve, 20))
}

describe('Stop on a session with a background sub-agent', () => {
  it('interrupts the session and its running sub-agent', async () => {
    const fake = await setUp()

    const response = await post('/session/ses_parent/abort')

    expect(response.status).toBe(200)
    expect(fake.interrupted).toEqual(['ses_parent', 'ses_child'])
  })

  it('interrupts the session again when the sub-agent report wakes it after the Stop', async () => {
    const fake = await setUp()
    await post('/session/ses_parent/abort')
    fake.push('session.execution.interrupted', { sessionID: 'ses_parent' })
    fake.push('session.execution.interrupted', { sessionID: 'ses_child' })

    // OpenCode delivers the child's "cancelled" report to the parent and wakes it
    fake.push('session.execution.started', { sessionID: 'ses_parent' })
    await settle(fake)

    expect(fake.interrupted).toEqual(['ses_parent', 'ses_child', 'ses_parent'])
  })

  it('also stops a sub-agent of the stopped turn that starts again', async () => {
    const fake = await setUp()
    await post('/session/ses_parent/abort')

    fake.push('session.execution.started', { sessionID: 'ses_child' })
    await settle(fake)

    expect(fake.interrupted).toEqual(['ses_parent', 'ses_child', 'ses_child'])
  })

  it('lets the session run again once the user sends a new prompt', async () => {
    const fake = await setUp()
    await post('/session/ses_parent/abort')
    fake.push('session.execution.interrupted', { sessionID: 'ses_parent' })

    const response = await post('/session/ses_parent/prompt_async', { parts: [{ type: 'text', text: 'go on' }] })
    expect(response.status).toBe(204)
    fake.push('session.execution.started', { sessionID: 'ses_parent' })
    fake.push('session.execution.started', { sessionID: 'ses_child' })
    await settle(fake)

    expect(fake.prompted).toEqual(['ses_parent'])
    expect(fake.interrupted).toEqual(['ses_parent', 'ses_child'])
  })

  it('leaves runs alone that nobody stopped', async () => {
    const fake = await setUp()

    fake.push('session.execution.succeeded', { sessionID: 'ses_parent' })
    fake.push('session.execution.started', { sessionID: 'ses_parent' })
    await settle(fake)

    expect(fake.interrupted).toEqual([])
  })
})
