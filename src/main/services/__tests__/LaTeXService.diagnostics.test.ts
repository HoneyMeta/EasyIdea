/**
 * The compile diagnostics LaTeXService shows (toast, compile log) are in the app language: English
 * when the user chose English, the original Chinese wording otherwise.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const language = vi.hoisted(() => ({ current: 'en-US' }))

vi.mock('../ConfigManager', () => ({ configManager: { getLanguage: () => language.current } }))
vi.mock('../LaTeXInstallerService', () => ({ latexInstallerService: {} }))

import { __testUtils } from '../LaTeXService'

const HAN = /\p{Script=Han}/u
const timeout = Object.assign(new Error('timed out'), { timeoutMs: 120_000 }) as never

/** One compile per diagnostic the log can produce. */
function compileScenarios() {
  const base = { isMiKTeX: false, timeoutError: null, recipe: 'xelatex', effectiveRecipe: 'xelatex', source: null }
  return [
    { ...base, log: "! I can't find file `OT'." },
    { ...base, isMiKTeX: true, log: "! LaTeX Error: File `ctex.sty' not found." },
    { ...base, isMiKTeX: true, timeoutError: timeout, log: "! LaTeX Error: File `ctex.sty' not found." },
    { ...base, isMiKTeX: true, timeoutError: timeout, log: '' },
    { ...base, timeoutError: timeout, log: '' },
    { ...base, source: '\\documentclass{article}\n中文正文', log: 'Missing character: There is no 中 in font cmr10!' },
    {
      ...base,
      source: '\\documentclass{ctexart}\n中文正文',
      log: 'Missing character: There is no 中 in font [lmroman10-regular]:mapping=tex-text;!'
    },
    { ...base, log: 'Local TeX Live (2023) is older than remote repository (2026)' },
    { ...base, log: 'tlmgr itself needs to be updated' },
    { ...base, isMiKTeX: true, log: 'major issue: could not connect to the package repository: failed' },
    { ...base, recipe: 'latexmk', log: "latexmk: script engine 'perl' not found" },
    { ...base, recipe: 'xelatex', log: "latexmk: script engine 'perl' not found" }
  ] as Array<Parameters<typeof __testUtils.buildCompileDiagnostics>[0]>
}

/** One failed tlmgr command per diagnostic it can produce. */
function commandScenarios() {
  const base = { missingFile: 'ctex.sty', texLiveYear: '2023', packageName: 'ctex' }
  return [
    { ...base, phase: 'install', error: new Error('Local TeX Live (2023) is older than remote repository (2026)') },
    {
      ...base,
      phase: 'install',
      error: new Error(
        'versions supported by the repository (2024--2026) do not include the version of the local installation (2023)'
      )
    },
    {
      ...base,
      texLiveYear: null,
      phase: 'search',
      error: new Error(
        'versions supported by the repository (2024--2026) do not include the version of the local installation (2023)'
      )
    },
    { ...base, phase: 'install', error: new Error('mkdir: permission denied') },
    { ...base, phase: 'update-self', error: new Error('mkdir: permission denied') },
    { ...base, phase: 'install', error: new Error('tlmgr itself needs to be updated') },
    { ...base, texLiveYear: null, phase: 'search', error: new Error('tlmgr itself needs to be updated') },
    { ...base, phase: 'search', error: new Error('connection timeout') },
    { ...base, phase: 'install', error: new Error('boom') },
    { ...base, packageName: undefined, phase: 'update-self', error: new Error('boom') }
  ] as Array<Parameters<typeof __testUtils.buildTeXLiveCommandDiagnostic>[0]>
}

const FATAL_LOGS = [
  'No output PDF file written',
  'dvipdfmx: fatal: ...',
  'miktex-makepk: PK font cmr10 could not be created. ... miktex-makepk did not succeed',
  'Cannot proceed without .vf or "physical" font for PDF output...',
  'xelatex.exe: did not succeed',
  'Fatal error occurred, no output PDF file produced!'
]

/** Every diagnostic the scenarios produce, and the compile-log section they make. */
function everyText(): string[] {
  const diagnostics = [
    ...compileScenarios().flatMap((scenario) => __testUtils.buildCompileDiagnostics(scenario)),
    ...commandScenarios().map((scenario) => __testUtils.buildTeXLiveCommandDiagnostic(scenario))
  ]
  return [
    ...diagnostics.flatMap((diagnostic) => [diagnostic.title, diagnostic.message, ...(diagnostic.suggestions ?? [])]),
    __testUtils.formatCompileDiagnostics(diagnostics),
    ...FATAL_LOGS.map((log) => __testUtils.detectFatalCompileFailure(log) ?? '')
  ]
}

describe('LaTeX compile diagnostics', () => {
  const originalPlatform = process.platform

  beforeEach(() => {
    // the macOS suggestions and the macOS admin diagnostic only appear there
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    language.current = 'en-US'
  })

  it('are in English in the English UI', () => {
    language.current = 'en-US'
    const [missingFile] = __testUtils.buildCompileDiagnostics(compileScenarios()[0])
    expect(missingFile).toMatchObject({
      code: 'latex_missing_file',
      title: 'A LaTeX file is missing',
      message:
        'The compile log shows a missing file: OT. This usually means its package is not installed, or installing it failed.'
    })
    expect(__testUtils.formatCompileDiagnostics([missingFile])).toContain(
      '\nSuggestions: On macOS EasyIdea first tries'
    )
    // several suggestions read as sentences
    const [miktexMissingFile] = __testUtils.buildCompileDiagnostics(compileScenarios()[1])
    expect(__testUtils.formatCompileDiagnostics([miktexMissingFile])).toContain(
      'Suggestions: First check whether MiKTeX installed the package automatically. If the automatic installation failed'
    )

    const texts = everyText()
    expect(texts.length).toBeGreaterThan(60)
    for (const text of texts) {
      expect(text).not.toContain('writing.compileDiagnostics.')
      // the CJK diagnostics may quote the missing Chinese glyph itself
      expect(text.replace(/中/g, '')).not.toMatch(HAN)
    }
  })

  it('keep their Chinese wording in the Chinese UI', () => {
    language.current = 'zh-CN'
    const [missingFile] = __testUtils.buildCompileDiagnostics(compileScenarios()[0])
    expect(missingFile.title).toBe('检测到缺失的 LaTeX 文件')
    expect(missingFile.message).toBe('编译日志显示缺失文件：OT。这通常意味着对应宏包尚未安装或安装失败。')
    expect(__testUtils.formatCompileDiagnostics([missingFile])).toBe(
      '[error] 检测到缺失的 LaTeX 文件\n编译日志显示缺失文件：OT。这通常意味着对应宏包尚未安装或安装失败。\n建议：macOS 下会优先尝试用 tlmgr 自动补包；若仍失败，请继续查看后续诊断中的仓库、权限或自更新提示。'
    )
    expect(__testUtils.detectFatalCompileFailure('No output PDF file written')).toBe(
      '未生成 PDF（No output PDF file written）'
    )
    for (const text of everyText()) expect(text).not.toContain('writing.compileDiagnostics.')
  })
})
