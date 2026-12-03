/** Helpers shared by the filesystem tools: path resolution, binary detection, ripgrep and replies. */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { getRipgrepPath } from '@main/utils/ripgrep'

export const logger = loggerService.withContext('MCP:FileSystem')

/** Longest line shown by read/grep before it is cut. */
export const LINE_CAP = 2000
/** Lines `read` returns when no limit is given. */
export const READ_DEFAULT_LINES = 2000
/** Most entries glob/ls return, and most matches grep returns. */
export const RESULT_CAP = 100

/** Folders the search tools never descend into. */
export const SKIPPED_DIRS = ['node_modules', 'dist', 'build', '__pycache__']

export const clip = (line: string) => (line.length > LINE_CAP ? `${line.slice(0, LINE_CAP)}...` : line)

export const textReply = (text: string) => ({ content: [{ type: 'text', text }] })

export const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'

/**
 * The absolute path a tool argument refers to: `~` is the home folder, relative paths start at `baseDir`, and an
 * existing path is resolved through symlinks. Paths outside `baseDir` are allowed; the tools work on the whole
 * machine.
 */
export async function resolveToolPath(requested: string, baseDir?: string): Promise<string> {
  const expanded =
    requested === '~' || requested.startsWith('~/') ? path.join(os.homedir(), requested.slice(1)) : requested
  const absolute = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(baseDir ?? process.cwd(), expanded)
  try {
    return path.normalize(await fs.realpath(absolute))
  } catch {
    return path.normalize(absolute) // not created yet
  }
}

/**
 * Guesses from the first 4 KB whether a file is binary: many NUL bytes (unless they alternate like UTF-16 text)
 * or many control characters. Bytes of 128 and above count as text, since UTF-8 uses them.
 */
const SAMPLE_BYTES = 4096

export async function isBinaryFile(file: string): Promise<boolean> {
  let sample: Buffer
  try {
    const handle = await fs.open(file, 'r')
    try {
      const head = Buffer.alloc(SAMPLE_BYTES)
      const { bytesRead } = await handle.read(head, 0, SAMPLE_BYTES, 0)
      sample = head.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  } catch {
    return false
  }
  if (sample.length === 0) return false

  const nulsAt = [0, 0] // NUL bytes at even and at odd offsets
  let control = 0
  sample.forEach((byte, offset) => {
    if (byte === 0) nulsAt[offset % 2]++
    else if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13) control++
    else if (byte === 127) control++
  })
  const nuls = nulsAt[0] + nulsAt[1]
  if (nuls > 0) {
    const evenShare = nulsAt[0] / Math.ceil(sample.length / 2)
    const oddShare = nulsAt[1] / Math.max(1, Math.floor(sample.length / 2))
    if (evenShare > 0.7 || oddShare > 0.7) return false // UTF-16
    if (nuls / sample.length > 0.05) return true
  }
  return control / sample.length > 0.3
}

export interface RipgrepRun {
  ok: boolean
  stdout: string
  exitCode: number | null
}

/** Runs the bundled ripgrep. `ok` is false when it is missing or could not be started. */
export function runRipgrep(args: string[]): Promise<RipgrepRun> {
  const binary = getRipgrepPath()
  if (!binary) {
    logger.warn('ripgrep binary not available')
    return Promise.resolve({ ok: false, stdout: '', exitCode: null })
  }
  return new Promise((resolve) => {
    const output: Buffer[] = []
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    child.stdout?.on('data', (chunk: Buffer) => output.push(chunk))
    child.on('error', () => resolve({ ok: false, stdout: '', exitCode: null }))
    child.on('close', (exitCode) => resolve({ ok: true, stdout: Buffer.concat(output).toString('utf-8'), exitCode }))
  })
}
