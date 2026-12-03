import { exec as sudoExec } from '@expo/sudo-prompt'
import { loggerService } from '@logger'
import { t } from '@main/utils/locales'
import { IpcChannel } from '@shared/IpcChannel'
import { type ChildProcess, spawn } from 'child_process'
import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import fs from 'fs'
import StreamZip from 'node-stream-zip'
import os from 'os'
import path from 'path'

import { configManager } from './ConfigManager'
import { latexInstallerService } from './LaTeXInstallerService'

const logger = loggerService.withContext('LaTeXService')

export interface TeXDistribution {
  name: string
  version: string
  path: string
}

export interface CompileResult {
  success: boolean
  pdfPath?: string
  log: string
  errors: string[]
  warnings: string[]
  timedOut?: boolean
  timeoutMs?: number
  diagnosisCode?: string
  diagnosisMessage?: string
  diagnostics?: CompileDiagnostic[]
}

const DIAGNOSTIC_KEY_PREFIX = 'writing.compileDiagnostics.'

/** A compile diagnostic's text in the app language (writing.compileDiagnostics.*). */
function diagnosticText(key: string, values?: Record<string, string | number>): string {
  return t(DIAGNOSTIC_KEY_PREFIX + key, values)
}

export interface CompileDiagnostic {
  code: string
  severity: 'info' | 'warning' | 'error'
  title: string
  message: string
  suggestions?: string[]
}

export interface InverseSearchResult {
  success: boolean
  inputPath?: string
  line?: number
  column?: number
  message?: string
}

type Recipe = 'latexmk' | 'pdflatex' | 'xelatex' | 'lualatex'
const CONFIG_KEY_PDFLATEX_PATH = 'latexPdflatexPath'
const MIKTEX_INSTALLER_CAPABLE_COMMANDS = new Set(['pdflatex', 'xelatex', 'lualatex'])
const LATEX_COMMAND_TIMEOUT_MS = 120000
const TLMGR_COMMAND_TIMEOUT_MS = 180000
const TEXLIVE_HISTORIC_REPOSITORY_BASE = 'https://ftp.math.utah.edu/pub/tex/historic/systems/texlive'
const TEXLIVE_TLMGR_UPDATER_URL = 'https://mirror.ctan.org/systems/texlive/tlnet/update-tlmgr-latest.sh'
const TEXLIVE_TLNET_ARCHIVE_BASE = 'https://mirror.ctan.org/systems/texlive/tlnet'
const TEXLIVE_AUTO_INSTALLABLE_EXTENSIONS = new Set([
  '.cls',
  '.sty',
  '.bst',
  '.bbx',
  '.cbx',
  '.cfg',
  '.def',
  '.fd',
  '.lbx'
])
const TEXLIVE_REPOSITORY_MISMATCH_PATTERN = /Local TeX Live \((\d{4})\) is older than remote repository \((\d{4})\)/i
const TEXLIVE_UNSUPPORTED_LOCAL_VERSION_PATTERN =
  /versions supported by the repository[\s\S]*do not include the version of the local installation\s*\(?(\d{4})\)?/i
const TEXLIVE_PERMISSION_DENIED_PATTERN = /permission denied|not writable|EACCES|administrator/i
const TEXLIVE_TLMGR_SELF_UPDATE_PATTERN = /tlmgr itself needs to be updated/i
const LATEX_TEMPLATE_MANIFEST_NAME = '.easyidea-template.json'
const LATEX_TEMPLATE_IMPORT_PREFIX = 'easyidea-latex-template-'
const LATEX_TEMPLATE_IMPORT_MAX_EXTRACTED_SIZE = 200 * 1024 * 1024
const LATEX_TEMPLATE_IMPORT_MAX_FILES = 2000
const CJK_CHARACTER_PATTERN = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u
const CJK_CHARACTER_GLOBAL_PATTERN = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu
const CJK_MISSING_CHARACTER_PATTERN = /Missing character:\s+There is no (.+?) in font ([^!\r\n]+)!?/g
const CJK_SUPPORT_PACKAGE_PATTERN =
  /\\documentclass(?:\[[^\]]*\])?\{ctex[^}]*\}|\\usepackage(?:\[[^\]]*\])?\{(?:ctex|fontspec|xeCJK|luatexja(?:-fontspec)?)(?:,|\})|\\setCJKmainfont\b|\\setmainfont\b/u

interface CompileAttemptResult {
  success: boolean
  pdfPath?: string
  log: string
  errors: string[]
  warnings: string[]
  timeoutError: LaTeXCommandTimeoutError | null
  diagnostics: CompileDiagnostic[]
}

interface TeXLiveInfo {
  year: string | null
  installationPath: string | null
  tlmgrVersionYear: string | null
}

interface MissingPackageInstallResult {
  success: boolean
  installedPackage?: string
  diagnostics: CompileDiagnostic[]
}

interface MissingCjkGlyphWarning {
  glyph: string
  font: string
}

const MIKTEX_REPOSITORY_CONTEXT_PATTERN =
  /(?:\brepository\b|\bsource repository\b|\bpackage repository\b|\bdownload(?:ing|ed)?\b|\bconnect(?:ion|ing)?\b|\bnetwork\b|\bproxy\b|\bssl\b|\btls\b|宏包仓库|源仓库|远程仓库|仓库访问|仓库连接|网络|代理|连接|下载|证书)/i

const MIKTEX_REPOSITORY_FAILURE_PATTERN =
  /(?:\berror\b|\bfailed?\b|\bfailure\b|\bcannot\b|\bcan't\b|\bcould not\b|\bunable\b|\bdenied\b|\bunavailable\b|\btimed out\b|失败|错误|异常|无法|不能|未能|拒绝|不可用|超时)/i

interface SudoCommandError extends Error {
  stdout?: string
  stderr?: string
}

class LaTeXCommandTimeoutError extends Error {
  public readonly command: string
  public readonly args: string[]
  public readonly timeoutMs: number

  constructor(command: string, args: string[], timeoutMs: number) {
    super(`Command timed out after ${Math.round(timeoutMs / 1000)}s: ${command} ${args.join(' ')}`.trim())
    this.name = 'LaTeXCommandTimeoutError'
    this.command = command
    this.args = args
    this.timeoutMs = timeoutMs
  }
}

const RECIPES: Record<Recipe, string[][]> = {
  latexmk: [['latexmk', '-pdf', '-interaction=nonstopmode', '-synctex=1', '%DOC%']],
  pdflatex: [
    ['pdflatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%'],
    ['bibtex', '%DOC%'],
    ['pdflatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%'],
    ['pdflatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%']
  ],
  xelatex: [
    ['xelatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%'],
    ['bibtex', '%DOC%'],
    ['xelatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%'],
    ['xelatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%']
  ],
  lualatex: [
    ['lualatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%'],
    ['bibtex', '%DOC%'],
    ['lualatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%'],
    ['lualatex', '-interaction=nonstopmode', '-synctex=1', '%DOC%']
  ]
}

const AUX_EXTENSIONS = [
  '.aux',
  '.bbl',
  '.blg',
  '.fls',
  '.fdb_latexmk',
  '.log',
  '.out',
  '.toc',
  '.synctex.gz',
  '.nav',
  '.snm',
  '.vrb'
]

/* PLACEHOLDER_METHODS */

export interface TexTemplate {
  id: string
  name: string
  clsFile?: string
  category: string // texdist category or custom template group
  source: 'texdist' | 'custom'
  templateDir?: string
  entryTexPath?: string
}

interface ImportedLatexTemplateManifest {
  archiveFileName?: string
  clsFile?: string | null
  entryTexPath?: string | null
  id: string
  importedAt: string
  name: string
}

function getProjectCustomTemplateRoot(projectDataPath: string): string {
  return path.join(projectDataPath, 'papers', 'templates')
}

function sanitizeTemplateSlug(value: string): string {
  const normalized = value
    .trim()
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w\u4e00-\u9fff-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')

  return normalized || `template-${Date.now()}`
}

function prettifyTemplateName(value: string): string {
  const normalized = value
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return normalized || 'Custom Template'
}

function normalizeRelativeTemplatePath(value?: string | null): string | null {
  if (!value) return null
  const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  return normalized || null
}

function resolveTemplatePath(templateDir: string, relativePath?: string | null): string | undefined {
  const normalizedRelativePath = normalizeRelativeTemplatePath(relativePath)
  if (!normalizedRelativePath) {
    return undefined
  }
  return path.join(templateDir, normalizedRelativePath)
}

function isSafeZipEntryName(entryName: string): boolean {
  const normalized = path.posix.normalize(entryName.replace(/\\/g, '/'))
  if (!normalized || normalized === '.') return false
  if (path.posix.isAbsolute(normalized)) return false
  return !normalized.split('/').includes('..')
}

async function extractTemplateArchive(zipFilePath: string, destDir: string): Promise<void> {
  const zip = new StreamZip.async({ file: zipFilePath })

  try {
    const entries = await zip.entries()
    let totalSize = 0
    let fileCount = 0

    for (const entry of Object.values(entries)) {
      if (!isSafeZipEntryName(entry.name)) {
        throw new Error(`ZIP entry contains unsafe path: ${entry.name}`)
      }

      totalSize += entry.size
      fileCount += 1

      if (totalSize > LATEX_TEMPLATE_IMPORT_MAX_EXTRACTED_SIZE) {
        throw new Error(
          `Template archive is too large after extraction (${totalSize} > ${LATEX_TEMPLATE_IMPORT_MAX_EXTRACTED_SIZE})`
        )
      }

      if (fileCount > LATEX_TEMPLATE_IMPORT_MAX_FILES) {
        throw new Error(`Template archive contains too many files (${fileCount} > ${LATEX_TEMPLATE_IMPORT_MAX_FILES})`)
      }
    }

    await zip.extract(null, destDir)
  } finally {
    await zip.close()
  }
}

async function findPreferredExtractedTemplateRoot(extractDir: string): Promise<string> {
  let currentDir = extractDir

  for (let depth = 0; depth < 4; depth += 1) {
    const entries = await fs.promises.readdir(currentDir, { withFileTypes: true })
    const directories = entries.filter((entry) => entry.isDirectory())
    const files = entries.filter((entry) => entry.isFile())

    if (directories.length === 1 && files.length === 0) {
      currentDir = path.join(currentDir, directories[0].name)
      continue
    }

    break
  }

  return currentDir
}

async function findFirstTemplateFile(
  rootDir: string,
  predicate: (filePath: string) => boolean,
  maxDepth = 6
): Promise<string | undefined> {
  const queue: Array<{ depth: number; dirPath: string }> = [{ depth: 0, dirPath: rootDir }]

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) {
      break
    }

    const entries = await fs.promises.readdir(current.dirPath, { withFileTypes: true })
    const fileEntries = entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(current.dirPath, entry.name))
      .sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }))

    const matchedFile = fileEntries.find((filePath) => predicate(filePath))
    if (matchedFile) {
      return matchedFile
    }

    if (current.depth >= maxDepth) {
      continue
    }

    const directoryEntries = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }))

    directoryEntries.forEach((directoryName) => {
      queue.push({
        depth: current.depth + 1,
        dirPath: path.join(current.dirPath, directoryName)
      })
    })
  }

  return undefined
}

async function findTemplateEntryTexPath(rootDir: string): Promise<string | undefined> {
  const preferredMainPath = path.join(rootDir, 'main.tex')
  if (fs.existsSync(preferredMainPath)) {
    return preferredMainPath
  }

  const preferredSamplePath = await findFirstTemplateFile(rootDir, (filePath) => {
    const normalizedBaseName = path.basename(filePath).toLowerCase()
    return normalizedBaseName === 'sample.tex' || normalizedBaseName === 'template.tex'
  })

  if (preferredSamplePath) {
    return preferredSamplePath
  }

  return findFirstTemplateFile(rootDir, (filePath) => filePath.toLowerCase().endsWith('.tex'))
}

async function findTemplateClsFile(rootDir: string): Promise<string | undefined> {
  return findFirstTemplateFile(rootDir, (filePath) => filePath.toLowerCase().endsWith('.cls'))
}

async function writeImportedTemplateManifest(
  templateDir: string,
  manifest: ImportedLatexTemplateManifest
): Promise<void> {
  await fs.promises.writeFile(
    path.join(templateDir, LATEX_TEMPLATE_MANIFEST_NAME),
    JSON.stringify(manifest, null, 2),
    'utf8'
  )
}

async function readImportedTemplateManifest(templateDir: string): Promise<ImportedLatexTemplateManifest | null> {
  try {
    const manifestContent = await fs.promises.readFile(path.join(templateDir, LATEX_TEMPLATE_MANIFEST_NAME), 'utf8')
    const parsed = JSON.parse(manifestContent) as Partial<ImportedLatexTemplateManifest>
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.name !== 'string') {
      return null
    }

    return {
      archiveFileName: typeof parsed.archiveFileName === 'string' ? parsed.archiveFileName : undefined,
      clsFile: normalizeRelativeTemplatePath(parsed.clsFile) || null,
      entryTexPath: normalizeRelativeTemplatePath(parsed.entryTexPath) || null,
      id: parsed.id,
      importedAt: typeof parsed.importedAt === 'string' ? parsed.importedAt : new Date().toISOString(),
      name: parsed.name
    }
  } catch {
    return null
  }
}

async function buildCustomTemplateRecord(templateDir: string): Promise<TexTemplate> {
  const manifest = await readImportedTemplateManifest(templateDir)
  const fallbackId = `custom:${path.basename(templateDir)}`
  const entryTexPath = manifest?.entryTexPath
    ? resolveTemplatePath(templateDir, manifest.entryTexPath)
    : await findTemplateEntryTexPath(templateDir)
  const clsFile = manifest?.clsFile
    ? resolveTemplatePath(templateDir, manifest.clsFile)
    : await findTemplateClsFile(templateDir)

  return {
    id: manifest?.id || fallbackId,
    name: manifest?.name || prettifyTemplateName(path.basename(templateDir)),
    clsFile,
    category: 'project-custom',
    source: 'custom',
    templateDir,
    entryTexPath
  }
}

async function scanProjectCustomTemplates(projectDataPath?: string): Promise<TexTemplate[]> {
  if (!projectDataPath) {
    return []
  }

  const templatesRoot = getProjectCustomTemplateRoot(projectDataPath)
  if (!fs.existsSync(templatesRoot)) {
    return []
  }

  const entries = await fs.promises.readdir(templatesRoot, { withFileTypes: true })
  const templates = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => buildCustomTemplateRecord(path.join(templatesRoot, entry.name)))
  )

  return templates.sort((left, right) =>
    left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' })
  )
}

async function importTemplateArchive(
  _: IpcMainInvokeEvent,
  projectDataPath: string,
  archivePath: string
): Promise<TexTemplate> {
  const normalizedProjectDataPath = String(projectDataPath || '').trim()
  const normalizedArchivePath = String(archivePath || '').trim()

  if (!normalizedProjectDataPath) {
    throw new Error('Project data path is required')
  }
  if (!normalizedArchivePath || !normalizedArchivePath.toLowerCase().endsWith('.zip')) {
    throw new Error('Only .zip template archives are supported')
  }

  const archiveStats = await fs.promises.stat(normalizedArchivePath)
  if (!archiveStats.isFile()) {
    throw new Error(`Template archive is not a file: ${normalizedArchivePath}`)
  }

  const templatesRoot = getProjectCustomTemplateRoot(normalizedProjectDataPath)
  await fs.promises.mkdir(templatesRoot, { recursive: true })

  const templateBaseName = path.basename(normalizedArchivePath, path.extname(normalizedArchivePath))
  const templateSlugBase = sanitizeTemplateSlug(templateBaseName)
  let templateDirName = templateSlugBase
  let suffix = 1
  while (fs.existsSync(path.join(templatesRoot, templateDirName))) {
    suffix += 1
    templateDirName = `${templateSlugBase}-${suffix}`
  }

  const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), LATEX_TEMPLATE_IMPORT_PREFIX))
  const extractDir = path.join(tempRoot, 'extract')
  const targetDir = path.join(templatesRoot, templateDirName)

  try {
    await fs.promises.mkdir(extractDir, { recursive: true })
    await extractTemplateArchive(normalizedArchivePath, extractDir)

    const sourceTemplateDir = await findPreferredExtractedTemplateRoot(extractDir)
    await fs.promises.mkdir(targetDir, { recursive: true })

    const sourceEntries = await fs.promises.readdir(sourceTemplateDir, { withFileTypes: true })
    for (const entry of sourceEntries) {
      await fs.promises.cp(path.join(sourceTemplateDir, entry.name), path.join(targetDir, entry.name), {
        recursive: true,
        force: true
      })
    }

    const entryTexPath = await findTemplateEntryTexPath(targetDir)
    const clsFile = await findTemplateClsFile(targetDir)
    await writeImportedTemplateManifest(targetDir, {
      archiveFileName: path.basename(normalizedArchivePath),
      clsFile: clsFile ? path.relative(targetDir, clsFile).replace(/\\/g, '/') : null,
      entryTexPath: entryTexPath ? path.relative(targetDir, entryTexPath).replace(/\\/g, '/') : null,
      id: `custom:${templateDirName}`,
      importedAt: new Date().toISOString(),
      name: prettifyTemplateName(path.basename(sourceTemplateDir) || templateBaseName)
    })

    return buildCustomTemplateRecord(targetDir)
  } catch (error) {
    await fs.promises.rm(targetDir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  } finally {
    await fs.promises.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function scanTemplates(_: IpcMainInvokeEvent, projectDataPath?: string): Promise<TexTemplate[]> {
  const templates: TexTemplate[] = []
  const texRoots = getTexLatexRoots()

  for (const root of texRoots) {
    try {
      if (!fs.existsSync(root)) continue
      const dirs = fs.readdirSync(root, { withFileTypes: true })
      for (const dir of dirs) {
        if (!dir.isDirectory()) continue
        const dirPath = path.join(root, dir.name)
        try {
          const files = fs.readdirSync(dirPath)
          for (const file of files) {
            if (!file.endsWith('.cls')) continue
            const clsName = file.replace('.cls', '')
            templates.push({
              id: `texdist:${clsName}`,
              name: clsName,
              clsFile: path.join(dirPath, file),
              category: dir.name,
              source: 'texdist'
            })
          }
        } catch {
          // skip unreadable directories
        }
      }
    } catch {
      // skip unreadable roots
    }
  }

  // Deduplicate by name (keep first found)
  const seen = new Set<string>()
  const texDistTemplates = templates.filter((t) => {
    if (seen.has(t.name)) return false
    seen.add(t.name)
    return true
  })

  const customTemplates = await scanProjectCustomTemplates(projectDataPath).catch((error) => {
    logger.warn('Failed to scan project custom LaTeX templates', {
      projectDataPath,
      error: error instanceof Error ? error.message : String(error)
    })
    return [] as TexTemplate[]
  })

  return [...customTemplates, ...texDistTemplates]
}

function getTexLatexRoots(): string[] {
  const roots: string[] = []
  const isWin = process.platform === 'win32'
  const currentYear = new Date().getFullYear()
  const years = Array.from({ length: 7 }, (_, i) => currentYear - i).filter((y) => y >= 2018)

  // Check configured pdflatex path to infer TeX root
  const configuredPath = getConfiguredPdfLaTeX()
  if (configuredPath) {
    // e.g. F:\MiKTex\miktex\bin\x64\pdflatex.exe -> F:\MiKTex
    // or C:\texlive\2024\bin\windows\pdflatex.exe -> C:\texlive\2024
    const binDir = path.dirname(configuredPath)
    // Walk up to find tex/latex/
    let dir = binDir
    for (let i = 0; i < 5; i++) {
      const texLatex = path.join(dir, 'tex', 'latex')
      if (fs.existsSync(texLatex)) {
        roots.push(texLatex)
        break
      }
      // Also check texmfs/install/tex/latex for MiKTeX
      const miktexTexmfs = path.join(dir, 'texmfs', 'install', 'tex', 'latex')
      if (fs.existsSync(miktexTexmfs)) {
        roots.push(miktexTexmfs)
        break
      }
      dir = path.dirname(dir)
    }
  }

  if (isWin) {
    // Common MiKTeX locations
    const programFiles = process.env.ProgramFiles
    const localAppData = process.env.LOCALAPPDATA
    const appData = process.env.APPDATA
    const miktexBases = [
      programFiles ? path.join(programFiles, 'MiKTeX') : null,
      localAppData ? path.join(localAppData, 'Programs', 'MiKTeX') : null
    ].filter(Boolean) as string[]

    for (const base of miktexBases) {
      roots.push(path.join(base, 'tex', 'latex'))
      roots.push(path.join(base, 'texmfs', 'install', 'tex', 'latex'))
    }

    // MiKTeX user-installed packages (Roaming AppData)
    if (appData) {
      roots.push(path.join(appData, 'MiKTeX', 'tex', 'latex'))
    }

    // TeX Live
    for (const year of years) {
      roots.push(path.join('C:\\', 'texlive', String(year), 'texmf-dist', 'tex', 'latex'))
    }
  } else if (process.platform === 'darwin') {
    for (const year of years) {
      roots.push(`/usr/local/texlive/${year}/texmf-dist/tex/latex`)
    }
    roots.push('/usr/share/texmf-dist/tex/latex')
  } else {
    // Linux
    roots.push('/usr/share/texmf-dist/tex/latex')
    roots.push('/usr/share/texlive/texmf-dist/tex/latex')
    for (const year of years) {
      roots.push(`/usr/local/texlive/${year}/texmf-dist/tex/latex`)
    }
  }

  // Deduplicate
  return [...new Set(roots)]
}

async function detect(_: IpcMainInvokeEvent): Promise<TeXDistribution | null> {
  try {
    const installerStatus = await latexInstallerService.getStatus().catch(() => null)
    if (installerStatus?.distribution) {
      return {
        name: installerStatus.distribution.name,
        version: installerStatus.distribution.version,
        path: installerStatus.distribution.path
      }
    }

    const configuredPath = getConfiguredPdfLaTeX()
    let result: string | null = null
    let texPath = configuredPath || ''

    if (configuredPath) {
      try {
        result = await runCommand(configuredPath, ['--version'])
      } catch {
        texPath = ''
      }
    }

    if (!result) {
      try {
        result = await runCommand('pdflatex', ['--version'])
      } catch {
        const discovered = autoDiscoverPdfLaTeX()
        if (discovered) {
          texPath = discovered
          result = await runCommand(discovered, ['--version'])
        }
      }
    }

    if (!result) {
      return null
    }
    const lines = result.split('\n')
    const firstLine = lines[0] || ''
    const isMiKTeX = firstLine.includes('MiKTeX')
    const name = isMiKTeX ? 'MiKTeX' : 'TeX Live'

    // Extract version
    const versionMatch = firstLine.match(/(\d{4}[\w./-]*)/)
    const version = versionMatch ? versionMatch[1] : 'unknown'

    // Get path
    const whichCmd = process.platform === 'win32' ? 'where' : 'which'
    if (!texPath) {
      try {
        texPath = (await runCommand(whichCmd, ['pdflatex'])).trim().split('\n')[0]
      } catch {
        texPath = 'pdflatex'
      }
    }

    return { name, version, path: texPath }
  } catch {
    return null
  }
}

async function compile(
  event: IpcMainInvokeEvent,
  filePath: string,
  recipe: Recipe = 'pdflatex'
): Promise<CompileResult> {
  const dir = path.dirname(filePath)
  const baseName = path.basename(filePath, path.extname(filePath))
  const source = readTextFileSafely(filePath)
  let fullLog = ''
  const runBibtex = shouldRunBibtex(dir, baseName)
  const isMiKTeX = await isMiKTeXDistribution()
  const effectiveRecipe = recipe === 'latexmk' && isMiKTeX ? inferRecipeFromDocument(filePath) : recipe
  const steps = RECIPES[effectiveRecipe] || RECIPES.pdflatex
  let fallbackLogged = false

  // Helper to send streaming log to renderer
  const sendLog = (chunk: string) => {
    fullLog += chunk
    try {
      const win = BrowserWindow.fromWebContents(event.sender)
      win?.webContents?.send(IpcChannel.LaTeX_OnLog, chunk)
    } catch {
      // window may be destroyed
    }
  }

  const runCompileAttempt = async (): Promise<CompileAttemptResult> => {
    const errors: string[] = []
    const warnings: string[] = []
    let timeoutError: LaTeXCommandTimeoutError | null = null
    let attemptLog = ''

    const sendAttemptLog = (chunk: string) => {
      attemptLog += chunk
      sendLog(chunk)
    }

    if (!fallbackLogged && recipe !== effectiveRecipe) {
      fallbackLogged = true
      sendAttemptLog(
        `\n--- ${recipe} FALLBACK TO ${effectiveRecipe} ---\nMiKTeX on Windows is more reliable with direct engine execution, which also avoids latexmk Perl/runtime issues.`
      )
    }

    if (!runBibtex) {
      for (const ext of ['.bbl', '.blg']) {
        const auxFile = path.join(dir, `${baseName}${ext}`)
        try {
          if (fs.existsSync(auxFile)) {
            fs.unlinkSync(auxFile)
          }
        } catch {
          // ignore
        }
      }
    }

    for (const step of steps) {
      const [cmd, ...rawArgs] = step
      const stepArgs = rawArgs.map((arg) => arg.replace('%DOC%', baseName))
      const args =
        isMiKTeX && MIKTEX_INSTALLER_CAPABLE_COMMANDS.has(cmd) ? ['--enable-installer', ...stepArgs] : stepArgs

      try {
        if (cmd === 'bibtex' && !runBibtex) {
          const skipMsg = `\n--- ${cmd} SKIPPED ---\nNo citations or bibliography directives found in ${baseName}.aux`
          sendAttemptLog(skipMsg)
          continue
        }
        const header = `\n--- ${cmd} ${args.join(' ')} ---\n`
        sendAttemptLog(header)
        const output = await runCommandStreaming(cmd, args, dir, sendAttemptLog, LATEX_COMMAND_TIMEOUT_MS)
        void output
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err)
        sendAttemptLog(`\n--- ${cmd} FAILED ---\n${errMsg}`)
        if (err instanceof LaTeXCommandTimeoutError) {
          timeoutError = err
          errors.push(`${cmd} timed out after ${Math.round(err.timeoutMs / 1000)}s`)
          break
        }
        if (cmd !== 'bibtex') {
          errors.push(`${cmd} failed: ${errMsg.split('\n')[0]}`)
        }
      }
    }

    parseLog(attemptLog, errors, warnings)
    const diagnostics = buildCompileDiagnostics({
      log: attemptLog,
      isMiKTeX,
      timeoutError,
      recipe,
      effectiveRecipe,
      source
    })

    if (diagnostics.length > 0) {
      sendAttemptLog(`\n--- DIAGNOSTICS ---\n${formatCompileDiagnostics(diagnostics)}\n`)
    }

    const pdfOutcome = evaluateCompileArtifacts(dir, baseName, errors, warnings, timeoutError, diagnostics, attemptLog)
    return {
      ...pdfOutcome,
      log: attemptLog,
      timeoutError,
      diagnostics
    }
  }

  let result = await runCompileAttempt()

  const missingFile = extractMissingLatexFile(result.log)
  if (!result.success && !result.timeoutError && shouldAutoInstallMissingTeXFile(missingFile, isMiKTeX)) {
    const installResult = await autoInstallMissingTeXPackageOnMac(missingFile, sendLog)
    if (installResult.success) {
      sendLog(
        `\n--- MACOS PACKAGE AUTO-INSTALL RETRY ---\nRetrying ${baseName}.tex after installing ${installResult.installedPackage || missingFile}.\n`
      )
      result = await runCompileAttempt()
    } else if (installResult.diagnostics.length > 0) {
      result = {
        ...result,
        diagnostics: dedupeDiagnostics([...installResult.diagnostics, ...result.diagnostics])
      }
      sendLog(`\n--- DIAGNOSTICS UPDATE ---\n${formatCompileDiagnostics(result.diagnostics)}\n`)
    }
  }

  const structuralWarnings = [
    ...detectContentAfterEndDocumentWarnings(source || ''),
    ...detectBibliographyWiringWarnings(dir, source || '')
  ]
  const mergedWarnings = structuralWarnings.length > 0 ? [...structuralWarnings, ...result.warnings] : result.warnings

  return {
    success: result.success,
    pdfPath: result.success ? result.pdfPath : undefined,
    log: fullLog,
    errors: result.errors,
    warnings: mergedWarnings,
    timedOut: Boolean(result.timeoutError),
    timeoutMs: result.timeoutError?.timeoutMs,
    diagnosisCode: getPrimaryFailureDiagnostic(result.diagnostics)?.code,
    diagnosisMessage: getPrimaryFailureDiagnostic(result.diagnostics)?.message,
    diagnostics: result.diagnostics
  }
}

// 引擎/驱动级别的致命失败标记：这些行不以 "!" 开头，parseLog 不会当成 error，
// 但它们意味着没有产出有效 PDF（例如 MiKTeX 字体生成失败导致 dvipdfmx 中止）。
function detectFatalCompileFailure(log: string): string | null {
  const markers: Array<[RegExp, string | null]> = [
    [/No output PDF file written/i, 'fatal.noPdf'],
    [/dvipdfmx:\s*fatal/i, 'fatal.dvipdfmx'],
    [/miktex-makepk\b.*did not succeed/i, 'fatal.makepk'],
    [/Cannot proceed without \.vf or .*font for PDF output/i, 'fatal.missingFont'],
    [/(xe|pdf|lua)latex\b.*did not succeed/i, 'fatal.engineFailed'],
    [/Fatal error occurred, no output PDF file produced/i, 'fatal.fatalError'],
    [/!\s*Emergency stop/i, null]
  ]
  for (const [re, key] of markers) {
    if (re.test(log)) return key ? diagnosticText(key) : 'LaTeX Emergency stop'
  }
  return null
}

function evaluateCompileArtifacts(
  dir: string,
  baseName: string,
  errors: string[],
  warnings: string[],
  timeoutError: LaTeXCommandTimeoutError | null,
  diagnostics: CompileDiagnostic[],
  log: string
): Pick<CompileAttemptResult, 'success' | 'pdfPath' | 'errors' | 'warnings'> {
  const pdfPath = path.join(dir, `${baseName}.pdf`)
  let success = false
  // 即使磁盘上有"刚被改动过"的 main.pdf，只要日志里有致命失败标记就不能算成功——
  // dvipdfmx 失败时会把旧 PDF 截断成空文件并更新 mtime，光看时间戳会误判成功。
  const fatalFailure = detectFatalCompileFailure(log)

  try {
    const stats = fs.statSync(pdfPath)
    const now = Date.now()
    const pdfModTime = stats.mtimeMs
    const isRecentlyModified = now - pdfModTime < 5000
    const pdfNonEmpty = stats.size > 0

    if (isRecentlyModified && pdfNonEmpty && !fatalFailure) {
      success = true
      if (errors.length > 0) {
        warnings.push(...errors)
        errors.length = 0
      }
    } else {
      success = false
      if (errors.length === 0) {
        if (fatalFailure) {
          errors.push(`Compilation failed: ${fatalFailure}`)
        } else if (!pdfNonEmpty) {
          errors.push('Compilation failed: PDF is empty (0 bytes)')
        } else {
          errors.push('Compilation failed: PDF was not updated (old file exists)')
        }
      }
    }
  } catch {
    success = false
    if (errors.length === 0) {
      errors.push(
        fatalFailure ? `Compilation failed: ${fatalFailure}` : 'Compilation failed: PDF file was not generated'
      )
    }
  }

  if (timeoutError) {
    success = false
  }

  const fatalDiagnostic = diagnostics.find(
    (diagnostic) => diagnostic.severity === 'error' && diagnostic.code === 'latex_cjk_support_missing'
  )
  if (success && fatalDiagnostic) {
    success = false
    errors.push(fatalDiagnostic.message)
  }

  return {
    success,
    pdfPath,
    errors,
    warnings
  }
}

function shouldAutoInstallMissingTeXFile(missingFile: string | null, isMiKTeX: boolean): missingFile is string {
  if (!missingFile || isMiKTeX || process.platform !== 'darwin') {
    return false
  }

  return TEXLIVE_AUTO_INSTALLABLE_EXTENSIONS.has(path.extname(missingFile).toLowerCase())
}

async function autoInstallMissingTeXPackageOnMac(
  missingFile: string,
  sendLog: (chunk: string) => void
): Promise<MissingPackageInstallResult> {
  const normalizedMissingFile = path.basename(missingFile.trim())
  const diagnostics: CompileDiagnostic[] = []
  let updateSelfDiagnostic: CompileDiagnostic | null = null
  let updaterRecoverySucceeded = false
  const texLiveInfo = await getTeXLiveInfo()
  const historicRepository = getHistoricTexLiveRepository(texLiveInfo.year)
  const repositoryArgs = historicRepository ? ['--repository', historicRepository] : []
  const needsAdmin = requiresAdministratorPrivileges(texLiveInfo.installationPath)
  const needsCrossReleaseRecovery =
    Boolean(texLiveInfo.tlmgrVersionYear) &&
    Boolean(texLiveInfo.year) &&
    texLiveInfo.tlmgrVersionYear !== texLiveInfo.year

  sendLog(
    `\n--- MACOS PACKAGE AUTO-INSTALL ---\nDetected missing file ${normalizedMissingFile}. EasyIdea will try to resolve and install the corresponding TeX Live package automatically on macOS.\n`
  )

  if (historicRepository) {
    sendLog(
      `TeX Live ${texLiveInfo.year} is older than the current calendar year, so EasyIdea is switching tlmgr to the matching historical repository:\n${historicRepository}\n`
    )
  }

  if (texLiveInfo.tlmgrVersionYear && texLiveInfo.year && texLiveInfo.tlmgrVersionYear !== texLiveInfo.year) {
    sendLog(
      `Detected a tlmgr release mismatch: tlmgr reports ${texLiveInfo.tlmgrVersionYear}, but the local TeX Live installation path indicates ${texLiveInfo.year}. EasyIdea will trust the installation year when choosing the repository and updater.\n`
    )
  }

  if (needsAdmin) {
    sendLog(
      'The detected TeX Live installation is system-wide. EasyIdea may ask for administrator permission to install missing packages.\n'
    )
  }

  const searchArgs = [...repositoryArgs, 'search', '--global', '--file', `/${normalizedMissingFile}`]
  let searchOutput = ''

  try {
    searchOutput = await runTeXLiveManagerCommand(searchArgs, sendLog, { preferSudo: false })
  } catch (error) {
    const diagnostic = buildTeXLiveCommandDiagnostic({
      phase: 'search',
      error,
      missingFile: normalizedMissingFile,
      texLiveYear: texLiveInfo.year
    })
    diagnostics.push(diagnostic)
    return { success: false, diagnostics }
  }

  const packageName = resolveTlmgrPackageName(searchOutput, normalizedMissingFile)
  if (!packageName) {
    diagnostics.push({
      code: 'texlive_package_lookup_failed',
      severity: 'error',
      title: diagnosticText('packageLookupFailed.title'),
      message: diagnosticText('packageLookupFailed.message', { file: normalizedMissingFile }),
      suggestions: [diagnosticText('packageLookupFailed.suggestion')]
    })
    return { success: false, diagnostics }
  }

  sendLog(`Resolved missing file ${normalizedMissingFile} to TeX Live package ${packageName}.\n`)

  try {
    await runTeXLiveManagerCommand([...repositoryArgs, 'update', '--self'], sendLog, { preferSudo: needsAdmin })
  } catch (error) {
    updateSelfDiagnostic = buildTeXLiveCommandDiagnostic({
      phase: 'update-self',
      error,
      missingFile: normalizedMissingFile,
      texLiveYear: texLiveInfo.year,
      packageName
    })
    sendLog(
      'tlmgr update --self did not complete successfully. EasyIdea will try the official TeX Live updater as a fallback before continuing.\n'
    )
    updaterRecoverySucceeded = await tryRunOfficialTeXLiveUpdater(sendLog, needsAdmin, texLiveInfo.year, {
      forceUpgrade: needsCrossReleaseRecovery
    })
    if (!updaterRecoverySucceeded) {
      diagnostics.push(updateSelfDiagnostic)
      sendLog(
        'The official TeX Live updater did not complete successfully. EasyIdea will still try installing the package once in case the self-update failure was non-fatal.\n'
      )
    }
  }

  try {
    await runTeXLiveManagerCommand([...repositoryArgs, 'install', packageName], sendLog, { preferSudo: needsAdmin })
  } catch (error) {
    const errorText = error instanceof Error ? error.message : String(error)
    if (!updaterRecoverySucceeded && TEXLIVE_TLMGR_SELF_UPDATE_PATTERN.test(errorText)) {
      sendLog(
        'tlmgr install still reports that tlmgr itself must be updated. EasyIdea will retry once via the official updater and then re-run installation.\n'
      )
      updaterRecoverySucceeded = await tryRunOfficialTeXLiveUpdater(sendLog, needsAdmin, texLiveInfo.year, {
        forceUpgrade: needsCrossReleaseRecovery
      })
      if (updaterRecoverySucceeded) {
        try {
          await runTeXLiveManagerCommand([...repositoryArgs, 'install', packageName], sendLog, {
            preferSudo: needsAdmin
          })
        } catch (retryError) {
          const retryDiagnostic = buildTeXLiveCommandDiagnostic({
            phase: 'install',
            error: retryError,
            missingFile: normalizedMissingFile,
            texLiveYear: texLiveInfo.year,
            packageName
          })
          diagnostics.push(retryDiagnostic)
          return { success: false, diagnostics }
        }
      } else {
        const retryDiagnostic = buildTeXLiveCommandDiagnostic({
          phase: 'install',
          error,
          missingFile: normalizedMissingFile,
          texLiveYear: texLiveInfo.year,
          packageName
        })
        diagnostics.push(retryDiagnostic)
        return { success: false, diagnostics }
      }
    } else {
      const manualInstallResult = await tryInstallTeXLivePackageToUserTree({
        packageName,
        missingFile: normalizedMissingFile,
        repositoryUrl: historicRepository,
        sendLog
      })
      if (manualInstallResult.success) {
        return {
          success: true,
          installedPackage: packageName,
          diagnostics:
            updateSelfDiagnostic && !updaterRecoverySucceeded
              ? dedupeDiagnostics([...manualInstallResult.diagnostics, updateSelfDiagnostic])
              : manualInstallResult.diagnostics
        }
      }

      const diagnostic = buildTeXLiveCommandDiagnostic({
        phase: 'install',
        error,
        missingFile: normalizedMissingFile,
        texLiveYear: texLiveInfo.year,
        packageName
      })
      diagnostics.push(...manualInstallResult.diagnostics, diagnostic)
      return { success: false, diagnostics }
    }
  }

  try {
    const locatedPath = (await runCommand('kpsewhich', [normalizedMissingFile])).trim()
    if (locatedPath) {
      sendLog(
        `Installed TeX Live package ${packageName}. kpsewhich now resolves ${normalizedMissingFile} to:\n${locatedPath}\n`
      )
    } else {
      sendLog(`Installed TeX Live package ${packageName}.\n`)
    }
  } catch {
    sendLog(`Installed TeX Live package ${packageName}.\n`)
  }

  return {
    success: true,
    installedPackage: packageName,
    diagnostics: updateSelfDiagnostic && !updaterRecoverySucceeded ? [updateSelfDiagnostic] : []
  }
}

async function tryRunOfficialTeXLiveUpdater(
  sendLog: (chunk: string) => void,
  preferSudo: boolean,
  texLiveYear: string | null,
  options: { forceUpgrade?: boolean } = {}
): Promise<boolean> {
  let tempDir: string | null = null
  try {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyidea-tlmgr-updater-'))
    const scriptPath = path.join(tempDir, 'update-tlmgr-latest.sh')
    const updaterUrl = getTeXLiveUpdaterUrl(texLiveYear)
    const updaterArgs = getTeXLiveUpdaterArgs(Boolean(options.forceUpgrade))

    sendLog(
      `\n--- TEXLIVE OFFICIAL UPDATER DOWNLOAD ---\nDownloading the official TeX Live tlmgr updater from:\n${updaterUrl}\n`
    )
    await runCommand('curl', ['-L', '--fail', '-o', scriptPath, updaterUrl], tempDir)
    fs.chmodSync(scriptPath, 0o755)

    sendLog(
      `\n--- TEXLIVE OFFICIAL UPDATER RUN ---\nRunning ${scriptPath}${updaterArgs.length > 0 ? ` ${updaterArgs.join(' ')}` : ''}\n`
    )
    if (preferSudo) {
      try {
        const output = await runCommandViaSudo(scriptPath, updaterArgs)
        if (output) {
          sendLog(output.endsWith('\n') ? output : `${output}\n`)
        }
      } catch (error) {
        const sudoError = error as SudoCommandError
        if (sudoError.message) {
          sendLog(sudoError.message.endsWith('\n') ? sudoError.message : `${sudoError.message}\n`)
        }
        if (sudoError.stdout) {
          sendLog(sudoError.stdout.endsWith('\n') ? sudoError.stdout : `${sudoError.stdout}\n`)
        }
        if (sudoError.stderr) {
          sendLog(sudoError.stderr.endsWith('\n') ? sudoError.stderr : `${sudoError.stderr}\n`)
        }
        return false
      }
    } else {
      await runCommandStreaming(scriptPath, updaterArgs, tempDir, sendLog, TLMGR_COMMAND_TIMEOUT_MS)
    }

    sendLog('The official TeX Live updater completed successfully.\n')
    return true
  } catch (error) {
    const diagnostic = buildTeXLiveCommandDiagnostic({
      phase: 'update-self',
      error,
      missingFile: 'texlive.infra',
      texLiveYear
    })
    sendLog(`Official tlmgr updater fallback failed: ${diagnostic.message}\n`)
    return false
  } finally {
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true })
      } catch {
        // ignore cleanup issues
      }
    }
  }
}

async function getTeXLiveInfo(): Promise<TeXLiveInfo> {
  const pdflatexPath = resolveCommand('pdflatex')
  const pdflatexInstallationPath = extractTexLiveInstallationPath(pdflatexPath)
  const pdflatexYear = extractTexLiveYearFromPath(pdflatexPath)

  try {
    const versionOutput = await runCommand('tlmgr', ['--version'])
    const installationPath = versionOutput.match(/using installation:\s*(.+)/i)?.[1]?.trim() || null
    const tlmgrVersionYear = versionOutput.match(/TeX Live .*version\s+(\d{4})/i)?.[1] || null
    const normalizedInstallationPath = installationPath || pdflatexInstallationPath
    const year = extractTexLiveYearFromPath(normalizedInstallationPath) || pdflatexYear || tlmgrVersionYear

    return { year, installationPath: normalizedInstallationPath, tlmgrVersionYear }
  } catch (error) {
    logger.warn('Failed to query tlmgr --version while preparing macOS package auto-install', error as Error)
    return {
      year: pdflatexYear,
      installationPath: pdflatexInstallationPath,
      tlmgrVersionYear: null
    }
  }
}

function getTeXLiveUpdaterUrl(year: string | null): string {
  const historicRepository = getHistoricTexLiveRepository(year)
  if (historicRepository) {
    return `${historicRepository}/update-tlmgr-latest.sh`
  }

  return TEXLIVE_TLMGR_UPDATER_URL
}

function getTeXLiveUpdaterArgs(forceUpgrade: boolean): string[] {
  return forceUpgrade ? ['--upgrade'] : []
}

function getTeXLivePackageArchiveUrl(repositoryUrl: string | null, packageName: string): string {
  const archiveBase = repositoryUrl ? `${repositoryUrl}/archive` : `${TEXLIVE_TLNET_ARCHIVE_BASE}/archive`
  return `${archiveBase}/${packageName}.tar.xz`
}

function getHistoricTexLiveRepository(year: string | null): string | null {
  if (!year) {
    return null
  }

  const numericYear = Number.parseInt(year, 10)
  if (!Number.isFinite(numericYear) || numericYear >= new Date().getFullYear()) {
    return null
  }

  return `${TEXLIVE_HISTORIC_REPOSITORY_BASE}/${numericYear}/tlnet-final`
}

function extractTexLiveYearFromPath(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }

  return value.match(/texlive\/(\d{4})(?:[^/]*)/i)?.[1] || null
}

function extractTexLiveInstallationPath(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }

  return value.match(/(\/(?:usr\/local|opt)\/texlive\/[^/]+)/i)?.[1] || null
}

function requiresAdministratorPrivileges(installationPath: string | null): boolean {
  if (!installationPath) {
    return false
  }

  const tlpkgDir = path.join(installationPath, 'tlpkg')
  try {
    fs.accessSync(tlpkgDir, fs.constants.W_OK)
    return false
  } catch {
    return true
  }
}

async function getTeXMFHome(): Promise<string | null> {
  try {
    const texmfHome = (await runCommand('kpsewhich', ['-var-value=TEXMFHOME'])).trim()
    if (texmfHome) {
      return texmfHome
    }
  } catch (error) {
    logger.warn('Failed to resolve TEXMFHOME via kpsewhich while preparing user tree fallback', error as Error)
  }

  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'texmf')
  }

  return path.join(os.homedir(), 'texmf')
}

async function tryInstallTeXLivePackageToUserTree(options: {
  packageName: string
  missingFile: string
  repositoryUrl: string | null
  sendLog: (chunk: string) => void
}): Promise<MissingPackageInstallResult> {
  const diagnostics: CompileDiagnostic[] = []
  const texmfHome = await getTeXMFHome()

  if (!texmfHome) {
    diagnostics.push({
      code: 'texlive_user_tree_unavailable',
      severity: 'error',
      title: diagnosticText('userTreeUnavailable.title'),
      message: diagnosticText('userTreeUnavailable.message'),
      suggestions: [diagnosticText('userTreeUnavailable.suggestion')]
    })
    return { success: false, diagnostics }
  }

  let tempDir: string | null = null
  const archiveUrl = getTeXLivePackageArchiveUrl(options.repositoryUrl, options.packageName)

  try {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyidea-texlive-userpkg-'))
    const archivePath = path.join(tempDir, `${options.packageName}.tar.xz`)
    const extractDir = path.join(tempDir, 'extract')

    fs.mkdirSync(extractDir, { recursive: true })
    options.sendLog(
      `\n--- MACOS USER TEXMF FALLBACK ---\nSystem tlmgr installation did not complete successfully. EasyIdea will try to install ${options.packageName} into the user TEXMF tree instead:\n${texmfHome}\nDownloading archive from:\n${archiveUrl}\n`
    )

    await runCommand('curl', ['-L', '--fail', '-o', archivePath, archiveUrl], tempDir)
    await runCommand('tar', ['-xJf', archivePath, '-C', extractDir], tempDir)
    fs.mkdirSync(texmfHome, { recursive: true })

    for (const entry of fs.readdirSync(extractDir)) {
      if (entry === 'tlpkg') {
        continue
      }
      fs.cpSync(path.join(extractDir, entry), path.join(texmfHome, entry), {
        force: true,
        recursive: true
      })
    }

    try {
      await runCommand('mktexlsr', [texmfHome])
    } catch (error) {
      logger.warn(`mktexlsr failed after installing ${options.packageName} into ${texmfHome}`, error as Error)
      options.sendLog(
        'mktexlsr did not complete successfully after the user-tree install, but EasyIdea will still verify the missing file via kpsewhich.\n'
      )
    }

    const locatedPath = (await runCommand('kpsewhich', [options.missingFile])).trim()
    if (!locatedPath) {
      diagnostics.push({
        code: 'texlive_user_tree_install_failed',
        severity: 'error',
        title: diagnosticText('userTreeNotResolved.title'),
        message: diagnosticText('userTreeNotResolved.message', {
          package: options.packageName,
          file: options.missingFile
        }),
        suggestions: [diagnosticText('userTreeNotResolved.suggestion')]
      })
      return { success: false, diagnostics }
    }

    options.sendLog(
      `Installed TeX Live package ${options.packageName} into the user TEXMF tree. kpsewhich now resolves ${options.missingFile} to:\n${locatedPath}\n`
    )
    return { success: true, installedPackage: options.packageName, diagnostics }
  } catch (error) {
    logger.warn(`Failed to install ${options.packageName} into the user TEXMF tree`, error as Error)
    diagnostics.push({
      code: 'texlive_user_tree_install_failed',
      severity: 'error',
      title: diagnosticText('userTreeInstallFailed.title'),
      message: diagnosticText('userTreeInstallFailed.message', { package: options.packageName }),
      suggestions: [diagnosticText('userTreeInstallFailed.suggestion')]
    })
    return { success: false, diagnostics }
  } finally {
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { force: true, recursive: true })
      } catch {
        // ignore cleanup issues
      }
    }
  }
}

function resolveTlmgrPackageName(searchOutput: string, missingFile: string): string | null {
  const targetName = path.basename(missingFile).toLowerCase()
  const targetStem = path.basename(missingFile, path.extname(missingFile)).toLowerCase()
  const candidates: Array<{ packageName: string; filePath: string; score: number }> = []
  let currentPackageName: string | null = null

  for (const line of searchOutput.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    const isIndentedLine = /^\s/.test(line)

    if (!isIndentedLine && trimmed.endsWith(':') && !trimmed.startsWith('tlmgr:') && !trimmed.startsWith('https://')) {
      currentPackageName = trimmed.slice(0, -1)
      continue
    }

    if (!currentPackageName || !isIndentedLine) {
      continue
    }

    const filePath = trimmed
    if (path.basename(filePath).toLowerCase() !== targetName) {
      continue
    }

    let score = 100
    const normalizedPath = filePath.toLowerCase()
    if (normalizedPath.includes('/tex/')) score += 40
    if (normalizedPath.includes('/bibtex/')) score += 20
    if (normalizedPath.includes('/doc/')) score -= 60
    if (/reference|example/.test(normalizedPath)) score -= 25
    if (currentPackageName.toLowerCase() === targetStem) score += 20
    if (normalizedPath.includes(`/${targetStem}/`)) score += 10

    candidates.push({ packageName: currentPackageName, filePath, score })
  }

  candidates.sort((left, right) => right.score - left.score)
  return candidates[0]?.packageName || null
}

async function runTeXLiveManagerCommand(
  args: string[],
  sendLog: (chunk: string) => void,
  options: { preferSudo: boolean }
): Promise<string> {
  sendLog(`\n--- tlmgr ${args.join(' ')} ---\n`)

  if (options.preferSudo) {
    try {
      const output = await runCommandViaSudo('tlmgr', args)
      if (output) {
        sendLog(output.endsWith('\n') ? output : `${output}\n`)
      }
      return output
    } catch (error) {
      const sudoError = error as SudoCommandError
      if (sudoError.message) {
        sendLog(sudoError.message.endsWith('\n') ? sudoError.message : `${sudoError.message}\n`)
      }
      if (sudoError.stdout) {
        sendLog(sudoError.stdout.endsWith('\n') ? sudoError.stdout : `${sudoError.stdout}\n`)
      }
      if (sudoError.stderr) {
        sendLog(sudoError.stderr.endsWith('\n') ? sudoError.stderr : `${sudoError.stderr}\n`)
      }
      throw error
    }
  }

  return runCommandStreaming('tlmgr', args, undefined, sendLog, TLMGR_COMMAND_TIMEOUT_MS)
}

function runCommandViaSudo(cmd: string, args: string[]): Promise<string> {
  const resolvedCmd = resolveCommand(cmd)
  const shellCommand = [quoteShellArg(resolvedCmd), ...args.map((arg) => quoteShellArg(arg))].join(' ')
  const originalCwd = getCurrentWorkingDirectory()
  const safeWorkingDirectory = getSafeSudoWorkingDirectory()
  const originalProcessCwd = process.cwd
  let didPatchProcessCwd = false

  return new Promise((resolve, reject) => {
    if (process.platform === 'darwin' && originalCwd && safeWorkingDirectory && originalCwd !== safeWorkingDirectory) {
      try {
        process.cwd = () => safeWorkingDirectory
        didPatchProcessCwd = true
      } catch (error) {
        logger.warn(
          `Failed to patch process.cwd() to ${safeWorkingDirectory} before sudo prompt execution`,
          error as Error
        )
      }
    }

    const restoreProcessCwd = () => {
      if (!didPatchProcessCwd) {
        return
      }
      try {
        process.cwd = originalProcessCwd
      } catch (error) {
        logger.warn(
          `Failed to restore process.cwd() back to ${originalCwd} after sudo prompt execution`,
          error as Error
        )
      }
    }

    try {
      sudoExec(shellCommand, { name: 'EasyIdea', env: buildSudoProcessEnv() }, (error, stdout, stderr) => {
        restoreProcessCwd()
        if (error) {
          const normalizedError = error as SudoCommandError
          normalizedError.stdout = String(stdout || '')
          normalizedError.stderr = String(stderr || '')
          reject(normalizedError)
          return
        }
        resolve(String(stdout || ''))
      })
    } catch (error) {
      restoreProcessCwd()
      reject(error)
    }
  })
}

function getCurrentWorkingDirectory(): string | null {
  try {
    return process.cwd()
  } catch (error) {
    logger.warn('Failed to read the current working directory before sudo prompt execution', error as Error)
    return null
  }
}

function getSafeSudoWorkingDirectory(): string | null {
  const candidates = ['/var/tmp', os.tmpdir(), '/tmp', os.homedir(), path.parse(process.execPath).root]

  for (const candidate of candidates) {
    if (!candidate) {
      continue
    }
    try {
      fs.accessSync(candidate, fs.constants.R_OK | fs.constants.X_OK)
      return candidate
    } catch {
      // Try the next fallback directory.
    }
  }

  return null
}

function buildSudoProcessEnv(): Record<string, string> {
  const env = buildProcessEnv()
  const envKeys = [
    'PATH',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'max_print_line',
    'HOME',
    'USER',
    'LOGNAME',
    'SHELL',
    'TMPDIR',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
    'no_proxy',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'CURL_CA_BUNDLE',
    'REQUESTS_CA_BUNDLE',
    'TEXMFHOME',
    'TEXMFCONFIG',
    'TEXMFVAR',
    'TEXMFSYSCONFIG',
    'TEXMFSYSVAR'
  ] as const

  const sudoEnv: Record<string, string> = {}
  for (const key of envKeys) {
    const value = env[key]
    if (typeof value === 'string' && value.length > 0) {
      sudoEnv[key] = value
    }
  }

  return sudoEnv
}

function quoteShellArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function buildTeXLiveCommandDiagnostic(options: {
  phase: 'search' | 'update-self' | 'install'
  error: unknown
  missingFile: string
  texLiveYear: string | null
  packageName?: string
}): CompileDiagnostic {
  const errorText = options.error instanceof Error ? options.error.message : String(options.error)
  const phaseKeys = {
    search: 'phase.search',
    'update-self': 'phase.updateSelf',
    install: 'phase.install'
  } as const
  const phase = diagnosticText(phaseKeys[options.phase])
  const packageName = options.packageName || 'unknown'
  const repositoryMismatch = errorText.match(TEXLIVE_REPOSITORY_MISMATCH_PATTERN)

  if (repositoryMismatch) {
    const [, localYear, remoteYear] = repositoryMismatch
    return {
      code: 'texlive_repository_cross_release_mismatch',
      severity: 'error',
      title: diagnosticText('repositoryMismatch.title'),
      message: diagnosticText('repositoryMismatch.message', { local: localYear, remote: remoteYear }),
      suggestions: [diagnosticText('repositoryMismatch.suggestion', { local: localYear, remote: remoteYear })]
    }
  }

  const unsupportedLocalVersion = errorText.match(TEXLIVE_UNSUPPORTED_LOCAL_VERSION_PATTERN)
  if (unsupportedLocalVersion) {
    const [, localYear] = unsupportedLocalVersion
    return {
      code: 'texlive_repository_cross_release_mismatch',
      severity: 'error',
      title: diagnosticText('repositoryMismatch.title'),
      message: diagnosticText('unsupportedLocalVersion.message', { local: localYear }),
      suggestions: [
        options.texLiveYear
          ? diagnosticText('unsupportedLocalVersion.suggestionWithYear', { year: options.texLiveYear })
          : diagnosticText('unsupportedLocalVersion.suggestion')
      ]
    }
  }

  if (TEXLIVE_PERMISSION_DENIED_PATTERN.test(errorText)) {
    return {
      code: 'texlive_install_requires_admin',
      severity: 'error',
      title: diagnosticText('requiresAdmin.title'),
      message:
        options.phase === 'install'
          ? diagnosticText('requiresAdmin.installMessage', { file: options.missingFile, package: packageName })
          : diagnosticText('requiresAdmin.phaseMessage', { phase }),
      suggestions: [diagnosticText('requiresAdmin.suggestion')]
    }
  }

  if (TEXLIVE_TLMGR_SELF_UPDATE_PATTERN.test(errorText)) {
    return {
      code: 'texlive_tlmgr_self_update_failed',
      severity: 'error',
      title: diagnosticText('selfUpdate.title'),
      message: diagnosticText('selfUpdate.phaseMessage', { phase }),
      suggestions: [
        options.texLiveYear
          ? diagnosticText('selfUpdate.suggestionWithYear', { year: options.texLiveYear })
          : diagnosticText('selfUpdate.suggestion')
      ]
    }
  }

  if (
    /TLPDB::from_file could not get texlive\.tlpdb|repository setting should be changed|download|connect|connection|timeout|proxy|ssl|tls/i.test(
      errorText
    )
  ) {
    return {
      code: 'texlive_repository_unavailable',
      severity: 'error',
      title: diagnosticText('repositoryUnavailable.title'),
      message: diagnosticText('repositoryUnavailable.message', { phase }),
      suggestions: [diagnosticText('repositoryUnavailable.suggestion')]
    }
  }

  return {
    code: `texlive_${options.phase}_failed`,
    severity: 'error',
    title: diagnosticText('commandFailed.title', { phase }),
    message:
      options.phase === 'install'
        ? diagnosticText('commandFailed.installMessage', { file: options.missingFile, package: packageName })
        : diagnosticText('commandFailed.phaseMessage', { phase }),
    suggestions: [diagnosticText('commandFailed.suggestion')]
  }
}

function buildCompileDiagnostics(options: {
  log: string
  isMiKTeX: boolean
  timeoutError: LaTeXCommandTimeoutError | null
  recipe: Recipe
  effectiveRecipe: Recipe
  source: string | null
}): CompileDiagnostic[] {
  const diagnostics: CompileDiagnostic[] = []
  const { log, isMiKTeX, timeoutError, recipe, effectiveRecipe, source } = options
  const missingFile = extractMissingLatexFile(log)
  const hasRepositorySignal = hasMiKTeXRepositoryIssue(log)
  const hasLatexmkPerlIssue = /latexmk.*script engine 'perl'|perl.*required to execute 'latexmk'/i.test(log)
  const texLiveRepositoryMismatch = log.match(TEXLIVE_REPOSITORY_MISMATCH_PATTERN)
  const texLiveNeedsAdmin = process.platform === 'darwin' && TEXLIVE_PERMISSION_DENIED_PATTERN.test(log)
  const texLiveNeedsSelfUpdate = TEXLIVE_TLMGR_SELF_UPDATE_PATTERN.test(log)
  const hasCjkSource = Boolean(source && containsCjkCharacters(source))
  const hasCjkSupport = Boolean(source && hasExplicitCjkSupport(source))
  const missingCjkGlyphWarnings = extractMissingCjkGlyphWarnings(log)
  const hasCjkMissingCharacters = missingCjkGlyphWarnings.length > 0

  if (hasCjkSource && !hasCjkSupport && hasCjkMissingCharacters) {
    diagnostics.push({
      code: 'latex_cjk_support_missing',
      severity: 'error',
      title: diagnosticText('cjkSupportMissing.title'),
      message: diagnosticText('cjkSupportMissing.message'),
      suggestions: [
        diagnosticText('cjkSupportMissing.suggestion1'),
        diagnosticText('cjkSupportMissing.suggestion2'),
        diagnosticText('cjkSupportMissing.suggestion3')
      ]
    })
  } else if (hasCjkSource && hasCjkSupport && hasCjkMissingCharacters) {
    const listSeparator = diagnosticText('listSeparator')
    const glyphPreview = Array.from(new Set(missingCjkGlyphWarnings.map((item) => item.glyph)))
      .slice(0, 8)
      .join(listSeparator)
    const fontPreview = Array.from(new Set(missingCjkGlyphWarnings.map((item) => item.font)))
      .slice(0, 3)
      .join(listSeparator)
    diagnostics.push({
      code: 'latex_cjk_glyph_missing_in_active_font',
      severity: 'error',
      title: diagnosticText('cjkGlyphMissing.title'),
      message: diagnosticText('cjkGlyphMissing.message', {
        count: missingCjkGlyphWarnings.length,
        glyphs: glyphPreview || diagnosticText('cjkGlyphMissing.glyphFallback'),
        fonts: fontPreview || diagnosticText('cjkGlyphMissing.fontFallback')
      }),
      suggestions: [
        diagnosticText('cjkGlyphMissing.suggestion1'),
        diagnosticText('cjkGlyphMissing.suggestion2'),
        diagnosticText('cjkGlyphMissing.suggestion3')
      ]
    })
  }

  if (timeoutError && isMiKTeX) {
    diagnostics.push({
      code: 'miktex_missing_package_or_network_timeout',
      severity: 'error',
      title: diagnosticText('miktexTimeout.title'),
      message: missingFile
        ? diagnosticText('miktexTimeout.messageWithFile', {
            seconds: Math.round(timeoutError.timeoutMs / 1000),
            file: missingFile
          })
        : diagnosticText('miktexTimeout.message', { seconds: Math.round(timeoutError.timeoutMs / 1000) }),
      suggestions: [
        diagnosticText('miktexTimeout.suggestion1'),
        diagnosticText('miktexTimeout.suggestion2'),
        diagnosticText('miktexTimeout.suggestion3')
      ]
    })
  } else if (timeoutError) {
    diagnostics.push({
      code: 'latex_compile_timeout',
      severity: 'error',
      title: diagnosticText('compileTimeout.title'),
      message: diagnosticText('compileTimeout.message', { seconds: Math.round(timeoutError.timeoutMs / 1000) }),
      suggestions: [diagnosticText('compileTimeout.suggestion')]
    })
  }

  if (missingFile) {
    diagnostics.push({
      code: 'latex_missing_file',
      severity: 'error',
      title: diagnosticText('missingFile.title'),
      message: diagnosticText('missingFile.message', { file: missingFile }),
      suggestions: isMiKTeX
        ? [diagnosticText('missingFile.suggestionMiktex1'), diagnosticText('missingFile.suggestionMiktex2')]
        : process.platform === 'darwin'
          ? [diagnosticText('missingFile.suggestionMac')]
          : [diagnosticText('missingFile.suggestion')]
    })
  }

  if (texLiveRepositoryMismatch) {
    const [, localYear, remoteYear] = texLiveRepositoryMismatch
    diagnostics.push({
      code: 'texlive_repository_cross_release_mismatch',
      severity: 'error',
      title: diagnosticText('repositoryMismatch.title'),
      message: diagnosticText('repositoryMismatch.logMessage', { local: localYear, remote: remoteYear }),
      suggestions: [diagnosticText('repositoryMismatch.logSuggestion', { local: localYear, remote: remoteYear })]
    })
  }

  if (texLiveNeedsAdmin) {
    diagnostics.push({
      code: 'texlive_install_requires_admin',
      severity: 'error',
      title: diagnosticText('requiresAdmin.title'),
      message: diagnosticText('requiresAdmin.logMessage'),
      suggestions: [diagnosticText('requiresAdmin.logSuggestion')]
    })
  }

  if (texLiveNeedsSelfUpdate) {
    diagnostics.push({
      code: 'texlive_tlmgr_self_update_failed',
      severity: 'error',
      title: diagnosticText('selfUpdate.title'),
      message: diagnosticText('selfUpdate.logMessage'),
      suggestions: [diagnosticText('selfUpdate.logSuggestion')]
    })
  }

  if (hasRepositorySignal && isMiKTeX) {
    diagnostics.push({
      code: 'miktex_repository_or_network_issue',
      severity: 'warning',
      title: diagnosticText('miktexRepository.title'),
      message: diagnosticText('miktexRepository.message'),
      suggestions: [diagnosticText('miktexRepository.suggestion')]
    })
  }

  if (hasLatexmkPerlIssue) {
    diagnostics.push({
      code: 'latexmk_perl_runtime_missing',
      severity: 'warning',
      title: diagnosticText('latexmkPerl.title'),
      message:
        recipe === 'latexmk' && effectiveRecipe !== 'latexmk'
          ? diagnosticText('latexmkPerl.fallbackMessage')
          : diagnosticText('latexmkPerl.message'),
      suggestions: [diagnosticText('latexmkPerl.suggestion')]
    })
  }

  return dedupeDiagnostics(diagnostics)
}

function extractMissingLatexFile(log: string): string | null {
  const patterns = [
    /LaTeX Error: File `([^`]+)' not found\./i,
    /I can't find file `([^`]+)'/i,
    /未能找到所需要的此文件[:：]?\s*([^\s]+)/i
  ]

  for (const pattern of patterns) {
    const match = log.match(pattern)
    if (match?.[1]) {
      return match[1].trim()
    }
  }

  return null
}

function hasMiKTeXRepositoryIssue(log: string): boolean {
  const normalizedLog = log.replace(/\0/g, '')
  const lines = normalizedLog.split(/\r?\n/).map((line) => line.trim())

  for (let index = 0; index < lines.length; index += 1) {
    const windowText = [lines[index], lines[index + 1]].filter(Boolean).join(' ')
    if (MIKTEX_REPOSITORY_CONTEXT_PATTERN.test(windowText) && MIKTEX_REPOSITORY_FAILURE_PATTERN.test(windowText)) {
      return true
    }
  }

  return false
}

function getPrimaryFailureDiagnostic(diagnostics: CompileDiagnostic[]): CompileDiagnostic | undefined {
  return diagnostics.find((diagnostic) => diagnostic.severity === 'error')
}

function containsCjkCharacters(value: string): boolean {
  return CJK_CHARACTER_PATTERN.test(value)
}

function hasExplicitCjkSupport(source: string): boolean {
  return CJK_SUPPORT_PACKAGE_PATTERN.test(source)
}

function extractMissingCjkGlyphWarnings(log: string): MissingCjkGlyphWarning[] {
  const warnings: MissingCjkGlyphWarning[] = []

  for (const match of log.matchAll(CJK_MISSING_CHARACTER_PATTERN)) {
    const rawGlyph = String(match[1] || '').trim()
    const rawFont = String(match[2] || '').trim()
    const glyphs = rawGlyph.match(CJK_CHARACTER_GLOBAL_PATTERN) || []

    if (glyphs.length === 0) {
      continue
    }

    const font = rawFont.split('/')[0]?.trim() || rawFont || 'unknown font'
    for (const glyph of glyphs) {
      warnings.push({ glyph, font })
    }
  }

  return warnings
}

function readTextFileSafely(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8')
  } catch {
    return null
  }
}

function dedupeDiagnostics(diagnostics: CompileDiagnostic[]): CompileDiagnostic[] {
  const seen = new Set<string>()
  return diagnostics.filter((diagnostic) => {
    if (seen.has(diagnostic.code)) {
      return false
    }
    seen.add(diagnostic.code)
    return true
  })
}

function formatCompileDiagnostics(diagnostics: CompileDiagnostic[]): string {
  return diagnostics
    .map((diagnostic) => {
      const suggestions = diagnostic.suggestions?.length
        ? `\n${diagnosticText('suggestions', { items: diagnostic.suggestions.join(diagnosticText('suggestionSeparator')) })}`
        : ''
      return `[${diagnostic.severity}] ${diagnostic.title}\n${diagnostic.message}${suggestions}`
    })
    .join('\n\n')
}

async function isMiKTeXDistribution(): Promise<boolean> {
  const resolvedPdflatex = resolveCommand('pdflatex').toLowerCase()
  if (resolvedPdflatex.includes('miktex')) {
    return true
  }
  if (resolvedPdflatex.includes('texlive')) {
    return false
  }

  try {
    const version = await runCommand('pdflatex', ['--version'])
    return /^MiKTeX/i.test(version)
  } catch {
    return false
  }
}

function inferRecipeFromDocument(filePath: string): Exclude<Recipe, 'latexmk'> {
  try {
    const source = fs.readFileSync(filePath, 'utf-8')
    if (/\\directlua\b|\\usepackage(?:\[[^\]]*\])?\{luacode(?:,|})/.test(source)) {
      return 'lualatex'
    }
    if (
      /\\documentclass(?:\[[^\]]*\])?\{ctex[^}]*\}|\\usepackage(?:\[[^\]]*\])?\{(?:fontspec|xeCJK)(?:,|\})|\\setCJKmainfont\b|\\setmainfont\b/.test(
        source
      )
    ) {
      return 'xelatex'
    }
  } catch {
    // fallback below
  }

  return 'pdflatex'
}

async function inverseSearch(
  _: IpcMainInvokeEvent,
  pdfPath: string,
  page: number,
  x: number,
  y: number
): Promise<InverseSearchResult> {
  const normalizedPdfPath = path.normalize(pdfPath)
  const dir = path.dirname(normalizedPdfPath)
  const synctexCandidates = resolveSyncTeXFileCandidates(normalizedPdfPath)

  if (!fs.existsSync(normalizedPdfPath)) {
    return { success: false, message: 'PDF file not found.' }
  }

  if (!synctexCandidates.some((candidate) => fs.existsSync(candidate))) {
    return { success: false, message: 'SyncTeX file not found.' }
  }

  const pageNumber = Number.isFinite(page) ? Math.max(1, Math.round(page)) : 1
  const pointX = Number.isFinite(x) ? Number(x.toFixed(2)) : 0
  const pointY = Number.isFinite(y) ? Number(y.toFixed(2)) : 0

  try {
    const output = await runCommand(
      'synctex',
      buildInverseSearchCommandArgs(normalizedPdfPath, pageNumber, pointX, pointY),
      dir
    )
    const inputPathMatch = output.match(/(?:^|\r?\n)Input:(.+)/)
    const lineMatch = output.match(/(?:^|\r?\n)Line:(\d+)/)
    const columnMatch = output.match(/(?:^|\r?\n)Column:(\d+)/)
    const rawInputPath = inputPathMatch?.[1]?.trim().replace(/^"(.*)"$/, '$1')
    const resolvedInputPath = rawInputPath
      ? path.normalize(path.isAbsolute(rawInputPath) ? rawInputPath : path.join(dir, rawInputPath))
      : undefined
    const lineNumber = lineMatch ? Number(lineMatch[1]) : undefined
    const columnNumber = columnMatch ? Number(columnMatch[1]) : undefined

    if (!resolvedInputPath || !lineNumber) {
      return { success: false, message: 'No SyncTeX match found.' }
    }

    return {
      success: true,
      inputPath: resolvedInputPath,
      line: lineNumber,
      column: columnNumber
    }
  } catch (error) {
    logger.warn('SyncTeX inverse search failed', error as Error)
    return {
      success: false,
      message: error instanceof Error ? error.message : 'SyncTeX inverse search failed.'
    }
  }
}

function resolveSyncTeXFileCandidates(pdfPath: string): string[] {
  const dir = path.dirname(pdfPath)
  const baseName = path.basename(pdfPath, path.extname(pdfPath))
  return [path.join(dir, `${baseName}.synctex.gz`), path.join(dir, `${baseName}.synctex`)]
}

function buildInverseSearchCommandArgs(pdfPath: string, pageNumber: number, x: number, y: number): string[] {
  const normalizedPdfPath = path.normalize(pdfPath)
  const dir = path.dirname(normalizedPdfPath)
  const fileName = path.basename(normalizedPdfPath)

  return ['edit', '-o', `${pageNumber}:${x}:${y}:${fileName}`, '-d', dir]
}

async function clean(_: IpcMainInvokeEvent, filePath: string): Promise<void> {
  const dir = path.dirname(filePath)
  const baseName = path.basename(filePath, path.extname(filePath))

  for (const ext of AUX_EXTENSIONS) {
    const auxFile = path.join(dir, `${baseName}${ext}`)
    try {
      if (fs.existsSync(auxFile)) {
        fs.unlinkSync(auxFile)
      }
    } catch {
      // ignore
    }
  }
}

async function getLog(_: IpcMainInvokeEvent, filePath: string): Promise<string> {
  const dir = path.dirname(filePath)
  const baseName = path.basename(filePath, path.extname(filePath))
  const logPath = path.join(dir, `${baseName}.log`)

  try {
    return fs.readFileSync(logPath, 'utf-8')
  } catch {
    return ''
  }
}

function runCommand(cmd: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const resolvedCmd = resolveCommand(cmd)
    const proc = spawn(resolvedCmd, args, {
      cwd,
      env: buildProcessEnv(),
      shell: shouldSpawnWithShell(resolvedCmd)
    })

    let stdout = ''
    let stderr = ''

    proc.stdout?.on('data', (data) => {
      stdout += data.toString()
    })
    proc.stderr?.on('data', (data) => {
      stderr += data.toString()
    })

    proc.on('close', (code) => {
      if (code === 0) {
        resolve(stdout)
      } else {
        reject(new Error(`${stdout}\n${stderr}`))
      }
    })

    proc.on('error', (err) => {
      reject(err)
    })
  })
}

/** Run command with streaming output via callback */
function runCommandStreaming(
  cmd: string,
  args: string[],
  cwd: string | undefined,
  onChunk: (chunk: string) => void,
  timeoutMs = LATEX_COMMAND_TIMEOUT_MS
): Promise<string> {
  return new Promise((resolve, reject) => {
    const resolvedCmd = resolveCommand(cmd)
    const proc = spawn(resolvedCmd, args, {
      cwd,
      env: buildProcessEnv(),
      shell: shouldSpawnWithShell(resolvedCmd),
      windowsHide: true
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    const timeoutHandle = setTimeout(async () => {
      const timeoutError = new LaTeXCommandTimeoutError(cmd, args, timeoutMs)
      onChunk(`\n--- ${cmd} TIMEOUT ---\n${timeoutError.message}\n`)
      await terminateProcessTree(proc)
      if (!settled) {
        settled = true
        reject(timeoutError)
      }
    }, timeoutMs)

    proc.stdout?.on('data', (data) => {
      const text = data.toString()
      stdout += text
      onChunk(text)
    })
    proc.stderr?.on('data', (data) => {
      const text = data.toString()
      stderr += text
      onChunk(text)
    })

    proc.on('close', (code) => {
      clearTimeout(timeoutHandle)
      if (settled) return
      settled = true
      if (code === 0) {
        resolve(stdout)
      } else {
        reject(new Error(`${stdout}\n${stderr}`))
      }
    })

    proc.on('error', (err) => {
      clearTimeout(timeoutHandle)
      if (settled) return
      settled = true
      reject(err)
    })
  })
}

function shouldSpawnWithShell(resolvedCmd: string): boolean {
  if (process.platform !== 'win32') {
    return false
  }

  const hasExplicitPath = /[\\/]/.test(resolvedCmd) || /^[A-Za-z]:/.test(resolvedCmd)
  if (!hasExplicitPath) {
    return true
  }

  return /\.(cmd|bat)$/i.test(resolvedCmd)
}

async function terminateProcessTree(proc: ChildProcess): Promise<void> {
  if (!proc.pid) {
    try {
      proc.kill('SIGKILL')
    } catch {
      // ignore
    }
    return
  }

  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        shell: false,
        windowsHide: true
      })

      killer.on('error', () => {
        try {
          proc.kill('SIGKILL')
        } catch {
          // ignore
        }
        resolve()
      })
      killer.on('close', () => resolve())
    })
    return
  }

  try {
    proc.kill('SIGKILL')
  } catch {
    // ignore
  }
}

function getConfiguredPdfLaTeX(): string | null {
  const configuredPath = configManager.get<string | null>(CONFIG_KEY_PDFLATEX_PATH)
  if (!configuredPath) return null
  try {
    if (fs.existsSync(configuredPath)) {
      return configuredPath
    }
  } catch {
    return null
  }
  return null
}

function resolveCommand(cmd: string): string {
  const configuredPath = getConfiguredPdfLaTeX() || autoDiscoverPdfLaTeX()
  if (configuredPath) {
    if (cmd === 'pdflatex') return configuredPath
    // Resolve TeX companion binaries from the same distribution when possible.
    if (['xelatex', 'lualatex', 'bibtex', 'latexmk', 'tlmgr', 'kpsewhich', 'synctex'].includes(cmd)) {
      const binDir = path.dirname(configuredPath)
      const ext = process.platform === 'win32' ? '.exe' : ''
      const resolved = path.join(binDir, cmd + ext)
      try {
        if (fs.existsSync(resolved)) return resolved
      } catch {
        /* fallback to cmd */
      }
    }
  }
  return cmd
}

function buildProcessEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, max_print_line: '10000' }
  const configuredPath = getConfiguredPdfLaTeX() || autoDiscoverPdfLaTeX()
  if (configuredPath) {
    const binDir = path.dirname(configuredPath)
    const existing = env.PATH || process.env.PATH || ''
    env.PATH = `${binDir}${path.delimiter}${existing}`
  }

  if (process.platform === 'darwin') {
    const safeLocale = 'en_US.UTF-8'
    if (!env.LANG || env.LANG === 'C.UTF-8') {
      env.LANG = safeLocale
    }
    if (!env.LC_ALL || env.LC_ALL === 'C.UTF-8') {
      env.LC_ALL = safeLocale
    }
    if (!env.LC_CTYPE || env.LC_CTYPE === 'C.UTF-8') {
      env.LC_CTYPE = safeLocale
    }
  }

  return env
}

function autoDiscoverPdfLaTeX(): string | null {
  const candidates = getPdfLaTeXCandidates()
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate
      }
    } catch {
      // ignore
    }
  }
  return null
}

function getPdfLaTeXCandidates(): string[] {
  const candidates: string[] = []
  const isWin = process.platform === 'win32'
  const isMac = process.platform === 'darwin'
  const currentYear = new Date().getFullYear()
  const years = Array.from({ length: 7 }, (_, i) => currentYear - i).filter((y) => y >= 2018)

  if (isWin) {
    const programFiles = process.env.ProgramFiles
    const programFilesX86 = process.env['ProgramFiles(x86)']
    const localAppData = process.env.LOCALAPPDATA
    const appData = process.env.APPDATA

    if (programFiles) {
      candidates.push(path.join(programFiles, 'MiKTeX', 'miktex', 'bin', 'x64', 'pdflatex.exe'))
      candidates.push(path.join(programFiles, 'MiKTeX', 'miktex', 'bin', 'pdflatex.exe'))
    }
    if (programFilesX86) {
      candidates.push(path.join(programFilesX86, 'MiKTeX', 'miktex', 'bin', 'pdflatex.exe'))
    }
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64', 'pdflatex.exe'))
      candidates.push(path.join(localAppData, 'Programs', 'MiKTeX', 'miktex', 'bin', 'pdflatex.exe'))
    }

    const addMiKTeXCandidates = (root?: string) => {
      if (!root) return
      try {
        const entries = fs.readdirSync(root, { withFileTypes: true })
        for (const entry of entries) {
          if (!entry.isDirectory()) continue
          const lowerName = entry.name.toLowerCase()
          if (!lowerName.startsWith('miktex')) continue
          const base = path.join(root, entry.name, 'miktex', 'bin')
          candidates.push(path.join(base, 'x64', 'pdflatex.exe'))
          candidates.push(path.join(base, 'pdflatex.exe'))
        }
      } catch {
        // ignore
      }
    }

    addMiKTeXCandidates(programFiles)
    addMiKTeXCandidates(programFilesX86)
    addMiKTeXCandidates(localAppData ? path.join(localAppData, 'Programs') : undefined)
    addMiKTeXCandidates(appData)

    for (const year of years) {
      candidates.push(path.join('C:\\', 'texlive', String(year), 'bin', 'windows', 'pdflatex.exe'))
    }
    return candidates
  }

  if (isMac) {
    candidates.push('/Library/TeX/texbin/pdflatex')
    candidates.push('/usr/texbin/pdflatex')
    for (const year of years) {
      candidates.push(`/usr/local/texlive/${year}/bin/universal-darwin/pdflatex`)
      candidates.push(`/opt/texlive/${year}/bin/universal-darwin/pdflatex`)
    }
    return candidates
  }

  // Linux
  candidates.push('/usr/bin/pdflatex')
  candidates.push('/usr/local/bin/pdflatex')
  for (const year of years) {
    candidates.push(`/usr/local/texlive/${year}/bin/x86_64-linux/pdflatex`)
    candidates.push(`/opt/texlive/${year}/bin/x86_64-linux/pdflatex`)
  }
  return candidates
}

function parseLog(log: string, errors: string[], warnings: string[]) {
  const lines = log.split('\n')
  for (const line of lines) {
    if (line.startsWith('!')) {
      errors.push(line.trim())
    } else if (/LaTeX Warning:/.test(line)) {
      warnings.push(line.trim())
    } else if (line.startsWith('Missing character:')) {
      warnings.push(line.trim())
    } else if (/Overfull|Underfull/.test(line)) {
      warnings.push(line.trim())
    }
  }
}

function shouldRunBibtex(dir: string, baseName: string): boolean {
  const auxPath = path.join(dir, `${baseName}.aux`)
  try {
    if (!fs.existsSync(auxPath)) return false
    const aux = fs.readFileSync(auxPath, 'utf-8')
    return /\\citation/.test(aux)
  } catch {
    return false
  }
}

// 检测"有 .bib 文献库但没接进 .tex"的情况，编译能成功但参考文献根本不会出现——
// 把这种静默失误作为 warning 回传给调用方（AI/用户），便于自查修复。
function detectBibliographyWiringWarnings(dir: string, source: string): string[] {
  const warnings: string[] = []
  if (!source.trim()) return warnings
  let bibExists = false
  try {
    bibExists = fs.readdirSync(dir).some((name) => name.toLowerCase().endsWith('.bib'))
  } catch {
    bibExists = false
  }
  if (!bibExists) return warnings

  const hasBibResource = /\\(bibliography|addbibresource)\s*\{/.test(source)
  const hasManualBibList = /\\begin\{thebibliography\}/.test(source)
  const hasCite = /\\[a-zA-Z]*cite[a-zA-Z]*\s*[[{]/.test(source)

  if (!hasBibResource && !hasManualBibList) {
    warnings.push(
      '[参考文献未生效] 项目里存在 .bib 文献库，但 .tex 没有用 \\bibliography{...} 或 \\addbibresource{...} 引入它，参考文献不会出现在 PDF 中。'
    )
  }
  if (!hasCite) {
    warnings.push(
      '[参考文献未生效] 正文没有任何 \\cite{...}，参考文献列表将为空（IEEE/numeric 风格下 thebibliography 也不会渲染）。请在论断处插入真实 \\cite。'
    )
  }
  return warnings
}

function stripTexComment(line: string): string {
  return line.replace(/(?<!\\)%.*$/, '')
}

// 检测"\end{document} 之后还有正文内容"——LaTeX 在第一个 \end{document} 处就停止排版，
// 之后的章节全部被忽略（编译不报错、PDF 却缺章节）。这是分块写入时把后续章节
// file_append 到了 \end{document} 之后的典型后果，必须显式告警。
function detectContentAfterEndDocumentWarnings(source: string): string[] {
  if (!source.trim()) return []
  const lines = source.split(/\r?\n/)
  let endIdx = -1
  for (let i = 0; i < lines.length; i++) {
    if (/\\end\s*\{document\}/.test(stripTexComment(lines[i]))) {
      endIdx = i
      break
    }
  }
  if (endIdx < 0) return []

  const meaningfulAfter = lines.slice(endIdx + 1).filter((line) => {
    const stripped = stripTexComment(line).trim()
    return stripped.length > 0
  })
  if (meaningfulAfter.length === 0) return []

  const preview = meaningfulAfter[0].trim().slice(0, 60)
  return [
    `[章节未进入PDF] \\end{document} 之后还有 ${meaningfulAfter.length} 行正文内容（例如「${preview}」）——LaTeX 在第一个 \\end{document} 处就停止排版，之后的所有章节都不会进入 PDF（编译不会报错，但 PDF 缺章节）。多半是分块写入时把后续章节追加到了 \\end{document} 之后，请把它们移到 \\end{document} 之前再重新编译。`
  ]
}

export const LaTeXService = {
  detect,
  compile,
  clean,
  getLog,
  inverseSearch,
  importTemplateArchive,
  scanTemplates
}

export const __testUtils = {
  buildCompileDiagnostics,
  buildCustomTemplateRecord,
  buildInverseSearchCommandArgs,
  buildTeXLiveCommandDiagnostic,
  detectFatalCompileFailure,
  extractMissingLatexFile,
  findPreferredExtractedTemplateRoot,
  findTemplateClsFile,
  findTemplateEntryTexPath,
  formatCompileDiagnostics,
  getProjectCustomTemplateRoot,
  getPrimaryFailureDiagnostic,
  getHistoricTexLiveRepository,
  getTeXLivePackageArchiveUrl,
  getTeXLiveUpdaterArgs,
  getTeXLiveUpdaterUrl,
  hasMiKTeXRepositoryIssue,
  isSafeZipEntryName,
  resolveSyncTeXFileCandidates,
  resolveTlmgrPackageName,
  sanitizeTemplateSlug,
  scanProjectCustomTemplates,
  shouldAutoInstallMissingTeXFile
}
