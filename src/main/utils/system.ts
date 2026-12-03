import os from 'node:os'

import { isMac, isWin } from '@main/constant'

const CPU_FALLBACK = 'Unknown CPU'

export function getDeviceType(): 'mac' | 'windows' | 'linux' {
  if (isMac) return 'mac'
  if (isWin) return 'windows'
  return 'linux'
}

export function getHostname(): string {
  return os.hostname()
}

/** Model name of the first logical CPU, or a placeholder when the OS does not report one. */
export function getCpuName(): string {
  try {
    return os.cpus()?.[0]?.model || CPU_FALLBACK
  } catch {
    return CPU_FALLBACK
  }
}
