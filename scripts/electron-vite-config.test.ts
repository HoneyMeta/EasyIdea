import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'

const config = readFileSync(resolve(__dirname, '../electron.vite.config.ts'), 'utf-8')

describe('electron-vite preload config', () => {
  it('keeps Electron external in preload builds', () => {
    expect(config).toMatch(/preload:\s*{[\s\S]*rollupOptions:\s*{[\s\S]*external:\s*\[\s*['"]electron['"]\s*\]/)
  })
})

describe('electron-vite renderer dev server', () => {
  it('only warms up files that exist (a missing one logs a pre-transform error on every `pnpm dev`)', () => {
    const warmup = config.match(/warmup:\s*{\s*clientFiles:\s*\[([\s\S]*?)\]/)
    expect(warmup).not.toBeNull()
    const files = [...warmup![1].matchAll(/resolve\(__dirname,\s*'([^']+)'\)/g)].map((m) => m[1])
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter((file) => !existsSync(resolve(__dirname, '..', file)))).toEqual([])
  })
})
