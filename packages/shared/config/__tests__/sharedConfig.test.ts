/**
 * The constants, log levels and event payloads that main, preload and renderer share: every runtime value
 * (recorded) and the shape of every exported type. Installed apps read some of these values (update feeds,
 * the channels, the folder names), so a change here must be deliberate.
 */
import { describe, expect, expectTypeOf, it } from 'vitest'

import type { GitBashPathInfo, GitBashPathSource, GitPathInfo, GitPathSource } from '../constant'
import * as constants from '../constant'
import type { LogContextData, LogLevel, LogSourceWithContext } from '../logger'
import * as logging from '../logger'
import type {
  FileChangeEvent,
  FileChangeEventType,
  MCPProgressEvent,
  MCPServerLogEntry,
  WebviewKeyEvent
} from '../types'

describe('constant values (recorded)', () => {
  it('file types', () => {
    const { imageExts, videoExts, audioExts, documentExts } = constants
    expect({ imageExts, videoExts, audioExts, documentExts }).toMatchSnapshot()
  })

  it('text extensions: the extra list first, then Linguist, without duplicates', () => {
    const { textExts } = constants
    expect(new Set(textExts).size).toBe(textExts.length)
    expect({ count: textExts.length, all: textExts.join(' ') }).toMatchSnapshot()
  })

  it('sizes, defaults, window limits, folders and shortcuts', () => {
    const { KB, MB, GB, defaultLanguage, API_SERVER_DEFAULTS, defaultByPassRules } = constants
    const { MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT, occupiedDirs, HOME_EASYIDEA_DIR, ZOOM_SHORTCUTS } = constants
    expect({
      KB,
      MB,
      GB,
      defaultLanguage,
      API_SERVER_DEFAULTS,
      defaultByPassRules,
      MIN_WINDOW_WIDTH,
      MIN_WINDOW_HEIGHT,
      occupiedDirs,
      HOME_EASYIDEA_DIR,
      ZOOM_SHORTCUTS
    }).toMatchSnapshot()
  })

  it('update endpoints and channels', () => {
    const { FeedUrl, UpdateConfigUrl, UpgradeChannel, UpdateMirror } = constants
    expect(
      Object.fromEntries(
        Object.entries({ FeedUrl, UpdateConfigUrl, UpgradeChannel, UpdateMirror }).map(([name, values]) => [
          name,
          Object.entries(values)
        ])
      )
    ).toMatchSnapshot()
  })
})

describe('log levels (recorded)', () => {
  it('names and ranks', () => {
    expect({ LEVEL: Object.entries(logging.LEVEL), LEVEL_MAP: Object.entries(logging.LEVEL_MAP) }).toMatchSnapshot()
  })

  it('ranks the levels by severity', () => {
    const order: LogLevel[] = ['none', 'silly', 'verbose', 'debug', 'info', 'warn', 'error']
    const ranks = order.map((level) => logging.LEVEL_MAP[level])
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks)
  })
})

describe('type shapes', () => {
  it('git executables', () => {
    expectTypeOf<GitBashPathSource>().toEqualTypeOf<'manual' | 'auto'>()
    expectTypeOf<GitPathSource>().toEqualTypeOf<'manual' | 'auto'>()
    expectTypeOf<GitBashPathInfo>().toEqualTypeOf<{ path: string | null; source: 'manual' | 'auto' | null }>()
    expectTypeOf<GitPathInfo>().toEqualTypeOf<{ path: string | null; source: 'manual' | 'auto' | null }>()
  })

  it('logging', () => {
    expectTypeOf<LogLevel>().toEqualTypeOf<'error' | 'warn' | 'info' | 'debug' | 'verbose' | 'silly' | 'none'>()
    expectTypeOf(logging.LEVEL.NONE).toEqualTypeOf<'none'>()
    expectTypeOf(logging.LEVEL.ERROR).toEqualTypeOf<'error'>()
    expectTypeOf(logging.LEVEL_MAP).toMatchTypeOf<Record<LogLevel, number>>()
    expectTypeOf<LogSourceWithContext>().toEqualTypeOf<{
      process: 'main' | 'renderer'
      window?: string
      module?: string
      context?: Record<string, any>
    }>()
    expectTypeOf<[]>().toMatchTypeOf<LogContextData>()
    expectTypeOf<[Error, { a: 1 }, null]>().toMatchTypeOf<LogContextData>()
  })

  it('event payloads', () => {
    expectTypeOf<FileChangeEventType>().toEqualTypeOf<
      'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir' | 'refresh'
    >()
    expectTypeOf<FileChangeEvent>().toEqualTypeOf<{
      eventType: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir' | 'refresh'
      filePath: string
      watchPath: string
    }>()
    expectTypeOf<MCPProgressEvent>().toEqualTypeOf<{ callId: string; progress: number }>()
    expectTypeOf<MCPServerLogEntry>().toEqualTypeOf<{
      timestamp: number
      level: 'debug' | 'info' | 'warn' | 'error' | 'stderr' | 'stdout'
      message: string
      data?: any
      source?: string
    }>()
    expectTypeOf<WebviewKeyEvent>().toEqualTypeOf<{
      webviewId: number
      key: string
      control: boolean
      meta: boolean
      shift: boolean
      alt: boolean
    }>()
  })
})
