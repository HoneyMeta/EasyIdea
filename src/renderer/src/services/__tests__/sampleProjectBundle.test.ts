import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import type { ProjectBackupData } from '../ProjectExportService'
import {
  joinNativePath,
  resolveSampleBundleDir,
  rewriteSampleBackup,
  rewriteSamplePath,
  SAMPLE_PROJECT_BACKUP_FILE,
  SAMPLE_PROJECT_ENTRIES,
  SAMPLE_PROJECT_FILES_DIR,
  SAMPLE_PROJECT_ROOT_TOKEN,
  shiftSampleTodoDueDate
} from '../sampleProjectBundle'

const TOKEN = SAMPLE_PROJECT_ROOT_TOKEN

function buildBackup(): ProjectBackupData {
  return {
    version: 1,
    exportedAt: '2026-11-08T00:00:00.000Z',
    project: {
      id: 'p1',
      name: 'Sample',
      language: 'zh',
      dataPath: TOKEN,
      gitInitialized: true,
      statusId: 'writing',
      progress: 55,
      statusHistory: [{ at: '2026-11-07T09:14:20.278Z', source: 'user', statusId: 'writing' }],
      todos: [
        { id: 't1', text: 'a', done: false, createdAt: '2026-11-07T09:14:20.322Z', dueDate: '2026-11-10' },
        { id: 't2', text: 'b', done: false, createdAt: '2026-11-07T09:14:20.322Z' }
      ],
      createdAt: '2026-11-07T09:14:20.201Z',
      updatedAt: '2026-11-07T09:14:20.201Z'
    },
    idea_maps: [],
    idea_annotations: [],
    idea_snapshots: [],
    writing_items: [{ id: 'w1', projectId: 'p1', itemType: 'main', filePath: `${TOKEN}/papers/main`, orderIndex: 0 }],
    writing_snapshots: [],
    report_items: [],
    report_releases: [],
    datahub_items: [
      {
        id: 'd1',
        projectId: 'p1',
        type: 'figure',
        name: 'fig',
        renderedImagePath: `${TOKEN}/datahub/d1/versions/v1.png`,
        imageVersionsJson: JSON.stringify([{ id: 'v1', imagePath: `${TOKEN}/datahub/d1/versions/v1.png` }]),
        createdAt: '',
        updatedAt: ''
      }
    ],
    references: [
      {
        id: 'r1',
        projectId: 'p1',
        importance: 5,
        title: `Mentions ${TOKEN} in the middle`,
        pdfPath: `${TOKEN}/references/pdfs/r1/a.pdf`,
        imagePathsJson: JSON.stringify([`${TOKEN}/references/r1/imgs/1.jpg`]),
        createdAt: ''
      }
    ],
    authors: [],
    module_chat_sessions: []
  }
}

describe('sampleProjectBundle', () => {
  it('resolves the bundle under app.asar.unpacked when packaged', () => {
    expect(resolveSampleBundleDir('C:\\Program Files\\EasyIdea\\resources\\app.asar\\resources')).toBe(
      'C:\\Program Files\\EasyIdea\\resources\\app.asar.unpacked\\resources\\sample-project'
    )
    expect(resolveSampleBundleDir('/Applications/EasyIdea.app/Contents/Resources/app.asar/resources')).toBe(
      '/Applications/EasyIdea.app/Contents/Resources/app.asar.unpacked/resources/sample-project'
    )
    expect(resolveSampleBundleDir('/repo/resources')).toBe('/repo/resources/sample-project')
  })

  it('joins paths with the base separator', () => {
    expect(joinNativePath('D:\\Projects\\', 'a/b', 'c')).toBe('D:\\Projects\\a\\b\\c')
    expect(joinNativePath('/home/u', 'a\\b')).toBe('/home/u/a/b')
  })

  it('rewrites token-prefixed paths to the target directory', () => {
    expect(rewriteSamplePath(`${TOKEN}/references/pdfs/a.pdf`, 'D:\\EasyIdeaProjects\\demo')).toBe(
      'D:\\EasyIdeaProjects\\demo\\references\\pdfs\\a.pdf'
    )
    expect(rewriteSamplePath(`${TOKEN}/papers/main`, '/home/u/projects/demo/')).toBe(
      '/home/u/projects/demo/papers/main'
    )
    expect(rewriteSamplePath('plain text', '/x')).toBe('plain text')
  })

  it('rewrites nested JSON fields, marks the sample and resets workbench history', () => {
    const now = new Date(2027, 0, 15, 10, 0, 0)
    const result = rewriteSampleBackup(buildBackup(), 'D:\\P\\demo', now)

    expect(result.project.dataPath).toBe('D:\\P\\demo')
    expect(result.project.isSample).toBe(true)
    expect(result.project.gitInitialized).toBe(false)
    expect(result.project.statusHistory).toEqual([])
    expect(result.writing_items[0].filePath).toBe('D:\\P\\demo\\papers\\main')
    expect(result.datahub_items[0].renderedImagePath).toBe('D:\\P\\demo\\datahub\\d1\\versions\\v1.png')
    expect(JSON.parse(result.datahub_items[0].imageVersionsJson || '[]')[0].imagePath).toBe(
      'D:\\P\\demo\\datahub\\d1\\versions\\v1.png'
    )
    expect(JSON.parse(result.references[0].imagePathsJson || '[]')).toEqual([
      'D:\\P\\demo\\references\\r1\\imgs\\1.jpg'
    ])
    // 只替换路径前缀，正文里出现的占位符原样保留
    expect(result.references[0].title).toBe(`Mentions ${TOKEN} in the middle`)
    expect(result.project.todos?.[0].dueDate).toBe('2027-01-18')
    expect(result.project.todos?.[0].createdAt).toBe(now.toISOString())
    expect(result.project.todos?.[1].dueDate).toBeUndefined()
  })

  it('shifts todo due dates by their offset from creation', () => {
    const now = new Date(2026, 11, 30)
    expect(shiftSampleTodoDueDate('2026-11-17', '2026-11-07T09:14:20.383Z', now)).toBe('2027-01-09')
    expect(shiftSampleTodoDueDate('not-a-date', '2026-11-07T09:14:20.383Z', now)).toBe('not-a-date')
  })

  describe('shipped bundle', () => {
    const bundleDir = path.resolve(__dirname, '../../../../../resources/sample-project')
    const filesDir = path.join(bundleDir, SAMPLE_PROJECT_FILES_DIR)
    const backup = JSON.parse(
      fs.readFileSync(path.join(bundleDir, SAMPLE_PROJECT_BACKUP_FILE), 'utf8')
    ) as ProjectBackupData

    it('lists exactly the top-level entries that get copied', () => {
      expect(fs.readdirSync(filesDir).sort()).toEqual([...SAMPLE_PROJECT_ENTRIES].sort())
    })

    it('only references files that exist in the bundle', () => {
      const rewritten = rewriteSampleBackup(backup, filesDir.replace(/\\/g, '/'))
      const paths: string[] = []
      const collect = (value: unknown, key?: string) => {
        if (typeof value === 'string') {
          if (key?.endsWith('Json') && value.trim().startsWith('[')) {
            collect(JSON.parse(value))
          } else if (value.startsWith(filesDir.replace(/\\/g, '/'))) {
            paths.push(value)
          }
        } else if (Array.isArray(value)) {
          value.forEach((entry) => collect(entry))
        } else if (value && typeof value === 'object') {
          Object.entries(value).forEach(([entryKey, entry]) => collect(entry, entryKey))
        }
      }
      collect(rewritten)

      expect(paths.length).toBeGreaterThan(10)
      expect(paths.filter((filePath) => !fs.existsSync(filePath))).toEqual([])
      expect(JSON.stringify(backup)).not.toMatch(/[A-Z]:\\\\/)
    })

    it('ships no credentials or build artifacts', () => {
      const listed: string[] = []
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const fullPath = path.join(dir, entry.name)
          if (entry.isDirectory()) walk(fullPath)
          else listed.push(fullPath)
        }
      }
      walk(bundleDir)
      expect(listed.filter((file) => /opencode\.json$|\.(aux|log|synctex\.gz|bak)$/i.test(file))).toEqual([])
      const totalBytes = listed.reduce((sum, file) => sum + fs.statSync(file).size, 0)
      expect(totalBytes).toBeLessThan(15 * 1024 * 1024)
    })

    it("names Windows' Chinese fonts only for Windows in the sample paper", () => {
      // SimSun and Microsoft YaHei do not exist on macOS or Linux: set there, all Chinese text drops out of the PDF
      const tex = fs.readFileSync(path.join(filesDir, 'papers', 'main', 'main.tex'), 'utf8')
      const outsideWindowsBranch = tex.replace(/(?<!\\)%.*$/gm, '').replace(/\\ifcjkwindows\b[\s\S]*?\\fi\b/g, '')
      expect(outsideWindowsBranch).not.toMatch(/SimSun|Microsoft YaHei|SimHei|KaiTi|FangSong/)
      expect(tex).toMatch(/\\sys_if_platform_windows:T\s*\{\s*\\cjkwindowstrue\s*\}/)
      // ctex picks its own fonts unless a branch has set fontset=none for its fonts
      expect(tex).toMatch(/\\usepackage\[UTF8\]\{ctex\}/)
    })
  })
})
