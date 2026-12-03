import { describe, expect, it } from 'vitest'

import { ServerLogBuffer } from '../mcp/ServerLogBuffer'

const line = (message: string) => ({ timestamp: Date.now(), level: 'info' as const, message })

describe('ServerLogBuffer (per-server log lines)', () => {
  it('drops the oldest lines once a server exceeds its capacity', () => {
    const buffer = new ServerLogBuffer(2)
    for (const message of ['one', 'two', 'three']) buffer.append('srv', line(message))

    expect(buffer.get('srv').map((entry) => entry.message)).toEqual(['two', 'three'])
  })

  it('keeps servers apart and forgets a removed one', () => {
    const buffer = new ServerLogBuffer()
    buffer.append('a', line('from a'))
    buffer.append('b', line('from b'))
    buffer.remove('a')

    expect(buffer.get('a')).toEqual([])
    expect(buffer.get('b').map((entry) => entry.message)).toEqual(['from b'])
  })

  it('hands out copies, so callers cannot change what is stored', () => {
    const buffer = new ServerLogBuffer()
    buffer.append('srv', line('kept'))
    buffer.get('srv').push(line('injected'))

    expect(buffer.get('srv')).toHaveLength(1)
  })
})
