import { describe, expect, it } from 'vitest'

import { positiveNumber, toLocationMcp } from '../locationConfig'

describe('positiveNumber', () => {
  it('accepts positive numbers and numeric strings (MCP timeouts of older installs)', () => {
    expect(positiveNumber(30)).toBe(30)
    expect(positiveNumber(1.5)).toBe(1.5)
    expect(positiveNumber('45')).toBe(45)
    expect(positiveNumber(' 12 ')).toBe(12)
  })

  it('rejects everything else', () => {
    for (const value of [
      0,
      -5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '',
      '  ',
      'abc',
      '0',
      '-1',
      null,
      undefined,
      {},
      []
    ]) {
      expect(positiveNumber(value)).toBeUndefined()
    }
  })
})

describe('toLocationMcp', () => {
  it('passes the timeout (ms) to both phases, also when it is a numeric string', () => {
    const servers = toLocationMcp({
      a: { type: 'remote', url: 'http://a', timeout: 60000 },
      b: { type: 'local', command: ['node', 'b.js'], timeout: '30000' },
      c: { type: 'local', command: ['c'], timeout: 'soon' }
    })
    expect(servers.a.timeout).toEqual({ catalog: 60000, execution: 60000 })
    expect(servers.b.timeout).toEqual({ catalog: 30000, execution: 30000 })
    expect(servers.c).not.toHaveProperty('timeout')
  })

  it('maps remote and local entries and skips incomplete ones', () => {
    expect(
      toLocationMcp({
        remote: { type: 'remote', url: 'http://r', headers: { A: '1' }, oauth: false, enabled: false },
        local: { type: 'local', command: ['x'], environment: { K: 'v' } },
        noUrl: { type: 'remote' },
        noCommand: { type: 'local', command: 'x' }
      })
    ).toEqual({
      remote: { type: 'remote', url: 'http://r', headers: { A: '1' }, oauth: false, disabled: true, codemode: false },
      local: { type: 'local', command: ['x'], environment: { K: 'v' }, disabled: false, codemode: false }
    })
  })
})
