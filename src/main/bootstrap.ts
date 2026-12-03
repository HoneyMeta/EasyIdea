/**
 * Runs before anything else in the main process (first import of index.ts).
 *
 * 1. Packaged builds switch userData to the folder the user chose (or the portable folder).
 * 2. After "move data folder", the app restarts with --new-data-path=<dir>. On Windows some
 *    folders (logs, network caches) are locked while the renderer runs, so they are copied here,
 *    before any window exists.
 */
import { occupiedDirs } from '@shared/config/constant'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'

import { initAppDataDir } from './utils/init'

const NEW_DATA_PATH_FLAG = '--new-data-path='

if (app.isPackaged) initAppDataDir()

function copyLockedFoldersToNewDataPath(): void {
  const target = process.argv
    .slice(1)
    .find((arg) => arg.startsWith(NEW_DATA_PATH_FLAG))
    ?.split(NEW_DATA_PATH_FLAG)[1]
  if (!target || process.platform !== 'win32') return

  const current = app.getPath('userData')
  for (const folder of occupiedDirs) {
    const from = path.join(current, folder)
    if (fs.existsSync(from)) fs.cpSync(from, path.join(target, folder), { recursive: true })
  }
}

copyLockedFoldersToNewDataPath()
