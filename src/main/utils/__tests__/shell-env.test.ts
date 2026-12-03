import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { appendEasyIdeaBinToPath } from '../shell-env'

vi.unmock('node:path')

const onWindows = process.platform === 'win32'
const sep = onWindows ? ';' : ':'
const home = onWindows ? 'C:\\Users\\me' : '/home/me'
const bin = path.join(home, '.easyidea', 'bin')

describe('appendEasyIdeaBinToPath', () => {
  it('appends the bin folder once, after the existing entries', () => {
    const env: Record<string, string> = { HOME: home, PATH: ['/a', '', ' /b ', '/a'].join(sep) }
    appendEasyIdeaBinToPath(env)
    expect(env.PATH).toBe(['/a', '/b', bin].join(sep))

    appendEasyIdeaBinToPath(env)
    expect(env.PATH).toBe(['/a', '/b', bin].join(sep))
  })

  it('keeps the original spelling of the PATH key', () => {
    const env: Record<string, string> = { USERPROFILE: home, Path: 'x' }
    appendEasyIdeaBinToPath(env)
    expect(env.Path).toBe(['x', bin].join(sep))
    if (onWindows) expect(env.PATH).toBeUndefined()
    else expect(env.PATH).toBe(env.Path)
  })

  it('creates PATH when there is none', () => {
    const env: Record<string, string> = { HOME: home }
    appendEasyIdeaBinToPath(env)
    expect(env[onWindows ? 'Path' : 'PATH']).toBe(bin)
  })

  it.skipIf(!onWindows)('treats Windows entries case-insensitively', () => {
    const env: Record<string, string> = { HOME: home, Path: `${bin.toUpperCase()};C:\\Tools` }
    appendEasyIdeaBinToPath(env)
    expect(env.Path).toBe(`${bin.toUpperCase()};C:\\Tools`)
  })
})
