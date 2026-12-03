/**
 * Locations of EasyIdea's managed opencode-mem configuration. Shared by the main process
 * (OpenCodeMemoryService writes the files before every turn) and the OpenCode host (the memory
 * plugin reads them), so it must stay free of electron imports.
 *
 * Layout under the memory base directory (`<userData>/.easyidea-memory`):
 *   opencode-mem.jsonc                       global settings (EASYIDEA_OPENCODE_MEM_CONFIG_FILE)
 *   projects/<key>/opencode-mem.jsonc        per-project settings, keyed by the project folder
 *   data/                                    memory store (storagePath in both files)
 */
import { createHash } from 'node:crypto'
import path from 'node:path'

import {
  OPENCODE_MEMORY_CONFIG_FILENAME,
  OPENCODE_MEMORY_ENV_CONFIG_DIR,
  OPENCODE_MEMORY_ENV_CONFIG_FILE,
  OPENCODE_MEMORY_PROJECTS_DIRNAME
} from '../../../../packages/shared/openCodeMemory'

export function normalizeMemoryProjectPath(value?: string): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? path.resolve(trimmed) : undefined
}

/** Stable per-project key: the same folder always maps to the same config directory (case-insensitive). */
export function memoryProjectKey(projectPath: string): string {
  return createHash('sha256')
    .update((normalizeMemoryProjectPath(projectPath) || path.resolve(process.cwd())).toLowerCase())
    .digest('hex')
    .slice(0, 24)
}

export function memoryProjectConfigPath(baseDir: string, projectPath: string): string {
  return path.join(
    baseDir,
    OPENCODE_MEMORY_PROJECTS_DIRNAME,
    memoryProjectKey(projectPath),
    OPENCODE_MEMORY_CONFIG_FILENAME
  )
}

export type MemoryEnvPaths = {
  /** EasyIdea memory base directory (also opencode-mem's CONFIG_DIR). */
  baseDir: string
  globalConfigFile: string
}

/** The managed paths the main process put into the host environment, if any. */
export function readMemoryEnvPaths(env: NodeJS.ProcessEnv = process.env): MemoryEnvPaths | undefined {
  const baseDir = env[OPENCODE_MEMORY_ENV_CONFIG_DIR]
  if (!baseDir) return undefined
  return {
    baseDir,
    globalConfigFile: env[OPENCODE_MEMORY_ENV_CONFIG_FILE] || path.join(baseDir, OPENCODE_MEMORY_CONFIG_FILENAME)
  }
}
