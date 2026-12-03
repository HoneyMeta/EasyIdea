import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BACKGROUND_TASK_FOCUS_EVENT,
  BackgroundTaskCenter,
  buildBackgroundTaskTitle,
  formatBackgroundTaskElapsed,
  MAX_FINISHED_BACKGROUND_TASKS
} from '../BackgroundTaskCenter'

describe('BackgroundTaskCenter', () => {
  let center: BackgroundTaskCenter

  beforeEach(() => {
    center = new BackgroundTaskCenter()
  })

  it('uses the first non-empty line of the request as title', () => {
    expect(buildBackgroundTaskTitle('\n\n  帮我复现基线\n第二行')).toBe('帮我复现基线')
    expect(buildBackgroundTaskTitle('x'.repeat(200))).toHaveLength(80)
  })

  it('formats elapsed time', () => {
    expect(formatBackgroundTaskElapsed(65_000)).toBe('1:05')
    expect(formatBackgroundTaskElapsed(3_725_000)).toBe('1:02:05')
    expect(formatBackgroundTaskElapsed(-5)).toBe('0:00')
  })

  it('tracks a turn from start to finish and notifies subscribers', () => {
    const listener = vi.fn()
    const finished = vi.fn()
    center.subscribe(listener)
    center.onTaskFinished(finished)

    const id = center.start(
      { module: 'coding', projectId: 'p1', prompt: 'run tests', route: '/project/p1/coding' },
      1000
    )
    center.update(id, { sessionId: 'ses_1' })
    center.finish(id, 'done', undefined, 6000)

    const [task] = center.getSnapshot()
    expect(task).toMatchObject({
      id,
      module: 'coding',
      projectId: 'p1',
      sessionId: 'ses_1',
      status: 'done',
      startedAt: 1000,
      finishedAt: 6000
    })
    expect(finished).toHaveBeenCalledTimes(1)
    expect(finished.mock.calls[0][0]).toMatchObject({ id, status: 'done' })
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('ignores a second finish and keeps the first outcome', () => {
    const finished = vi.fn()
    center.onTaskFinished(finished)
    const id = center.start({ module: 'writing', prompt: 'a' })
    center.finish(id, 'cancelled')
    center.finish(id, 'failed', 'late error')
    expect(center.getSnapshot()[0].status).toBe('cancelled')
    expect(finished).toHaveBeenCalledTimes(1)
  })

  it('cancels through the caller-provided stop callback only while running', () => {
    const cancel = vi.fn()
    const id = center.start({ module: 'datahub', prompt: 'draw', cancel })
    expect(center.canCancel(id)).toBe(true)
    expect(center.cancel(id)).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)

    center.finish(id, 'cancelled')
    expect(center.canCancel(id)).toBe(false)
    expect(center.cancel(id)).toBe(false)
  })

  it('caps finished tasks but never drops running ones', () => {
    const running = center.start({ module: 'coding', prompt: 'long job' })
    for (let index = 0; index < MAX_FINISHED_BACKGROUND_TASKS + 5; index += 1) {
      const id = center.start({ module: 'idea', prompt: `task ${index}` })
      center.finish(id, 'done')
    }
    const snapshot = center.getSnapshot()
    expect(snapshot.filter((task) => task.status !== 'running')).toHaveLength(MAX_FINISHED_BACKGROUND_TASKS)
    expect(snapshot.some((task) => task.id === running)).toBe(true)
    expect(snapshot[0].title).toBe(`task ${MAX_FINISHED_BACKGROUND_TASKS + 4}`)
  })

  it('clears finished tasks and keeps running ones', () => {
    const running = center.start({ module: 'coding', prompt: 'a' })
    const done = center.start({ module: 'coding', prompt: 'b' })
    center.finish(done, 'failed', 'boom')
    center.clearFinished()
    expect(center.getSnapshot().map((task) => task.id)).toEqual([running])
  })

  it('hands a focus request only to the matching module panel', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent')
    const id = center.start({ module: 'references', projectId: 'p1', sessionScopeKey: 'reference:r1', prompt: 'a' })
    center.update(id, { sessionId: 'ses_9' })
    center.requestFocus(center.getSnapshot()[0])

    expect(dispatchSpy.mock.calls.some(([event]) => event.type === BACKGROUND_TASK_FOCUS_EVENT)).toBe(true)
    expect(center.consumeFocus({ module: 'references', projectId: 'p1' })).toBeNull()
    expect(center.consumeFocus({ module: 'references', projectId: 'p1', sessionScopeKey: 'reference:r1' })).toBe(
      'ses_9'
    )
    expect(center.consumeFocus({ module: 'references', projectId: 'p1', sessionScopeKey: 'reference:r1' })).toBeNull()
    dispatchSpy.mockRestore()
  })
})
