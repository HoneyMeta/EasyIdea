import CodingWorkspaceGateway, { type CodingTerminalAdapter } from '@renderer/services/CodingWorkspaceGateway'
import type { CodingWorkspaceKind } from '@renderer/types/easyidea'

import type { CodingRunProfile } from './codingRunProfiles'

export type CodingEnvironmentLanguage = 'python' | 'node' | 'rust' | 'generic'
export type CodingEnvironmentToolStatus = 'available' | 'missing' | 'unknown'

export interface CodingEnvironmentToolReport {
  id: string
  label: string
  command: string
  status: CodingEnvironmentToolStatus
  required?: boolean
  version?: string
  error?: string
}

export interface CodingEnvironmentLanguageReport {
  language: CodingEnvironmentLanguage
  detected: boolean
  files: string[]
  tools: CodingEnvironmentToolReport[]
  recommendedProfiles: CodingRunProfile[]
  notes: string[]
}

export interface CodingEnvironmentReport {
  workspaceRoot: string
  workspaceKind: CodingWorkspaceKind
  generatedAt: number
  languages: CodingEnvironmentLanguageReport[]
  recommendedProfiles: CodingRunProfile[]
  missingRequiredTools: CodingEnvironmentToolReport[]
  setupSteps: Array<NonNullable<CodingRunProfile['setupSteps']>[number]>
}

export interface DetectCodingEnvironmentOptions {
  projectId: string
  projectDataPath: string
  workspaceRoot: string
  workspaceKind: CodingWorkspaceKind
  terminalAdapter?: CodingTerminalAdapter
  terminalId?: string
}

const NODE_SCRIPT_PROFILE_NAMES = ['dev', 'start', 'test', 'build'] as const
const ROOT_FILE_NAMES = [
  'package.json',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
  'pyproject.toml',
  'requirements.txt',
  'environment.yml',
  'environment.yaml',
  'Cargo.toml',
  'rust-toolchain.toml',
  'rust-toolchain',
  'mise.toml'
] as const

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '')
}

function joinPath(root: string, child: string): string {
  return `${normalizePath(root)}/${child.replace(/^\/+/, '')}`
}

function basename(filePath: string): string {
  return normalizePath(filePath).split('/').pop() || filePath
}

function quoteCommandPart(value: string): string {
  if (/^[A-Za-z0-9_./:=@+-]+$/.test(value)) {
    return value
  }
  return `"${value.replace(/"/g, '\\"')}"`
}

async function safeReadFile(projectId: string, projectDataPath: string, filePath: string): Promise<string | null> {
  try {
    return await CodingWorkspaceGateway.readFile(projectId, projectDataPath, filePath)
  } catch {
    return null
  }
}

async function listRootFileNames(
  projectId: string,
  projectDataPath: string,
  workspaceRoot: string
): Promise<Set<string>> {
  const entries = await CodingWorkspaceGateway.listDirectory(projectId, projectDataPath, workspaceRoot).catch(() => [])
  return new Set(entries.map(basename))
}

async function ensureDoctorTerminal(options: DetectCodingEnvironmentOptions): Promise<string | null> {
  if (!options.terminalAdapter) {
    return null
  }

  const terminalId = options.terminalId || `coding-env-doctor-${options.projectId}`
  try {
    const existing = await options.terminalAdapter.list()
    if (!existing.some((session) => session.id === terminalId)) {
      await options.terminalAdapter.create({ id: terminalId, cwd: options.workspaceRoot })
    }
    return terminalId
  } catch {
    return null
  }
}

async function probeTool(
  options: DetectCodingEnvironmentOptions,
  terminalId: string | null,
  tool: Pick<CodingEnvironmentToolReport, 'command' | 'id' | 'label' | 'required'>,
  args: string[] = ['--version']
): Promise<CodingEnvironmentToolReport> {
  if (!options.terminalAdapter || !terminalId) {
    return {
      ...tool,
      status: 'unknown'
    }
  }

  const command = [tool.command, ...args].map(quoteCommandPart).join(' ')
  try {
    const result = await options.terminalAdapter.execInPty(terminalId, command, {
      cwd: options.workspaceRoot,
      timeoutMs: 5000
    })
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
    if (result.exitCode === 0) {
      return {
        ...tool,
        status: 'available',
        version: output.split(/\r?\n/).find(Boolean)?.trim()
      }
    }
    return {
      ...tool,
      status: 'missing',
      error: output || `Command exited with ${result.exitCode}`
    }
  } catch (error) {
    return {
      ...tool,
      status: 'missing',
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function getPreferredNodePackageManager(rootNames: Set<string>): 'pnpm' | 'npm' | 'yarn' | 'bun' {
  if (rootNames.has('pnpm-lock.yaml')) return 'pnpm'
  if (rootNames.has('bun.lockb') || rootNames.has('bun.lock')) return 'bun'
  if (rootNames.has('yarn.lock')) return 'yarn'
  return 'npm'
}

function buildNodeProfiles(packageJsonText: string | null, packageManager: string): CodingRunProfile[] {
  if (!packageJsonText) {
    return []
  }

  try {
    const parsed = JSON.parse(packageJsonText) as { scripts?: Record<string, unknown> }
    const scripts = parsed.scripts || {}
    return NODE_SCRIPT_PROFILE_NAMES.filter((scriptName) => typeof scripts[scriptName] === 'string').map(
      (scriptName) => ({
        id: `node-${scriptName}`,
        name: `npm script: ${scriptName}`,
        type: 'node',
        command: packageManager,
        args: packageManager === 'npm' ? ['run', scriptName] : [scriptName],
        cwd: '${workspaceFolder}',
        shell: false,
        preflightChecks: [
          { id: 'node', label: 'Node.js', command: 'node', args: ['--version'], required: true },
          { id: packageManager, label: packageManager, command: packageManager, args: ['--version'], required: true }
        ],
        setupSteps: [
          {
            id: `${packageManager}-install`,
            label: 'Install dependencies',
            command: packageManager,
            args: ['install'],
            requiresConfirmation: true
          }
        ],
        source: 'inferred'
      })
    )
  } catch {
    return []
  }
}

function choosePythonCommand(tools: CodingEnvironmentToolReport[], workspaceKind: CodingWorkspaceKind): string {
  const fallbackCommand = workspaceKind === 'remote' ? 'python3' : 'python'
  const commandPreference = workspaceKind === 'remote' ? ['python3', 'python'] : ['python', 'python3']
  return (
    commandPreference.find((command) =>
      tools.some((tool) => tool.command === command && tool.status === 'available')
    ) || fallbackCommand
  )
}

function markSelectedPythonCommandRequired(
  tools: CodingEnvironmentToolReport[],
  pythonCommand: string
): CodingEnvironmentToolReport[] {
  return tools.map((tool) =>
    tool.command === pythonCommand
      ? {
          ...tool,
          required: true
        }
      : tool
  )
}

function buildPythonProfiles(rootNames: Set<string>, pythonCommand: string): CodingRunProfile[] {
  const condaEnvironmentFile = rootNames.has('environment.yml')
    ? 'environment.yml'
    : rootNames.has('environment.yaml')
      ? 'environment.yaml'
      : null

  if (!rootNames.has('pyproject.toml') && !rootNames.has('requirements.txt') && !condaEnvironmentFile) {
    return []
  }

  return [
    {
      id: 'python-current-file',
      name: 'Python: Current File',
      type: 'python',
      command: pythonCommand,
      args: ['${file}'],
      cwd: '${workspaceFolder}',
      shell: false,
      preflightChecks: [
        {
          id: pythonCommand,
          label: pythonCommand === 'python3' ? 'Python 3' : 'Python',
          command: pythonCommand,
          args: ['--version'],
          required: true
        }
      ],
      setupSteps: condaEnvironmentFile
        ? [
            {
              id: 'conda-env-create',
              label: 'Create conda environment',
              command: 'conda',
              args: ['env', 'create', '--file', condaEnvironmentFile],
              requiresConfirmation: true
            }
          ]
        : rootNames.has('requirements.txt')
          ? [
              {
                id: 'pip-install',
                label: 'Install Python dependencies',
                command: pythonCommand,
                args: ['-m', 'pip', 'install', '-r', 'requirements.txt'],
                requiresConfirmation: true
              }
            ]
          : undefined,
      source: 'inferred'
    }
  ]
}

function buildRustProfiles(rootNames: Set<string>): CodingRunProfile[] {
  if (!rootNames.has('Cargo.toml')) {
    return []
  }

  return [
    {
      id: 'rust-run',
      name: 'Cargo Run',
      type: 'rust',
      command: 'cargo',
      args: ['run'],
      cwd: '${workspaceFolder}',
      shell: false,
      preflightChecks: [{ id: 'cargo', label: 'Cargo', command: 'cargo', args: ['--version'], required: true }],
      source: 'inferred'
    },
    {
      id: 'rust-test',
      name: 'Cargo Test',
      type: 'rust',
      command: 'cargo',
      args: ['test'],
      cwd: '${workspaceFolder}',
      shell: false,
      preflightChecks: [{ id: 'cargo', label: 'Cargo', command: 'cargo', args: ['--version'], required: true }],
      source: 'inferred'
    }
  ]
}

export async function detectCodingEnvironment(
  options: DetectCodingEnvironmentOptions
): Promise<CodingEnvironmentReport> {
  const rootNames = await listRootFileNames(options.projectId, options.projectDataPath, options.workspaceRoot)
  const terminalId = await ensureDoctorTerminal(options)
  const packageManager = getPreferredNodePackageManager(rootNames)
  const packageJsonText = rootNames.has('package.json')
    ? await safeReadFile(options.projectId, options.projectDataPath, joinPath(options.workspaceRoot, 'package.json'))
    : null

  const nodeProfiles = buildNodeProfiles(packageJsonText, packageManager)
  const rustProfiles = buildRustProfiles(rootNames)

  const nodeTools = rootNames.has('package.json')
    ? await Promise.all([
        probeTool(options, terminalId, { id: 'node', label: 'Node.js', command: 'node', required: true }),
        probeTool(options, terminalId, {
          id: packageManager,
          label: packageManager,
          command: packageManager,
          required: true
        })
      ])
    : []

  const pythonDetected =
    rootNames.has('pyproject.toml') ||
    rootNames.has('requirements.txt') ||
    rootNames.has('environment.yml') ||
    rootNames.has('environment.yaml') ||
    rootNames.has('.venv')
  const pythonCommandTools = pythonDetected
    ? await Promise.all([
        probeTool(options, terminalId, { id: 'python', label: 'Python', command: 'python', required: false }),
        probeTool(options, terminalId, { id: 'python3', label: 'Python 3', command: 'python3', required: false })
      ])
    : []
  const pythonCommand = choosePythonCommand(pythonCommandTools, options.workspaceKind)
  const pythonSupportToolCandidates: Array<CodingEnvironmentToolReport | null> = pythonDetected
    ? await Promise.all([
        rootNames.has('requirements.txt')
          ? probeTool(
              options,
              terminalId,
              {
                id: `${pythonCommand}-pip`,
                label: `${pythonCommand} -m pip`,
                command: pythonCommand,
                required: true
              },
              ['-m', 'pip', '--version']
            )
          : null,
        probeTool(options, terminalId, { id: 'pip', label: 'pip', command: 'pip', required: false }),
        probeTool(options, terminalId, { id: 'uv', label: 'uv', command: 'uv', required: false }),
        probeTool(options, terminalId, {
          id: 'conda',
          label: 'conda',
          command: 'conda',
          required: rootNames.has('environment.yml') || rootNames.has('environment.yaml')
        })
      ])
    : []
  const pythonSupportTools: CodingEnvironmentToolReport[] = pythonSupportToolCandidates.filter(
    (tool): tool is CodingEnvironmentToolReport => tool !== null
  )
  const pythonTools: CodingEnvironmentToolReport[] = pythonDetected
    ? [...markSelectedPythonCommandRequired(pythonCommandTools, pythonCommand), ...pythonSupportTools]
    : []
  const pythonProfiles = buildPythonProfiles(rootNames, pythonCommand)

  const rustTools = rootNames.has('Cargo.toml')
    ? await Promise.all([
        probeTool(options, terminalId, { id: 'cargo', label: 'Cargo', command: 'cargo', required: true }),
        probeTool(options, terminalId, { id: 'rustc', label: 'rustc', command: 'rustc', required: true }),
        probeTool(
          options,
          terminalId,
          {
            id: 'rustup',
            label: 'rustup',
            command: 'rustup',
            required: rootNames.has('rust-toolchain.toml') || rootNames.has('rust-toolchain')
          },
          ['show']
        )
      ])
    : []

  const genericFiles = ['mise.toml', '.devcontainer/devcontainer.json'].filter((fileName) =>
    fileName.includes('/') ? rootNames.has('.devcontainer') : rootNames.has(fileName)
  )

  const languages: CodingEnvironmentLanguageReport[] = [
    {
      language: 'node',
      detected: rootNames.has('package.json'),
      files: ROOT_FILE_NAMES.filter((fileName) => rootNames.has(fileName) && fileName.includes('lock')).concat(
        rootNames.has('package.json') ? ['package.json'] : []
      ),
      tools: nodeTools,
      recommendedProfiles: nodeProfiles,
      notes: rootNames.has('package.json') ? [`Preferred package manager: ${packageManager}`] : []
    },
    {
      language: 'python',
      detected: pythonDetected,
      files: ['pyproject.toml', 'requirements.txt', 'environment.yml', 'environment.yaml', '.venv'].filter((fileName) =>
        rootNames.has(fileName)
      ),
      tools: pythonTools,
      recommendedProfiles: pythonProfiles,
      notes: rootNames.has('environment.yml') ? ['Conda environment file detected. Setup requires confirmation.'] : []
    },
    {
      language: 'rust',
      detected: rootNames.has('Cargo.toml'),
      files: ['Cargo.toml', 'rust-toolchain.toml', 'rust-toolchain'].filter((fileName) => rootNames.has(fileName)),
      tools: rustTools,
      recommendedProfiles: rustProfiles,
      notes:
        rootNames.has('rust-toolchain.toml') || rootNames.has('rust-toolchain') ? ['Rust toolchain pin detected.'] : []
    },
    {
      language: 'generic',
      detected: genericFiles.length > 0,
      files: genericFiles,
      tools: [],
      recommendedProfiles: [],
      notes: genericFiles.includes('.devcontainer/devcontainer.json')
        ? ['Dev Container metadata detected. EasyIdea v1 reports it but does not start containers automatically.']
        : []
    }
  ]

  const recommendedProfiles = [...nodeProfiles, ...pythonProfiles, ...rustProfiles]
  const missingRequiredTools = languages.flatMap((language) =>
    language.tools.filter((tool) => tool.status === 'missing' && tool.required === true)
  )
  const setupSteps = recommendedProfiles.flatMap((profile) => profile.setupSteps || [])

  return {
    workspaceRoot: options.workspaceRoot,
    workspaceKind: options.workspaceKind,
    generatedAt: Date.now(),
    languages,
    recommendedProfiles,
    missingRequiredTools,
    setupSteps
  }
}
