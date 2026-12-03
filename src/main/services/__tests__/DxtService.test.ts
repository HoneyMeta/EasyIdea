import path from 'path'
import { describe, expect, it, vi } from 'vitest'

import {
  applyPlatformOverrides,
  ensurePathWithin,
  performVariableSubstitution,
  validateArgs,
  validateCommand
} from '../DxtService'

// The main test setup fakes path.join/resolve with "/"-joining while normalize/dirname stay native, which do
// not agree on Windows. These tests are about path resolution itself, so they need the real module.
vi.unmock('node:path')
vi.unmock('path')

describe('ensurePathWithin()', () => {
  const base = '/srv/easyidea/mcp'
  const inside = (name: string) => path.resolve(`${base}/${name}`)

  it('returns the resolved path of a direct child', () => {
    expect(ensurePathWithin(base, `${base}/server-a`)).toBe(inside('server-a'))
    expect(ensurePathWithin(base, path.join(base, 'server-b'))).toBe(inside('server-b'))
    expect(ensurePathWithin(base, `${base}/数据服务`)).toBe(inside('数据服务'))
  })

  it.each([
    ['climbing out with ..', '/srv/easyidea/mcp/../../etc'],
    ['an unrelated absolute path', '/etc/passwd'],
    ['the parent folder', '/srv/easyidea'],
    ['the base folder itself', '/srv/easyidea/mcp'],
    ['a grandchild', '/srv/easyidea/mcp/a/b'],
    ['.. hidden behind a NUL byte', path.join('/srv/easyidea/mcp', 'x\x00/../../../etc/passwd')]
  ])('rejects %s', (_label, target) => {
    expect(() => ensurePathWithin(base, target)).toThrow('Path traversal detected')
  })

  it('rejects Windows-style traversal', () => {
    expect(() => ensurePathWithin('C:\\Users\\me\\mcp', 'C:\\Users\\me\\mcp\\..\\..\\Windows')).toThrow(
      'Path traversal detected'
    )
  })
})

describe('validateCommand()', () => {
  it.each(['node', 'uvx', '/usr/bin/python3', 'C:\\Program Files\\nodejs\\node.exe', './bin/run', '.\\run.bat'])(
    'accepts %s',
    (command) => {
      expect(validateCommand(command)).toBe(command)
    }
  )

  it('trims surrounding whitespace', () => {
    expect(validateCommand('  node\n')).toBe('node')
  })

  it.each(['..', '../bin/sh', '/usr/../../bin/sh', '..\\Windows\\cmd.exe', 'C:\\..\\cmd.exe', 'a/..\\b'])(
    'rejects traversal in %s',
    (command) => {
      expect(() => validateCommand(command)).toThrow('path traversal detected')
    }
  )

  it('rejects NUL bytes, empty and non-string input', () => {
    expect(() => validateCommand('node\0.exe')).toThrow('null byte detected')
    expect(() => validateCommand('')).toThrow('command must be a non-empty string')
    expect(() => validateCommand(' \t ')).toThrow('command cannot be empty')
    expect(() => validateCommand(undefined as unknown as string)).toThrow('command must be a non-empty string')
    expect(() => validateCommand(42 as unknown as string)).toThrow('command must be a non-empty string')
  })
})

describe('validateArgs()', () => {
  it('passes ordinary arguments and plain paths through', () => {
    expect(validateArgs([])).toEqual([])
    expect(validateArgs(['-y', '@scope/pkg', './src/index.ts', '/abs/file.js'])).toEqual([
      '-y',
      '@scope/pkg',
      './src/index.ts',
      '/abs/file.js'
    ])
  })

  it('only treats arguments with a separator as paths', () => {
    expect(validateArgs(['..version', 'a..b'])).toEqual(['..version', 'a..b'])
    expect(() => validateArgs(['--config', '../secrets.json'])).toThrow('path traversal detected')
    expect(() => validateArgs(['..\\..\\Windows'])).toThrow('path traversal detected')
  })

  it('rejects NUL bytes, non-strings and non-arrays', () => {
    expect(() => validateArgs(['ok', 'bad\0'])).toThrow('null byte detected in argument at index 1')
    expect(() => validateArgs(['ok', null as unknown as string])).toThrow('argument at index 1 must be a string')
    expect(() => validateArgs('nope' as unknown as string[])).toThrow('must be an array')
  })
})

describe('manifest resolution', () => {
  it('expands bundle and user_config variables, leaving unknown keys alone', () => {
    const text = performVariableSubstitution('${__dirname}/run ${user_config.token} ${user_config.unset}', '/b', {
      token: 'T'
    })
    expect(text).toBe('/b/run T ${user_config.unset}')
  })

  it('applies the override for this platform before expanding and validating', () => {
    const resolved = applyPlatformOverrides(
      {
        command: 'node',
        args: ['${__dirname}/a.js'],
        env: { A: '1' },
        platform_overrides: { [process.platform]: { args: ['${__dirname}/b.js'], env: { B: '${__dirname}' } } }
      },
      '/bundle'
    )
    expect(resolved).toMatchObject({ command: 'node', args: ['/bundle/b.js'], env: { A: '1', B: '/bundle' } })
  })

  it('rejects an override that escapes the bundle', () => {
    expect(() => applyPlatformOverrides({ command: '${__dirname}/../../bin/sh', args: [] }, '/bundle')).toThrow(
      'path traversal detected'
    )
  })
})
