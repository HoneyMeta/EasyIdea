import { loggerService } from '@logger'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'

const log = loggerService.withContext('VersionService')

// {userData}/version.log keeps one line per distinct way the app has been run, e.g.
//   2.0.46|win|prod|packaged|install|2026-11-25T08:30:00.000Z
// A line is added at startup whenever any field except the time differs from the last line,
// so data migrations and support can tell which versions have touched this data folder.

const FIELDS = ['version', 'os', 'environment', 'packaged', 'mode', 'timestamp'] as const
type RunRecord = Record<(typeof FIELDS)[number], string>

const ALLOWED: Partial<Record<keyof RunRecord, readonly string[]>> = {
  os: ['win', 'mac', 'linux', 'unknown'],
  environment: ['prod', 'dev'],
  packaged: ['packaged', 'unpackaged'],
  mode: ['install', 'portable']
}

// The last ~14 lines fit in 1 KB, plenty to find the previous entry without reading the whole file.
const TAIL_BYTES = 1024

function osName(): string {
  const names: Partial<Record<NodeJS.Platform, string>> = { win32: 'win', darwin: 'mac', linux: 'linux' }
  return names[process.platform] ?? 'unknown'
}

function describeThisRun(): RunRecord {
  return {
    version: app.getVersion() satisfies string,
    os: osName(),
    environment: import.meta.env.MODE === 'production' ? 'prod' : 'dev',
    packaged: app.isPackaged ? 'packaged' : 'unpackaged',
    mode: process.env.PORTABLE_EXECUTABLE_DIR !== undefined ? 'portable' : 'install',
    timestamp: new Date().toISOString()
  }
}

/** A record from a log line, or null when the line is malformed. */
function readRecord(line: string): RunRecord | null {
  const values = line.trim().split('|')
  if (values.length !== FIELDS.length) return null
  const record = Object.fromEntries(FIELDS.map((field, index) => [field, values[index]])) as RunRecord
  const valid =
    Boolean(record.version) &&
    Boolean(record.timestamp) &&
    Object.entries(ALLOWED).every(([field, options]) => options.includes(record[field as keyof RunRecord]))
  return valid ? record : null
}

class VersionLog {
  private logFile(): string {
    // resolved on use: userData may be redirected during startup
    return path.join(app.getPath('userData'), 'version.log')
  }

  /** Non-empty lines from the last kilobyte of version.log. */
  private recentLines(): string[] {
    const file = this.logFile()
    try {
      if (!fs.existsSync(file)) return []
      const { size } = fs.statSync(file)
      if (size === 0) return []

      const length = Math.min(TAIL_BYTES, size)
      const tail = Buffer.alloc(length)
      const handle = fs.openSync(file, 'r')
      try {
        fs.readSync(handle, tail, 0, length, size - length)
      } finally {
        fs.closeSync(handle)
      }
      return tail
        .toString('utf-8')
        .split('\n')
        .filter((row) => row.trim() !== '')
    } catch (error) {
      log.error('Could not read version.log:', error as Error)
      return []
    }
  }

  /** Called once at startup: appends this run when it differs from the last recorded one. */
  recordCurrentVersion(): void {
    try {
      const now = describeThisRun()
      const lines = this.recentLines()
      const previous = lines.length > 0 ? readRecord(lines[lines.length - 1]) : null
      const unchanged =
        previous !== null && FIELDS.every((field) => field === 'timestamp' || previous[field] === now[field])

      if (unchanged) {
        log.debug('Same version, platform and install mode as last run; nothing recorded')
        return
      }
      log.info(lines.length === 0 ? 'Starting version.log' : 'Version or install changed; recording it')

      const line = FIELDS.map((field) => now[field]).join('|')
      try {
        fs.appendFileSync(this.logFile(), `${line}\n`, 'utf-8')
      } catch (error) {
        log.error('Could not append to version.log:', error as Error)
      }
    } catch (error) {
      log.error('Recording the current version failed:', error as Error)
    }
  }
}

export const versionService = new VersionLog()
