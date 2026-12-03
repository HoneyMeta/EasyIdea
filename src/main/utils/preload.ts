import { existsSync } from 'fs'
import { join } from 'path'

const PRELOAD_EXTENSIONS = ['.mjs', '.js', '.cjs'] as const

export function resolvePreloadPath(entryName = 'index'): string {
  const candidates = PRELOAD_EXTENSIONS.map((extension) => join(__dirname, `../preload/${entryName}${extension}`))
  return candidates.find((candidate) => existsSync(candidate)) || candidates[0]
}
