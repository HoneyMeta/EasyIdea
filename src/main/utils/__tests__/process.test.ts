import { execFileSync, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { configManager } from '../../services/ConfigManager'
import { resolveManagedGitBinary } from '../managedGit'
import {
  autoDiscoverGit,
  autoDiscoverGitBash,
  ensureGitAvailable,
  findCommandInShellEnv,
  findExecutable,
  findGit,
  findGitBash,
  getBinaryName,
  getBinaryPath,
  getGitBashPathInfo,
  getGitPathInfo,
  validateGitBashPath,
  validateGitPath
} from '../process'

vi.unmock('node:path') // the shared setup stubs join/resolve; these tests need the real thing
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }))
vi.mock('node:fs', () => {
  const existsSync = vi.fn()
  return { default: { existsSync }, existsSync }
})
vi.mock('../managedGit', () => ({ resolveManagedGitBinary: vi.fn(() => null) }))
vi.mock('../shell-env', () => ({ default: vi.fn(async () => ({})), refreshShellEnvCache: vi.fn() }))
vi.mock('../index', () => ({ getResourcePath: () => '/app/resources' }))
vi.mock('../../services/ConfigManager', () => ({
  ConfigKeys: {
    GitPath: 'gitPath',
    GitPathSource: 'gitPathSource',
    GitBashPath: 'gitBashPath',
    GitBashPathSource: 'gitBashPathSource'
  },
  configManager: { get: vi.fn(), set: vi.fn() }
}))

const onWindows = process.platform === 'win32'

// ---------------------------------------------------------------------------------------------
// helpers

let existing = new Set<string>()
/** Only these paths "exist" (compared after path.resolve, case-insensitively). */
function onDisk(...paths: string[]) {
  existing = new Set(paths.map((p) => path.resolve(p).toLowerCase()))
}

let stored: Record<string, unknown> = {}

/** where.exe / which answer with these lines (or throw when given an Error). */
function lookupAnswers(answer: string | Error) {
  vi.mocked(execFileSync).mockImplementation((() => {
    if (answer instanceof Error) throw answer
    return answer
  }) as unknown as typeof execFileSync)
}

type FakeChild = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: ReturnType<typeof vi.fn> }

/** The next spawn() prints `stdout` and exits with `code`; `hang` keeps it running, `fail` emits an error. */
function nextChild(script: { stdout?: string; code?: number; hang?: boolean; fail?: Error }) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn()
  }) as FakeChild
  vi.mocked(spawn).mockImplementationOnce((() => {
    setTimeout(() => {
      if (script.fail) return void child.emit('error', script.fail)
      if (script.hang) return
      if (script.stdout) child.stdout.emit('data', Buffer.from(script.stdout))
      child.emit('close', script.code ?? 0)
    }, 0)
    return child
  }) as unknown as typeof spawn)
  return child
}

const savedEnv = { ...process.env }

beforeEach(() => {
  vi.clearAllMocks()
  onDisk()
  stored = {}
  vi.mocked(fs.existsSync).mockImplementation((p) => existing.has(path.resolve(String(p)).toLowerCase()))
  vi.mocked(configManager.get).mockImplementation(((key: string) => stored[key]) as typeof configManager.get)
  vi.mocked(configManager.set).mockImplementation((key: string, value: unknown) => {
    stored[key] = value
  })
  lookupAnswers(new Error('not found'))
  process.env.ProgramFiles = 'C:\\Program Files'
  process.env['ProgramFiles(x86)'] = 'C:\\Program Files (x86)'
  process.env.LOCALAPPDATA = 'C:\\Users\\me\\AppData\\Local'
  delete process.env.EASYIDEA_GIT_PATH
  delete process.env.CLAUDE_CODE_GIT_BASH_PATH
})

afterEach(() => {
  process.env = { ...savedEnv }
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------------------------

describe('binaries in ~/.easyidea/bin', () => {
  it('adds .exe only on Windows', async () => {
    expect(await getBinaryName('uv')).toBe(onWindows ? 'uv.exe' : 'uv')
  })

  it('points inside the bin folder when it exists, else returns the bare name', async () => {
    const bin = await getBinaryPath()
    expect(await getBinaryPath('uv')).toBe(await getBinaryName('uv'))
    onDisk(bin)
    expect(await getBinaryPath('uv')).toBe(path.join(bin, await getBinaryName('uv')))
  })
})

describe('findCommandInShellEnv: name checks', () => {
  it.each(['', 'a;rm -rf /', 'x$(id)', '-rf', '../bin/sh', 'a b', 'x'.repeat(129)])('rejects %j', async (name) => {
    expect(await findCommandInShellEnv(name, {})).toBeNull()
    expect(spawn).not.toHaveBeenCalled()
  })

  it.each(['npx', 'uv_x-1', 'Node20', 'a'.repeat(128)])('looks up %j', async (name) => {
    nextChild({ code: 1 })
    await findCommandInShellEnv(name, { PATH: '/bin' })
    expect(spawn).toHaveBeenCalledTimes(1)
  })
})

describe.skipIf(!onWindows)('findCommandInShellEnv on Windows', () => {
  it('asks `where` with the given environment and returns the .exe', async () => {
    nextChild({ stdout: 'C:\\nodejs\\npx.cmd\r\nC:\\nodejs\\npx.exe\r\n' })
    expect(await findCommandInShellEnv('npx', { Path: 'C:\\nodejs' })).toBe('C:\\nodejs\\npx.exe')
    expect(spawn).toHaveBeenCalledWith('where', ['npx'], expect.objectContaining({ env: { Path: 'C:\\nodejs' } }))
  })

  it('ignores .cmd/.bat shims', async () => {
    nextChild({ stdout: 'C:\\nodejs\\npx.cmd\r\n' })
    expect(await findCommandInShellEnv('npx', {})).toBeNull()
  })

  it('returns null when where fails or cannot start', async () => {
    nextChild({ code: 1 })
    expect(await findCommandInShellEnv('nope', {})).toBeNull()
    nextChild({ fail: new Error('ENOENT') })
    expect(await findCommandInShellEnv('nope', {})).toBeNull()
  })
})

describe.skipIf(onWindows)('findCommandInShellEnv on macOS/Linux', () => {
  it('uses command -v with the name as a positional argument', async () => {
    nextChild({ stdout: '/usr/local/bin/uvx\n' })
    expect(await findCommandInShellEnv('uvx', {})).toBe('/usr/local/bin/uvx')
    expect(spawn).toHaveBeenCalledWith('/bin/sh', ['-c', 'command -v "$1"', '--', 'uvx'], expect.anything())
  })

  it('rejects aliases and builtins', async () => {
    nextChild({ stdout: 'alias ll\n' })
    expect(await findCommandInShellEnv('ll', {})).toBeNull()
  })

  it('returns null when missing, failing or hanging', async () => {
    nextChild({ code: 1 })
    expect(await findCommandInShellEnv('nope', {})).toBeNull()
    nextChild({ fail: new Error('boom') })
    expect(await findCommandInShellEnv('nope', {})).toBeNull()

    vi.useFakeTimers()
    const child = nextChild({ hang: true })
    const pending = findCommandInShellEnv('slow', {})
    await vi.advanceTimersByTimeAsync(5000)
    expect(await pending).toBeNull()
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
  })
})

describe.skipIf(!onWindows)('findExecutable on Windows', () => {
  it('prefers the caller-supplied common paths', () => {
    onDisk('D:\\tools\\rg.exe')
    expect(findExecutable('rg', { commonPaths: ['D:\\missing\\rg.exe', 'D:\\tools\\rg.exe'] })).toBe(
      'D:\\tools\\rg.exe'
    )
    expect(execFileSync).not.toHaveBeenCalled()
  })

  it('checks the standard Git folders for git before PATH', () => {
    onDisk('C:\\Program Files (x86)\\Git\\cmd\\git.exe')
    expect(findExecutable('git')).toBe(path.join('C:\\Program Files (x86)', 'Git', 'cmd', 'git.exe'))
    expect(execFileSync).not.toHaveBeenCalled()
  })

  it('falls back to default Program Files folders when the variables are missing', () => {
    delete process.env.ProgramFiles
    delete process.env['ProgramFiles(x86)']
    onDisk('C:\\Program Files\\Git\\cmd\\git.exe')
    expect(findExecutable('git')).toBe(path.join('C:\\Program Files', 'Git', 'cmd', 'git.exe'))
  })

  it('does not look in Git folders for other tools', () => {
    onDisk('C:\\Program Files\\Git\\cmd\\git.exe')
    lookupAnswers('C:\\tools\\node.exe')
    expect(findExecutable('node')).toBe('C:\\tools\\node.exe')
  })

  it('asks where.exe for the bare name and keeps the first allowed extension', () => {
    lookupAnswers('  C:\\npm\\npm  \r\n\r\nC:\\npm\\npm.cmd\nC:\\npm\\npm.exe\r\n')
    expect(findExecutable('npm')).toBe('C:\\npm\\npm.exe')
    expect(execFileSync).toHaveBeenCalledWith('where.exe', ['npm'], expect.objectContaining({ encoding: 'utf8' }))
    expect(findExecutable('npm', { extensions: ['.CMD', '.exe'] })).toBe('C:\\npm\\npm.cmd')
    expect(findExecutable('npm', { extensions: ['.bat'] })).toBeNull()
  })

  it('skips executables inside the working directory', () => {
    const cwd = process.cwd()
    lookupAnswers(`${path.join(cwd, 'tool.exe')}\r\n${path.join(cwd, 'sub', 'tool.exe')}\r\nC:\\safe\\tool.exe`)
    expect(findExecutable('tool')).toBe('C:\\safe\\tool.exe')
    lookupAnswers(path.join(cwd, 'tool.exe'))
    expect(findExecutable('tool')).toBeNull()
  })

  it('returns null when where.exe fails or prints nothing', () => {
    lookupAnswers(new Error('INFO: Could not find files'))
    expect(findExecutable('ghost')).toBeNull()
    lookupAnswers('   \r\n')
    expect(findExecutable('ghost')).toBeNull()
  })
})

describe.skipIf(onWindows)('findExecutable on macOS/Linux', () => {
  it('uses which and checks the result exists', () => {
    lookupAnswers('/usr/bin/git\n')
    onDisk('/usr/bin/git')
    expect(findExecutable('git')).toBe('/usr/bin/git')
    onDisk()
    expect(findExecutable('git')).toBeNull()
  })
})

describe.skipIf(!onWindows)('git discovery on Windows', () => {
  const programFilesGit = path.join('C:\\Program Files', 'Git', 'cmd', 'git.exe')

  it('validateGitPath requires an existing git.exe', () => {
    onDisk(programFilesGit, 'C:\\tools\\gitx.exe')
    expect(validateGitPath(null)).toBeNull()
    expect(validateGitPath(programFilesGit)).toBe(path.resolve(programFilesGit))
    expect(validateGitPath('C:\\tools\\gitx.exe')).toBeNull()
    expect(validateGitPath('C:\\nowhere\\git.exe')).toBeNull()
  })

  it('findGit also checks LOCALAPPDATA installs', () => {
    const local = path.join('C:\\Users\\me\\AppData\\Local', 'Programs', 'Git', 'cmd', 'git.exe')
    onDisk(local)
    expect(findGit()).toBe(local)
    onDisk()
    expect(findGit()).toBeNull()
  })

  it('autoDiscoverGit honours EASYIDEA_GIT_PATH, then the config, then discovers and remembers', () => {
    onDisk(programFilesGit, 'D:\\portable\\git.exe')
    process.env.EASYIDEA_GIT_PATH = 'D:\\portable\\git.exe'
    stored.gitPath = programFilesGit
    expect(autoDiscoverGit()).toBe(path.resolve('D:\\portable\\git.exe'))

    delete process.env.EASYIDEA_GIT_PATH
    expect(autoDiscoverGit()).toBe(path.resolve(programFilesGit))
    expect(configManager.set).not.toHaveBeenCalled()

    stored = {}
    expect(autoDiscoverGit()).toBe(path.resolve(programFilesGit))
    expect(stored).toEqual({ gitPath: path.resolve(programFilesGit), gitPathSource: 'auto' })
  })

  it('autoDiscoverGit falls back to the managed runtime without remembering it', () => {
    vi.mocked(resolveManagedGitBinary).mockReturnValueOnce('C:\\Users\\me\\.easyidea\\git-runtime\\cmd\\git.exe')
    expect(autoDiscoverGit()).toBe('C:\\Users\\me\\.easyidea\\git-runtime\\cmd\\git.exe')
    expect(configManager.set).not.toHaveBeenCalled()
  })

  it('getGitPathInfo clears a stale configured path and rediscovers', () => {
    onDisk(programFilesGit)
    stored = { gitPath: 'C:\\old\\git.exe', gitPathSource: 'manual' }
    expect(getGitPathInfo()).toEqual({ path: path.resolve(programFilesGit), source: 'auto' })

    stored = { gitPath: programFilesGit, gitPathSource: 'manual' }
    expect(getGitPathInfo()).toEqual({ path: path.resolve(programFilesGit), source: 'manual' })

    onDisk()
    stored = {}
    expect(getGitPathInfo()).toEqual({ path: null, source: null })
  })
})

describe('ensureGitAvailable', () => {
  it('downloads the managed runtime once for concurrent callers and retries after a failure', async () => {
    let installed = false
    vi.mocked(resolveManagedGitBinary).mockImplementation(() => (installed ? '/managed/git' : null))
    nextChild({ code: 3 })

    const [first, second] = await Promise.all([ensureGitAvailable(), ensureGitAvailable()])
    expect([first, second]).toEqual([null, null])
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn).toHaveBeenCalledWith(
      process.execPath,
      [path.join('/app/resources', 'scripts', 'install-git.js')],
      expect.objectContaining({ env: expect.objectContaining({ ELECTRON_RUN_AS_NODE: '1' }) })
    )

    const child = nextChild({ code: 0 })
    child.on('close', () => (installed = true))
    expect(await ensureGitAvailable()).toBe('/managed/git')
    expect(spawn).toHaveBeenCalledTimes(2)
  })
})

describe('validateGitBashPath', () => {
  it('accepts only an existing bash.exe', () => {
    const bash = path.resolve('/git/bin/bash.exe')
    onDisk(bash, '/git/bin/sh.exe')
    expect(validateGitBashPath(undefined)).toBeNull()
    expect(validateGitBashPath(null)).toBeNull()
    expect(validateGitBashPath(bash)).toBe(bash)
    expect(validateGitBashPath('/git/bin/sh.exe')).toBeNull()
    expect(validateGitBashPath('/missing/bash.exe')).toBeNull()
  })
})

describe.skipIf(!onWindows)('Git Bash on Windows', () => {
  const standardBash = path.join('C:\\Program Files', 'Git', 'bin', 'bash.exe')

  it('findGitBash: custom path, then the env override, then next to git.exe', () => {
    onDisk('D:\\custom\\bash.exe', 'E:\\env\\bash.exe', standardBash)
    process.env.CLAUDE_CODE_GIT_BASH_PATH = 'E:\\env\\bash.exe'
    expect(findGitBash('D:\\custom\\bash.exe')).toBe('D:\\custom\\bash.exe')
    expect(findGitBash('D:\\bad\\bash.exe')).toBe('E:\\env\\bash.exe')
    process.env.CLAUDE_CODE_GIT_BASH_PATH = 'E:\\nope\\bash.exe'
    expect(findGitBash()).toBe(standardBash)
  })

  it.each([
    ['Git for Windows', 'C:\\Git\\cmd\\git.exe', 'C:\\Git\\bin\\bash.exe'],
    ['portable Git', 'D:\\PortableGit\\bin\\git.exe', 'D:\\PortableGit\\bin\\bash.exe'],
    ['MSYS2', 'C:\\msys64\\usr\\bin\\git.exe', 'C:\\msys64\\usr\\bin\\bash.exe'],
    [
      'Scoop',
      'C:\\Users\\me\\scoop\\apps\\git\\current\\cmd\\git.exe',
      'C:\\Users\\me\\scoop\\apps\\git\\current\\bin\\bash.exe'
    ]
  ])('derives bash.exe for %s', (_layout, gitExe, bash) => {
    lookupAnswers(gitExe)
    onDisk(gitExe, bash)
    expect(findGitBash()).toBe(bash)
  })

  it('uses the standard folders when git.exe has no bash beside it, and null when nothing exists', () => {
    lookupAnswers('D:\\lonely\\cmd\\git.exe')
    const localBash = path.join('C:\\Users\\me\\AppData\\Local', 'Programs', 'Git', 'bin', 'bash.exe')
    onDisk('D:\\lonely\\cmd\\git.exe', localBash)
    expect(findGitBash()).toBe(localBash)
    onDisk('D:\\lonely\\cmd\\git.exe')
    expect(findGitBash()).toBeNull()
  })

  it('autoDiscoverGitBash: env override, then config, then discovery that is remembered', () => {
    onDisk('E:\\env\\bash.exe', 'D:\\conf\\bash.exe', standardBash)
    process.env.CLAUDE_CODE_GIT_BASH_PATH = 'E:\\env\\bash.exe'
    stored.gitBashPath = 'D:\\conf\\bash.exe'
    expect(autoDiscoverGitBash()).toBe('E:\\env\\bash.exe')

    process.env.CLAUDE_CODE_GIT_BASH_PATH = 'E:\\broken\\bash.exe'
    expect(autoDiscoverGitBash()).toBe('D:\\conf\\bash.exe')
    expect(configManager.set).not.toHaveBeenCalled()

    stored = { gitBashPath: 'D:\\gone\\bash.exe' }
    expect(autoDiscoverGitBash()).toBe(standardBash)
    expect(stored).toEqual({ gitBashPath: standardBash, gitBashPathSource: 'auto' })

    onDisk()
    stored = {}
    expect(autoDiscoverGitBash()).toBeNull()
    expect(stored).toEqual({})
  })

  it('getGitBashPathInfo returns the stored path as is, otherwise discovers', () => {
    stored = { gitBashPath: 'D:\\whatever\\bash.exe', gitBashPathSource: 'manual' }
    expect(getGitBashPathInfo()).toEqual({ path: 'D:\\whatever\\bash.exe', source: 'manual' })

    onDisk(standardBash)
    stored = {}
    expect(getGitBashPathInfo()).toEqual({ path: standardBash, source: 'auto' })
  })
})

describe.skipIf(onWindows)('Git Bash elsewhere', () => {
  it('is never looked for', () => {
    expect(findGitBash('/usr/bin/bash.exe')).toBeNull()
    expect(autoDiscoverGitBash()).toBeNull()
    expect(getGitBashPathInfo()).toEqual({ path: null, source: null })
  })
})
