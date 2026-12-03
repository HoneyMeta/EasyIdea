import { execFile, type ExecFileOptionsWithStringEncoding, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

function getPwshCandidates(): string[] {
  return [process.env.PWSH_PATH, process.env.PWSH, 'pwsh', 'pwsh.exe', 'powershell.exe'].filter(
    (candidate): candidate is string => !!candidate
  )
}

function normalizeExecutableCandidate(candidate: string): string {
  const trimmed = candidate.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function probePwshExecutable(candidate: string): boolean {
  try {
    const result = spawnSync(candidate, ['-NoLogo', '-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], {
      windowsHide: true,
      stdio: 'ignore'
    })
    return result.status === 0
  } catch {
    return false
  }
}

function resolveWindowsExecutableCandidate(candidate: string): string | null {
  const normalizedCandidate = normalizeExecutableCandidate(candidate)
  if (!normalizedCandidate) {
    return null
  }

  const hasPathSeparator = /[\\/]/.test(normalizedCandidate) || /^[a-zA-Z]:/.test(normalizedCandidate)
  if (hasPathSeparator) {
    return probePwshExecutable(normalizedCandidate) ? normalizedCandidate : null
  }

  try {
    const result = spawnSync('where.exe', [normalizedCandidate], {
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
    if (result.status === 0 && typeof result.stdout === 'string') {
      const resolvedPath = result.stdout
        .split(/\r?\n/)
        .map((entry) => entry.trim())
        .find((entry) => entry && entry.toLowerCase().endsWith('.exe'))
      if (resolvedPath && probePwshExecutable(resolvedPath)) {
        return resolvedPath
      }
    }
  } catch {
    // Fall through to direct probe below.
  }

  if (probePwshExecutable(normalizedCandidate) && normalizedCandidate.toLowerCase().endsWith('.exe')) {
    return normalizedCandidate
  }

  return null
}

export function getPwshUtf8Preamble(): string {
  return '$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false);'
}

export function resolveWindowsPwshExecutable(): string {
  for (const candidate of getPwshCandidates()) {
    const resolvedCandidate = resolveWindowsExecutableCandidate(candidate)
    if (resolvedCandidate) {
      return resolvedCandidate
    }
  }
  return 'pwsh.exe'
}

export function buildPwshCommandArgs(command: string): string[] {
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `${getPwshUtf8Preamble()} ${command}`]
}

export function buildPwshInteractiveArgs(): string[] {
  return ['-NoLogo', '-NoProfile', '-NoExit', '-Command', getPwshUtf8Preamble()]
}

export function buildPwshCmdShimArgs(commandPath: string, args: string[]): string[] {
  const bridgeCommand = [
    '$shim = $args[0]',
    '$shimArgs = if ($args.Length -gt 1) { $args[1..($args.Length - 1)] } else { @() }',
    "& $env:ComSpec '/d' '/c' $shim @shimArgs"
  ].join('; ')

  return [...buildPwshCommandArgs(bridgeCommand), commandPath, ...args]
}

export async function execPwshCommand(command: string, options: ExecFileOptionsWithStringEncoding = {}) {
  return execFileAsync(resolveWindowsPwshExecutable(), buildPwshCommandArgs(command), {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
    ...options
  })
}
