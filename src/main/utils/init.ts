import * as fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { isLinux, isPortable, isWin } from '@main/constant'
import { HOME_EASYIDEA_DIR } from '@shared/config/constant'
import { app } from 'electron'

// Runs from bootstrap before anything reads userData, so this file only imports node, electron and constants.
//
// ~/.easyidea/config/config.json remembers a custom data folder per installed executable:
//   { "appDataPath": [{ "executablePath": "...", "dataPath": "..." }] }
// Releases before that stored a single string in "appDataPath".

type DataFolderEntry = { executablePath: string; dataPath: string }
type LauncherConfig = { appDataPath?: string | DataFolderEntry[] } & Record<string, unknown>

function launcherConfigPath(): string {
  return path.join(os.homedir(), HOME_EASYIDEA_DIR, 'config', 'config.json')
}

/** A stable path for this install. AppImage and portable builds run from a temp copy, so use their real location. */
function installIdentity(): string {
  if (isLinux && process.env.APPIMAGE) {
    return path.join(path.dirname(process.env.APPIMAGE), 'easyidea.appimage')
  }
  if (isWin && isPortable) {
    return path.join(process.env.PORTABLE_EXECUTABLE_DIR || '', 'easyidea-portable.exe')
  }
  return app.getPath('exe')
}

function canWrite(dir: string): boolean {
  try {
    fs.accessSync(dir, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

function readLauncherConfig(): LauncherConfig | null {
  const file = launcherConfigPath()
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as LauncherConfig) : null
}

/** The data folder chosen for this install, when it still exists and is writable. */
function chosenDataFolder(): string | null {
  try {
    const setting = readLauncherConfig()?.appDataPath
    if (!setting) return null

    let folder: string | undefined
    if (typeof setting === 'string') {
      folder = setting
      updateAppDataConfig(setting) // convert the old single-path format
    } else {
      const identity = installIdentity()
      folder = setting.find((entry) => entry.executablePath === identity)?.dataPath
    }

    return folder && fs.existsSync(folder) && canWrite(folder) ? folder : null
  } catch {
    return null
  }
}

/** Points userData at the user's chosen folder, or at `<exe dir>/data` for the portable build. */
export function initAppDataDir(): void {
  const chosen = chosenDataFolder()
  if (chosen) {
    app.setPath('userData', chosen)
  } else if (isPortable) {
    app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR || app.getPath('exe'), 'data'))
  }
}

/** Records `appDataPath` as this install's data folder, keeping the entries of other installs. */
export function updateAppDataConfig(appDataPath: string): void {
  const file = launcherConfigPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })

  const config: LauncherConfig = readLauncherConfig() ?? {}
  const entries = Array.isArray(config.appDataPath) ? config.appDataPath : []
  const identity = installIdentity()
  const mine = entries.find((entry) => entry.executablePath === identity)
  if (mine) {
    mine.dataPath = appDataPath
  } else {
    entries.push({ executablePath: identity, dataPath: appDataPath })
  }
  config.appDataPath = entries

  fs.writeFileSync(file, JSON.stringify(config, null, 2))
}
