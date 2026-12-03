import CodingWorkspaceGateway from '@renderer/services/CodingWorkspaceGateway'
import { parse as parseJsonc } from 'jsonc-parser'

import { type CodingRunnerExtension, SUPPORTED_CODING_RUNNER_EXTENSIONS } from './codingRunnerState'

export type CodingRunProfileType = 'python' | 'node' | 'rust' | 'shell' | 'custom'

export interface CodingRunProfileCommandStep {
  id: string
  label?: string
  command: string
  args?: string[]
  required?: boolean
  requiresConfirmation?: boolean
}

export interface CodingRunProfile {
  id: string
  name: string
  type: CodingRunProfileType
  command: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  shell?: boolean
  preflightChecks?: CodingRunProfileCommandStep[]
  setupSteps?: CodingRunProfileCommandStep[]
  source?: 'easyidea' | 'inferred' | 'vscode' | 'fileRunner'
}

export interface CodingRunConfig {
  version: 1
  defaultProfileId?: string
  profiles: CodingRunProfile[]
}

export interface CodingRunVariableContext {
  workspaceFolder: string
  file?: string
  selectedProfile?: string
}

export interface BuildFileRunnerProfileOptions {
  pythonCommand?: string
}

export const EASYIDEA_RUN_CONFIG_RELATIVE_PATH = '.easyidea/run.json'

const VARIABLE_PATTERN = /\$\{(workspaceFolder|file|fileBasename|fileDirname|selectedProfile)\}/g

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '')
}

function joinWorkspacePath(root: string, relativePath: string): string {
  const normalizedRoot = normalizePath(root)
  const normalizedRelative = normalizePath(relativePath).replace(/^\//, '')
  return `${normalizedRoot}/${normalizedRelative}`
}

function getFileBasename(filePath?: string): string {
  if (!filePath) {
    return ''
  }
  return normalizePath(filePath).split('/').pop() || ''
}

function getFileDirname(filePath?: string): string {
  if (!filePath) {
    return ''
  }
  const normalized = normalizePath(filePath)
  return normalized.replace(/\/[^/]*$/, '') || normalized
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  return value.filter((item): item is string => typeof item === 'string')
}

function parseStringRecord(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const entries = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function parseCommandSteps(value: unknown): CodingRunProfileCommandStep[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  const steps: CodingRunProfileCommandStep[] = []
  value.forEach((item, index) => {
    if (typeof item === 'string') {
      const parts = splitCommandLine(item)
      const command = parts[0]
      if (command) {
        steps.push({
          id: `${command.replace(/[^A-Za-z0-9_-]+/g, '-') || 'step'}-${index + 1}`,
          label: item,
          command,
          args: parts.slice(1),
          required: true
        })
      }
      return
    }

    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.command !== 'string') {
      return
    }
    steps.push({
      id: item.id,
      label: typeof item.label === 'string' ? item.label : undefined,
      command: item.command,
      args: parseStringArray(item.args),
      required: typeof item.required === 'boolean' ? item.required : undefined,
      requiresConfirmation: typeof item.requiresConfirmation === 'boolean' ? item.requiresConfirmation : undefined
    })
  })

  return steps.length > 0 ? steps : undefined
}

function splitCommandLine(value: string): string[] {
  const parts: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaping = false

  for (const char of value.trim()) {
    if (escaping) {
      current += char
      escaping = false
      continue
    }

    if (char === '\\') {
      escaping = true
      continue
    }

    if (quote) {
      if (char === quote) {
        quote = null
      } else {
        current += char
      }
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }

    if (/\s/.test(char)) {
      if (current) {
        parts.push(current)
        current = ''
      }
      continue
    }

    current += char
  }

  if (escaping) {
    current += '\\'
  }
  if (current) {
    parts.push(current)
  }
  return parts
}

function parseRunProfile(value: unknown): CodingRunProfile | null {
  if (!isRecord(value)) {
    return null
  }

  if (typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.command !== 'string') {
    return null
  }

  const type =
    value.type === 'python' ||
    value.type === 'node' ||
    value.type === 'rust' ||
    value.type === 'shell' ||
    value.type === 'custom'
      ? value.type
      : 'custom'
  const env = isRecord(value.env)
    ? Object.fromEntries(
        Object.entries(value.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      )
    : undefined

  return {
    id: value.id,
    name: value.name,
    type,
    command: value.command,
    args: parseStringArray(value.args),
    cwd: typeof value.cwd === 'string' ? value.cwd : undefined,
    env,
    shell: typeof value.shell === 'boolean' ? value.shell : undefined,
    preflightChecks: parseCommandSteps(value.preflightChecks),
    setupSteps: parseCommandSteps(value.setupSteps),
    source:
      value.source === 'easyidea' ||
      value.source === 'inferred' ||
      value.source === 'vscode' ||
      value.source === 'fileRunner'
        ? value.source
        : 'easyidea'
  }
}

export function parseCodingRunConfig(raw: string): CodingRunConfig {
  const parsed = parseJsonc(raw) as unknown
  if (!isRecord(parsed)) {
    return { version: 1, profiles: [] }
  }

  const profiles = Array.isArray(parsed.profiles)
    ? parsed.profiles.map(parseRunProfile).filter((profile): profile is CodingRunProfile => Boolean(profile))
    : []

  return {
    version: 1,
    defaultProfileId:
      typeof parsed.defaultProfileId === 'string'
        ? parsed.defaultProfileId
        : typeof parsed.defaultProfile === 'string'
          ? parsed.defaultProfile
          : profiles[0]?.id,
    profiles
  }
}

export function serializeCodingRunConfig(config: CodingRunConfig): string {
  return `${JSON.stringify({ ...config, version: 1 }, null, 2)}\n`
}

export function expandCodingRunVariables(value: string, context: CodingRunVariableContext): string {
  return value.replace(VARIABLE_PATTERN, (_, key: string) => {
    switch (key) {
      case 'workspaceFolder':
        return context.workspaceFolder
      case 'file':
        return context.file || ''
      case 'fileBasename':
        return getFileBasename(context.file)
      case 'fileDirname':
        return getFileDirname(context.file)
      case 'selectedProfile':
        return context.selectedProfile || ''
      default:
        return ''
    }
  })
}

function quoteCommandPart(value: string): string {
  if (!value) {
    return '""'
  }
  if (/^[A-Za-z0-9_./:=@+-]+$/.test(value)) {
    return value
  }
  return `"${value.replace(/"/g, '\\"')}"`
}

export function buildCodingRunCommand(profile: CodingRunProfile, context: CodingRunVariableContext): string {
  const expandedCommand = expandCodingRunVariables(profile.command, context)
  const expandedArgs = (profile.args || []).map((arg) => expandCodingRunVariables(arg, context))
  return [quoteCommandPart(expandedCommand), ...expandedArgs.map(quoteCommandPart)].join(' ').trim()
}

export function getCodingRunConfigPath(workspaceRoot: string): string {
  return joinWorkspacePath(workspaceRoot, EASYIDEA_RUN_CONFIG_RELATIVE_PATH)
}

function getVscodeConfigPath(workspaceRoot: string, fileName: 'launch.json' | 'tasks.json'): string {
  return joinWorkspacePath(workspaceRoot, `.vscode/${fileName}`)
}

function safeParseJsoncRecord(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) {
    return null
  }
  try {
    const parsed = parseJsonc(raw) as unknown
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function createVscodeProfileId(prefix: string, name: string, index: number): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${prefix}-${slug || index + 1}`
}

function inferRunProfileType(command: string, hint?: string): CodingRunProfileType {
  const value = `${command} ${hint || ''}`.toLowerCase()
  if (value.includes('python') || value.includes('pytest')) return 'python'
  if (value.includes('node') || value.includes('npm') || value.includes('pnpm') || value.includes('yarn')) return 'node'
  if (value.includes('bun')) return 'node'
  if (value.includes('cargo') || value.includes('rustc')) return 'rust'
  if (hint === 'shell') return 'shell'
  return 'custom'
}

function getVscodeCommandOptions(value: Record<string, unknown>): {
  cwd?: string
  env?: Record<string, string>
} {
  const options = isRecord(value.options) ? value.options : {}
  return {
    cwd: typeof options.cwd === 'string' ? options.cwd : undefined,
    env: parseStringRecord(options.env)
  }
}

export function importVscodeRunConfig(tasksRaw?: string | null, launchRaw?: string | null): CodingRunConfig | null {
  const profiles: CodingRunProfile[] = []
  const tasksByLabel = new Map<string, CodingRunProfile>()
  const tasksConfig = safeParseJsoncRecord(tasksRaw)
  const launchConfig = safeParseJsoncRecord(launchRaw)

  if (Array.isArray(tasksConfig?.tasks)) {
    for (const [index, task] of tasksConfig.tasks.entries()) {
      if (!isRecord(task) || typeof task.command !== 'string') {
        continue
      }
      const label =
        typeof task.label === 'string' ? task.label : typeof task.name === 'string' ? task.name : task.command
      const options = getVscodeCommandOptions(task)
      const profile: CodingRunProfile = {
        id: createVscodeProfileId('vscode-task', label, index),
        name: label,
        type: inferRunProfileType(task.command, typeof task.type === 'string' ? task.type : undefined),
        command: task.command,
        args: parseStringArray(task.args),
        cwd: options.cwd || '${workspaceFolder}',
        env: options.env,
        shell: task.type !== 'process',
        source: 'vscode'
      }
      profiles.push(profile)
      tasksByLabel.set(label, profile)
    }
  }

  if (Array.isArray(launchConfig?.configurations)) {
    for (const [index, configuration] of launchConfig.configurations.entries()) {
      if (!isRecord(configuration) || configuration.request === 'attach') {
        continue
      }
      const name = typeof configuration.name === 'string' ? configuration.name : `VS Code Launch ${String(index + 1)}`
      const launchType = typeof configuration.type === 'string' ? configuration.type : undefined
      const runtimeExecutable =
        typeof configuration.runtimeExecutable === 'string' ? configuration.runtimeExecutable : undefined
      const program = typeof configuration.program === 'string' ? configuration.program : undefined
      const moduleName = typeof configuration.module === 'string' ? configuration.module : undefined
      const command =
        runtimeExecutable ||
        (launchType === 'python' ? 'python' : launchType === 'node' || launchType === 'pwa-node' ? 'node' : program)

      if (!command) {
        continue
      }

      const runtimeArgs = parseStringArray(configuration.runtimeArgs) || []
      const configurationArgs = parseStringArray(configuration.args) || []
      const args =
        command === program
          ? configurationArgs
          : [
              ...runtimeArgs,
              ...(launchType === 'python' && moduleName ? ['-m', moduleName] : program ? [program] : []),
              ...configurationArgs
            ]
      const env = parseStringRecord(configuration.env)
      const preLaunchTask =
        typeof configuration.preLaunchTask === 'string' ? tasksByLabel.get(configuration.preLaunchTask) : undefined

      profiles.push({
        id: createVscodeProfileId('vscode-launch', name, index),
        name,
        type: inferRunProfileType(command, launchType),
        command,
        args,
        cwd: typeof configuration.cwd === 'string' ? configuration.cwd : '${workspaceFolder}',
        env,
        shell: false,
        setupSteps: preLaunchTask
          ? [
              {
                id: `prelaunch-${preLaunchTask.id}`,
                label: `Pre-launch: ${preLaunchTask.name}`,
                command: preLaunchTask.command,
                args: preLaunchTask.args,
                requiresConfirmation: false
              }
            ]
          : undefined,
        source: 'vscode'
      })
    }
  }

  if (profiles.length === 0) {
    return null
  }

  return {
    version: 1,
    defaultProfileId: profiles[0]?.id,
    profiles
  }
}

export async function loadCodingRunConfig(
  projectId: string,
  projectDataPath: string,
  workspaceRoot: string
): Promise<CodingRunConfig | null> {
  try {
    const content = await CodingWorkspaceGateway.readFile(
      projectId,
      projectDataPath,
      getCodingRunConfigPath(workspaceRoot)
    )
    return parseCodingRunConfig(content)
  } catch {
    const [tasksRaw, launchRaw] = await Promise.all([
      CodingWorkspaceGateway.readFile(
        projectId,
        projectDataPath,
        getVscodeConfigPath(workspaceRoot, 'tasks.json')
      ).catch(() => null),
      CodingWorkspaceGateway.readFile(
        projectId,
        projectDataPath,
        getVscodeConfigPath(workspaceRoot, 'launch.json')
      ).catch(() => null)
    ])
    return importVscodeRunConfig(tasksRaw, launchRaw)
  }
}

export async function saveCodingRunConfig(
  projectId: string,
  projectDataPath: string,
  workspaceRoot: string,
  config: CodingRunConfig
): Promise<void> {
  const configPath = getCodingRunConfigPath(workspaceRoot)
  const configDir = configPath.replace(/\/[^/]+$/, '')
  await CodingWorkspaceGateway.mkdir(projectId, projectDataPath, configDir)
  await CodingWorkspaceGateway.writeFile(projectId, projectDataPath, configPath, serializeCodingRunConfig(config))
}

export function buildFileRunnerProfile(
  extension: CodingRunnerExtension,
  options: BuildFileRunnerProfileOptions = {}
): CodingRunProfile {
  const pythonCommand = options.pythonCommand?.trim() || 'python'
  const commandByExtension: Record<CodingRunnerExtension, Pick<CodingRunProfile, 'args' | 'command' | 'type'>> = {
    '.py': { type: 'python', command: pythonCommand, args: ['${file}'] },
    '.js': { type: 'node', command: 'node', args: ['${file}'] },
    '.ts': { type: 'node', command: 'npx', args: ['tsx', '${file}'] },
    '.sh': { type: 'shell', command: 'bash', args: ['${file}'] },
    '.ps1': { type: 'shell', command: 'powershell', args: ['-ExecutionPolicy', 'Bypass', '-File', '${file}'] }
  }
  const commandShape = commandByExtension[extension]
  return {
    id: `file-${extension.replace(/^\./, '')}`,
    name: `运行当前文件 (${extension})`,
    type: commandShape.type,
    command: commandShape.command,
    args: commandShape.args,
    cwd: '${workspaceFolder}',
    shell: true,
    source: 'fileRunner'
  }
}

export function buildFileRunnerProfiles(): CodingRunProfile[] {
  return SUPPORTED_CODING_RUNNER_EXTENSIONS.map((extension) => buildFileRunnerProfile(extension))
}

export function mergeCodingRunProfiles(
  base: CodingRunConfig | null,
  inferredProfiles: CodingRunProfile[]
): CodingRunConfig {
  const profilesById = new Map<string, CodingRunProfile>()
  for (const profile of base?.profiles || []) {
    profilesById.set(profile.id, profile)
  }
  for (const profile of inferredProfiles) {
    if (!profilesById.has(profile.id)) {
      profilesById.set(profile.id, profile)
    }
  }
  const profiles = Array.from(profilesById.values())
  return {
    version: 1,
    defaultProfileId: base?.defaultProfileId || inferredProfiles[0]?.id || profiles[0]?.id,
    profiles
  }
}
