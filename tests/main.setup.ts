/**
 * Setup for the `main` vitest project: replaces Electron, the logger and the Node modules that touch the
 * real machine (fs, os, path joins) with stubs. Tests override single functions with vi.mocked(...).
 */
import { vi } from 'vitest'

const { stubs, asModule } = vi.hoisted(() => ({
  /** An object with a vi.fn() for each name. */
  stubs: (...names: string[]) => Object.fromEntries(names.map((name) => [name, vi.fn()])),
  /** Lets both `import x from` and `import { a } from` see the same mock object. */
  asModule: <T extends object>(mock: T) => ({ ...mock, default: mock })
}))

vi.mock('@logger', async () => (await import('./__mocks__/logger')).loggerModule)

vi.mock('electron', () => {
  const userPaths: Record<string, string> = { userData: '/mock/userData', temp: '/mock/temp', logs: '/mock/logs' }
  const BrowserWindow = Object.assign(vi.fn(), { getAllWindows: vi.fn(() => []) })
  const electron = {
    app: {
      getPath: vi.fn((name: string) => userPaths[name] ?? '/mock/unknown'),
      getVersion: vi.fn(() => '1.0.0')
    },
    ipcMain: stubs('handle', 'on', 'once', 'removeHandler', 'removeAllListeners'),
    BrowserWindow,
    dialog: stubs('showErrorBox', 'showMessageBox', 'showOpenDialog', 'showSaveDialog'),
    shell: stubs('openExternal', 'showItemInFolder'),
    session: { defaultSession: stubs('clearCache', 'clearStorageData') },
    webContents: { getAllWebContents: vi.fn(() => []) },
    systemPreferences: stubs('getMediaAccessStatus', 'askForMediaAccess'),
    nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, ...stubs('on', 'removeListener') },
    // "Encryption" that round-trips as UTF-8, reported as unavailable.
    safeStorage: {
      encryptString: vi.fn((text: string) => Buffer.from(text, 'utf8')),
      decryptString: vi.fn((data: Buffer) => data.toString('utf8')),
      isEncryptionAvailable: vi.fn(() => false)
    },
    screen: stubs('getPrimaryDisplay', 'getAllDisplays'),
    Notification: vi.fn()
  }
  return { __esModule: true, ...asModule(electron) }
})

// The real LoggerService builds winston loggers; tests that import it directly get inert ones.
vi.mock('winston', () => ({
  createLogger: vi.fn(() => ({ level: 'info', ...stubs('log', 'error', 'warn', 'info', 'debug', 'on', 'end') })),
  format: stubs('combine', 'splat', 'timestamp', 'errors', 'json'),
  transports: stubs('Console', 'File')
}))

vi.mock('winston-daily-rotate-file', () => vi.fn().mockImplementation(() => stubs('on', 'log')))

// A fixed machine: macOS on x64 with one CPU and 8 GB of memory.
vi.mock('node:os', () => {
  const answers = {
    platform: 'darwin',
    arch: 'x64',
    version: '20.0.0',
    cpus: [{ model: 'Mock CPU' }],
    homedir: '/mock/home',
    totalmem: 8 * 1024 ** 3
  }
  return asModule(Object.fromEntries(Object.entries(answers).map(([name, value]) => [name, vi.fn(() => value)])))
})

// POSIX-style joins on every host, so expected paths can be written as '/a/b'.
vi.mock('node:path', async () => {
  const actual = await vi.importActual<typeof import('node:path')>('node:path')
  const slashJoin = (...parts: string[]) => parts.join('/')
  return { ...actual, join: vi.fn(slashJoin), resolve: vi.fn(slashJoin) }
})

vi.mock('node:fs', () =>
  asModule({
    promises: stubs('access', 'readFile', 'writeFile', 'mkdir', 'readdir', 'stat', 'unlink', 'rmdir'),
    ...stubs('existsSync', 'readFileSync', 'writeFileSync', 'mkdirSync', 'readdirSync', 'statSync'),
    ...stubs('unlinkSync', 'rmdirSync', 'createReadStream', 'createWriteStream')
  })
)
