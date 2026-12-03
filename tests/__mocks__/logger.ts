/* oxlint-disable @typescript-eslint/no-empty-function */

/**
 * Stand-in for the LoggerService of both processes in unit tests (tests/main.setup.ts and
 * tests/renderer.setup.ts mock `@logger` with it). Every level prints to the console so failing tests
 * still show their logs; scoping calls return the same instance, so `vi.spyOn(loggerService, 'error')`
 * also sees calls made through `loggerService.withContext(...)`.
 */
export class TestLogger {
  private static current = new TestLogger()

  static getInstance(): TestLogger {
    return TestLogger.current
  }

  static resetInstance(): void {
    TestLogger.current = new TestLogger()
  }

  withContext(): this {
    return this
  }

  /** Renderer windows name themselves first; the real one returns the logger too. */
  initWindowSource(): this {
    return this
  }

  setLevel(): void {}

  resetLevel(): void {}

  getLevel(): string {
    return 'silly'
  }

  finish(): void {}

  getLogsDir(): string {
    return '/mock/logs'
  }

  getBaseLogger(): any {
    return {}
  }

  error(...args: any[]): void {
    print('error', args)
  }

  warn(...args: any[]): void {
    print('warn', args)
  }

  info(...args: any[]): void {
    print('info', args)
  }

  debug(...args: any[]): void {
    print('debug', args)
  }

  verbose(...args: any[]): void {
    print('log', args)
  }

  silly(...args: any[]): void {
    print('log', args)
  }
}

/** Looked up on every call, so a test that spies on console.error still sees logger.error. */
function print(method: 'error' | 'warn' | 'info' | 'debug' | 'log', args: any[]): void {
  console[method](...args)
}

/** The module shape of `@logger` in tests. */
export const loggerModule = { LoggerService: TestLogger, loggerService: TestLogger.getInstance() }
