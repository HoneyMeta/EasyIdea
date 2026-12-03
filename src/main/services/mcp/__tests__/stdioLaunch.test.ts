import type { MCPServer } from '@types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const shellEnv: Record<string, string> = {}

vi.mock('@main/utils/shell-env', () => ({ default: vi.fn(async () => shellEnv) }))
vi.mock('@main/utils/process', () => ({
  findCommandInShellEnv: vi.fn(async () => null),
  getBinaryPath: vi.fn(async (tool?: string) => (tool ? `/home/.easyidea/bin/${tool}` : '/home/.easyidea/bin')),
  isBinaryExists: vi.fn(async () => false)
}))
vi.mock('@main/utils/pwsh', () => ({
  resolveWindowsPwshExecutable: () => 'pwsh.exe',
  buildPwshCmdShimArgs: (shim: string, args: string[]) => ['-Command', 'bridge', shim, ...args]
}))
vi.mock('@main/utils', () => ({
  makeSureDirExists: vi.fn(),
  removeEnvProxy: (env: Record<string, string>) => {
    delete env.HTTP_PROXY
    delete env.HTTPS_PROXY
  }
}))
vi.mock('../../PythonRuntimeService', () => ({
  pythonRuntimeService: { buildProcessEnv: vi.fn(async (env: Record<string, string>) => ({ ...env, PY: 'ready' })) }
}))
// `where` finds nothing unless a test says otherwise.
vi.mock('node:child_process', () => ({
  execFile: vi.fn((_file: string, _args: string[], _options: unknown, done: (error: Error | null) => void) =>
    done(new Error('not found'))
  )
}))

import { execFile } from 'node:child_process'

import { findCommandInShellEnv, isBinaryExists } from '@main/utils/process'

import { planStdioLaunch } from '../stdioLaunch'

const noDxt = () => null
const server = (fields: Partial<MCPServer>): MCPServer => ({ id: 's1', name: 'demo', isActive: true, ...fields })

describe('planStdioLaunch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(shellEnv)) delete shellEnv[key]
    Object.assign(shellEnv, { PATH: '/usr/bin', HTTP_PROXY: 'http://proxy:8080' })
  })

  it('runs npx from the shell PATH and points it at the configured registry', async () => {
    vi.mocked(findCommandInShellEnv).mockResolvedValueOnce('/usr/local/bin/npx')

    const plan = await planStdioLaunch(
      server({ command: 'npx', args: ['-y', 'pkg'], registryUrl: 'https://registry.example', env: { TOKEN: 't' } }),
      noDxt
    )

    expect(plan.command).toBe('/usr/local/bin/npx')
    expect(plan.args).toEqual(['-y', 'pkg'])
    expect(plan.env).toMatchObject({ PATH: '/usr/bin', TOKEN: 't', NPM_CONFIG_REGISTRY: 'https://registry.example' })
    expect(plan.env.HTTP_PROXY).toBe('http://proxy:8080')
  })

  it('falls back to the bundled bun as `bun x -y` when npx is missing, without proxy variables', async () => {
    vi.mocked(isBinaryExists).mockResolvedValueOnce(true)

    const plan = await planStdioLaunch(server({ command: 'npx', args: ['pkg'] }), noDxt)

    expect(plan.command).toBe('/home/.easyidea/bin/bun')
    expect(plan.args).toEqual(['x', '-y', 'pkg'])
    expect(plan.env.HTTP_PROXY).toBeUndefined()
    // The cached login-shell environment itself is left alone.
    expect(shellEnv.HTTP_PROXY).toBe('http://proxy:8080')
  })

  it('explains what to install when neither npx nor bun exists', async () => {
    await expect(planStdioLaunch(server({ command: 'npx', args: ['pkg'] }), noDxt)).rejects.toThrow(
      'npx not found in PATH and bundled bun is not available'
    )
  })

  it.runIf(process.platform === 'win32')('runs a Windows .cmd shim through PowerShell', async () => {
    vi.mocked(execFile).mockImplementationOnce(((_f: string, _a: string[], _o: unknown, done: any) =>
      done(null, { stdout: 'C:\\node\\npx\r\nC:\\node\\npx.cmd\r\n', stderr: '' })) as any)

    const plan = await planStdioLaunch(server({ command: 'npx', args: ['-y', 'pkg'] }), noDxt)

    expect(plan.command).toBe('pwsh.exe')
    expect(plan.args).toEqual(['-Command', 'bridge', 'C:\\node\\npx', '-y', 'pkg'])
  })

  it('uses uvx with the registry as package index and the Python runtime environment', async () => {
    vi.mocked(findCommandInShellEnv).mockResolvedValueOnce('/opt/uvx')

    const plan = await planStdioLaunch(
      server({ command: 'uvx', args: ['tool'], registryUrl: 'https://pypi.example/simple' }),
      noDxt
    )

    expect(plan.command).toBe('/opt/uvx')
    expect(plan.env).toMatchObject({
      UV_DEFAULT_INDEX: 'https://pypi.example/simple',
      PIP_INDEX_URL: 'https://pypi.example/simple',
      PY: 'ready'
    })
  })

  it('turns bunx into `bun x -y` when only bun is available', async () => {
    vi.mocked(findCommandInShellEnv).mockResolvedValueOnce(null).mockResolvedValueOnce('/opt/bun')

    const plan = await planStdioLaunch(server({ command: 'bunx', args: ['pkg'] }), noDxt)

    expect(plan.command).toBe('/opt/bun')
    expect(plan.args).toEqual(['x', '-y', 'pkg'])
  })

  it('starts a DXT server with the command from its manifest, inside its folder', async () => {
    const plan = await planStdioLaunch(
      server({ command: 'node', dxtPath: '/mcp/server-demo', env: { A: '1' } }),
      () => ({
        command: 'node',
        args: ['/mcp/server-demo/index.js'],
        env: { B: '2' }
      })
    )

    expect(plan).toMatchObject({ command: 'node', args: ['/mcp/server-demo/index.js'], cwd: '/mcp/server-demo' })
    expect(plan.env).toMatchObject({ A: '1', B: '2' })
  })
})
