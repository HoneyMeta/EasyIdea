import { existsSync, mkdirSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'

import { app } from 'electron'

/** The `resources` folder shipped inside the app. */
export function getResourcePath(): string {
  return path.join(app.getAppPath(), 'resources')
}

/** `{userData}/Data`, created when missing. */
export function getDataPath(): string {
  const dir = path.join(app.getPath('userData'), 'Data')
  makeSureDirExists(dir)
  return dir
}

export function makeSureDirExists(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
}

/** Sum of the sizes of every regular file below `directoryPath`, walking sub-folders one at a time. */
export async function calculateDirectorySize(directoryPath: string): Promise<number> {
  let bytes = 0
  for (const name of await readdir(directoryPath)) {
    const entryPath = path.join(directoryPath, name)
    const info = await stat(entryPath)
    if (info.isDirectory()) {
      bytes += await calculateDirectorySize(entryPath)
    } else if (info.isFile()) {
      bytes += info.size
    }
  }
  return bytes
}

const PROXY_VARIABLES = ['HTTPS_PROXY', 'HTTP_PROXY', 'grpc_proxy', 'http_proxy', 'https_proxy'] as const

/** Strips the proxy variables from an environment map (in place) before handing it to a child process. */
export function removeEnvProxy(env: Record<string, string>): void {
  for (const name of PROXY_VARIABLES) {
    delete env[name]
  }
}
