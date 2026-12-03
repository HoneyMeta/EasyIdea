import { app } from 'electron'
import macosRelease from 'macos-release'
import os from 'os'

// Builds the browser-like User-Agent the updater sends, e.g.
// "Mozilla/5.0 (Windows 11; x86_64) AppleWebKit/537.36 (KHTML, like Gecko) EasyIdea/2.0.0 Chrome/124.0.0.0 Safari/537.36"

const WINDOWS_11_FIRST_BUILD = 22000

function macOsLabel(arch: string): string {
  let version: string
  try {
    version = macosRelease().version
  } catch {
    // macos-release does not know this kernel yet: use the Darwin major.minor instead
    version = os.release().split('.').slice(0, 2).join('.')
  }
  const prefix = arch === 'arm64' ? 'Mac OS X' : 'Intel Mac OS X'
  return `${prefix} ${version.replaceAll('.', '_')}`
}

function osLabel(platform: NodeJS.Platform, arch: string): string {
  if (platform === 'win32') {
    const build = Number.parseInt(os.release().split('.')[2], 10)
    return build >= WINDOWS_11_FIRST_BUILD ? 'Windows 11' : 'Windows 10'
  }
  if (platform === 'darwin') return macOsLabel(arch)
  if (platform === 'linux') return `Linux ${arch}`
  return `${platform} ${arch}`
}

function archLabel(arch: string): string {
  return arch === 'x64' ? 'x86_64' : arch
}

export function generateUserAgent(): string {
  const { platform, arch } = process
  const system = `${osLabel(platform, arch)}; ${archLabel(arch)}`
  return `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) EasyIdea/${app.getVersion()} Chrome/124.0.0.0 Safari/537.36`
}
