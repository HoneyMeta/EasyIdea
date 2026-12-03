import * as fs from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { ScopedSkillService } from '../ScopedSkillService'

const asFileStats = () => ({
  isDirectory: () => false,
  isFile: () => true,
  isSymbolicLink: () => false
})

const asDirectoryStats = () => ({
  isDirectory: () => true,
  isFile: () => false,
  isSymbolicLink: () => false
})

describe('ScopedSkillService local skill resources', () => {
  it('can copy the resource SKILL.md as the installed skill body', async () => {
    const service = ScopedSkillService.getInstance() as unknown as {
      copyResourceSkillMarkdown: (sourceDir: string, destSkillFilePath: string) => Promise<void>
    }

    const lstat = vi.fn<(targetPath: string) => Promise<ReturnType<typeof asFileStats>>>(async () => asFileStats())
    const copyFile = vi.fn(async () => undefined)
    ;(fs.promises as unknown as { copyFile: typeof copyFile; lstat: typeof lstat }).lstat = lstat
    ;(fs.promises as unknown as { copyFile: typeof copyFile; lstat: typeof lstat }).copyFile = copyFile

    await service.copyResourceSkillMarkdown(
      '/resources/builtin-skills/docx-workbench-live',
      '/user/.claude/skills/builtin-docx-workbench-live/SKILL.md'
    )

    expect(normalizePath(lstat.mock.calls[0]?.[0])).toBe('/resources/builtin-skills/docx-workbench-live/SKILL.md')
    expect(
      (copyFile.mock.calls as unknown as Array<[unknown, unknown]>).map(([source, dest]) => [
        normalizePath(source),
        normalizePath(dest)
      ])
    ).toContainEqual([
      '/resources/builtin-skills/docx-workbench-live/SKILL.md',
      '/user/.claude/skills/builtin-docx-workbench-live/SKILL.md'
    ])
  })

  it('copies adjacent resource files and scripts without overwriting SKILL.md', async () => {
    const service = ScopedSkillService.getInstance() as unknown as {
      copyLocalSkillResources: (sourceDir: string, destDir: string) => Promise<void>
    }

    const readdir = fs.promises.readdir as any
    const mkdir = fs.promises.mkdir as any
    const lstat = vi.fn(async (targetPath: string) => {
      const normalized = normalizePath(targetPath)
      return normalized.endsWith('/scripts') ? asDirectoryStats() : asFileStats()
    })
    const copyFile = vi.fn(async () => undefined)

    ;(fs.promises as unknown as { copyFile: typeof copyFile; lstat: typeof lstat }).lstat = lstat
    ;(fs.promises as unknown as { copyFile: typeof copyFile; lstat: typeof lstat }).copyFile = copyFile

    readdir.mockImplementation(async (targetPath: fs.PathLike) => {
      const normalized = normalizePath(targetPath)
      if (normalized.endsWith('/scripts')) {
        return [{ name: 'ooxml.py' }] as fs.Dirent[]
      }
      return [
        { name: 'SKILL.md' },
        { name: 'edit-existing.md' },
        { name: 'create-pptxgenjs.md' },
        { name: 'scripts' }
      ] as fs.Dirent[]
    })
    mkdir.mockResolvedValue(undefined)

    await service.copyLocalSkillResources('/resources/builtin-skills/pptx', '/user/.claude/skills/builtin-office-pptx')

    const copiedPairs = (copyFile.mock.calls as unknown as Array<[unknown, unknown]>).map((call) => [
      normalizePath(call[0]),
      normalizePath(call[1])
    ])

    expect(copiedPairs).toContainEqual([
      '/resources/builtin-skills/pptx/edit-existing.md',
      '/user/.claude/skills/builtin-office-pptx/edit-existing.md'
    ])
    expect(copiedPairs).toContainEqual([
      '/resources/builtin-skills/pptx/create-pptxgenjs.md',
      '/user/.claude/skills/builtin-office-pptx/create-pptxgenjs.md'
    ])
    expect(copiedPairs).toContainEqual([
      '/resources/builtin-skills/pptx/scripts/ooxml.py',
      '/user/.claude/skills/builtin-office-pptx/scripts/ooxml.py'
    ])
    expect(copiedPairs.some(([source, dest]) => source.includes('SKILL.md') || dest.includes('SKILL.md'))).toBe(false)
  })
})

function normalizePath(value: unknown): string {
  return String(value).replace(/\\/g, '/')
}
