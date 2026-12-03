import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const repoRoot = path.resolve(__dirname, '..')
const scannedFiles = [
  'package.json',
  'pnpm-lock.yaml',
  'README.md',
  'electron.vite.config.ts',
  'src/renderer/src/i18n/locales/en-US.json',
  'src/renderer/src/i18n/locales/zh-CN.json'
]

describe('SuperDoc cleanup', () => {
  it('keeps runtime dependencies and public docs free of SuperDoc references', () => {
    for (const relativePath of scannedFiles) {
      const source = fs.readFileSync(path.join(repoRoot, relativePath), 'utf8')
      expect(source, relativePath).not.toMatch(/@superdoc-dev\/react|\bsuperdoc\b|SuperDoc/)
    }
  })
})
