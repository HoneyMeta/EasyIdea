/**
 * Files on the Windows clipboard (Explorer copy/paste), read and written through PowerShell's
 * FileDropList. Other platforms have no file clipboard here: reads give nothing, writes fail.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'

const log = loggerService.withContext('FileStorage')

export interface ClipboardFileEntry {
  path: string
  name: string
  isDirectory: boolean
}

function powershell(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', ...args],
      { encoding: 'utf8', windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    )
  })
}

const READ_FILE_DROP_LIST = [
  "$ErrorActionPreference='Stop'",
  '$items = @(Get-Clipboard -Format FileDropList -ErrorAction Stop | ForEach-Object { $_.ToString() })',
  "if ($items.Count -eq 0) { '[]' } else { $items | ConvertTo-Json -Compress }"
].join('; ')

/** Failures that only mean "no PowerShell clipboard here" are not worth an error log. */
const isMissingPowerShellClipboard = (error: unknown) =>
  error instanceof Error && /Get-Clipboard|FileDropList|powershell/i.test(error.message)

export async function readClipboardFiles(): Promise<ClipboardFileEntry[]> {
  if (process.platform !== 'win32') return []

  try {
    const json = JSON.parse((await powershell(['-Command', READ_FILE_DROP_LIST])).trim() || '[]')
    // ConvertTo-Json gives a bare string for a single item.
    const listed: unknown[] = Array.isArray(json) ? json : typeof json === 'string' ? [json] : []

    const entries: ClipboardFileEntry[] = []
    for (const item of listed) {
      if (typeof item !== 'string') continue
      const full = path.resolve(item)
      if (!fs.existsSync(full)) continue
      const stat = await fs.promises.stat(full)
      entries.push({ path: full, name: path.basename(full), isDirectory: stat.isDirectory() })
    }
    return entries
  } catch (error) {
    if (!isMissingPowerShellClipboard(error)) log.error('Failed to read clipboard file entries:', error as Error)
    return []
  }
}

export async function writeClipboardFiles(candidates: string[]): Promise<boolean> {
  if (process.platform !== 'win32') return false

  const existing = [
    ...new Set(
      candidates
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => path.resolve(p))
        .filter((p) => fs.existsSync(p))
    )
  ]
  if (existing.length === 0) return false

  // The list travels as JSON inside a here-string; -EncodedCommand avoids every quoting problem.
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Windows.Forms',
    "$paths = ConvertFrom-Json -InputObject @'",
    JSON.stringify(existing),
    "'@",
    '$entries = New-Object System.Collections.Specialized.StringCollection',
    'foreach ($path in $paths) { [void]$entries.Add([string]$path) }',
    '[System.Windows.Forms.Clipboard]::SetFileDropList($entries)'
  ].join('\n')

  try {
    await powershell(['-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')])
    return true
  } catch (error) {
    log.error('Failed to write clipboard file entries:', error as Error)
    return false
  }
}
