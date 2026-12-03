/**
 * Local OpenVINO Model Server (Settings → Providers → OVMS), Windows with an Intel CPU only.
 *
 * The bundle is unpacked into ~/.easyidea/ovms/ovms by the install script: ovms.exe (the server),
 * ovdnd.exe (model downloader), run.bat and models/config.json. Optional per-model fixes live in
 * ~/.easyidea/ovms/patch/<name>/ and are copied over a model whose id contains <name>.
 */
import { exec } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import { isWin } from '@main/constant'
import { execPwshCommand } from '@main/utils/pwsh'
import { getCpuName } from '@main/utils/system'
import { HOME_EASYIDEA_DIR } from '@shared/config/constant'
import * as fs from 'fs-extra'
import * as path from 'path'

const log = loggerService.withContext('OvmsManager')
const run = promisify(exec)

export const isOvmsSupported = isWin && getCpuName().toLowerCase().includes('intel')

type Outcome = { success: boolean; message?: string }
const done = (message?: string): Outcome => (message === undefined ? { success: true } : { success: true, message })
const refused = (message: string): Outcome => ({ success: false, message })
type ModelEntry = { name: string; base_path: string }
type ModelsConfig = { mediapipe_config_list?: ModelEntry[]; model_config_list?: unknown[] }
type PsProcess = { Id: number; Path: string | null }

/** Names the image-generation picker recognises. */
const IMAGE_MODEL_PREFIXES = ['sd', 'stable-diffusion', 'stable diffusion', 'flux']
const KILL_WAIT_MS = 5000
const KILL_POLL_MS = 300

const ovmsHome = () => path.join(homedir(), HOME_EASYIDEA_DIR, 'ovms')
const serverDir = () => path.join(ovmsHome(), 'ovms')
const configFile = () => path.join(serverDir(), 'models', 'config.json')

/** Run PowerShell and read its ConvertTo-Json output, which is empty, one object, or a list. */
async function psList<T>(command: string): Promise<T[]> {
  const { stdout } = await execPwshCommand(command)
  const text = stdout.trim()
  if (!text) return []
  const parsed = JSON.parse(text)
  return Array.isArray(parsed) ? parsed : [parsed]
}

const processesNamed = (name: string) =>
  psList<PsProcess>(
    `Get-Process -Name "${name}" -ErrorAction SilentlyContinue | Select-Object Id, Path | ConvertTo-Json`
  )

const isRunning = async (pid: number) =>
  (await psList(`Get-Process -Id ${pid} -ErrorAction SilentlyContinue | Select-Object Id | ConvertTo-Json`)).length > 0

/** Kill `pid` after its whole subtree, then wait (up to 5 s) for it to disappear. */
async function killProcessTree(pid: number): Promise<Outcome> {
  try {
    if (!(await isRunning(pid))) {
      log.info(`Process with PID ${pid} is not running`)
      return done(`Process with PID ${pid} is not running`)
    }

    const children = await psList<{ ProcessId: number }>(
      `Get-WmiObject -Class Win32_Process | Where-Object { $_.ParentProcessId -eq ${pid} } | Select-Object ProcessId | ConvertTo-Json`
    )
    log.info(
      children.length
        ? `Found ${children.length} child processes for PID ${pid}`
        : `No child processes found for PID ${pid}`
    )
    for (const child of children) {
      log.info(`Terminating child process PID: ${child.ProcessId}`)
      await killProcessTree(child.ProcessId)
    }

    await execPwshCommand(`Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`)
    log.info(`Terminated process with PID: ${pid}`)

    for (const deadline = Date.now() + KILL_WAIT_MS; Date.now() < deadline; ) {
      if (!(await isRunning(pid))) {
        log.info(`Process with PID ${pid} has disappeared`)
        return done(`Process ${pid} and all child processes terminated successfully`)
      }
      await new Promise((resolve) => setTimeout(resolve, KILL_POLL_MS))
    }
    log.warn(`Process with PID ${pid} did not disappear within timeout`)
    return refused(`Process ${pid} did not disappear within 5 seconds`)
  } catch (error) {
    log.error(`Failed to terminate process ${pid}:`, error as Error)
    return refused(`Failed to terminate process ${pid}`)
  }
}

/** models/config.json, or null (with a warning) when it or its model list is missing. */
async function readModelsConfig(): Promise<Required<Pick<ModelsConfig, 'mediapipe_config_list'>> | null> {
  const file = configFile()
  if (!(await fs.pathExists(file))) {
    log.warn(`Config file does not exist: ${file}`)
    return null
  }
  const config: ModelsConfig = await fs.readJson(file)
  if (!config.mediapipe_config_list) {
    log.warn('No mediapipe_config_list found in config')
    return null
  }
  return { mediapipe_config_list: config.mediapipe_config_list }
}

/** Copy the files of the first patch folder whose name occurs in the model id. */
async function applyModelPatches(modelDir: string): Promise<boolean> {
  const patchRoot = path.join(ovmsHome(), 'patch')
  if (!(await fs.pathExists(patchRoot))) return true

  const modelId = path.basename(modelDir).toLowerCase()
  for (const patch of await fs.readdir(patchRoot)) {
    const patchDir = path.join(patchRoot, patch)
    if (!fs.lstatSync(patchDir).isDirectory() || !modelId.includes(patch.toLowerCase())) continue
    try {
      for (const file of await fs.readdir(patchDir)) {
        await fs.copyFile(path.join(patchDir, file), path.join(modelDir, file))
      }
    } catch (error) {
      log.error(`Failed to copy files from ${patchDir} to ${modelDir}: ${error}`)
      return false
    }
    log.info(`Applied patchs for model ${path.basename(modelDir)}`)
    return true
  }
  return true
}

class OvmsManager {
  /** The server process found by initializeOvms(). */
  private server: { pid: number; path: string; workingDirectory: string } | null = null

  constructor() {
    if (!isOvmsSupported) throw new Error('OVMS Manager is only supported on Windows platform with Intel CPU.')
  }

  async getOvmsStatus(): Promise<'not-installed' | 'not-running' | 'running'> {
    const exe = path.join(serverDir(), 'ovms.exe')
    try {
      if (!(await fs.pathExists(exe))) {
        log.info(`OVMS executable not found at: ${exe}`)
        return 'not-installed'
      }
      const running = (await processesNamed('ovms')).length > 0
      log.info(running ? 'OVMS process is running' : 'OVMS process not running')
      return running ? 'running' : 'not-running'
    } catch (error) {
      log.info(`Failed to check OVMS status: ${error}`)
      return 'not-running'
    }
  }

  /** Remember the running server process; false when there is none. */
  async initializeOvms(): Promise<boolean> {
    const [first] = await processesNamed('ovms')
    if (!first) {
      log.error('Command to find OVMS process returned no output')
      return false
    }
    this.server = { pid: first.Id, path: first.Path ?? '', workingDirectory: path.dirname(first.Path ?? '') }
    log.debug(`OVMS server found: pid ${this.server.pid}`)
    return true
  }

  /** Start run.bat in the background, creating an empty models/config.json first if needed. */
  async runOvms(): Promise<Outcome> {
    const dir = serverDir()
    const launcher = path.join(dir, 'run.bat')
    try {
      const file = configFile()
      if (!(await fs.pathExists(file))) {
        log.info(`Config file does not exist, creating: ${file}`)
        await fs.ensureDir(path.dirname(file))
        await fs.writeJson(file, { mediapipe_config_list: [], model_config_list: [] }, { spaces: 2 })
      }
      if (!(await fs.pathExists(launcher))) {
        log.error(`run.bat not found at: ${launcher}`)
        return refused('run.bat not found')
      }

      log.info(`Starting OVMS with run.bat: ${launcher}`)
      exec(`"${launcher}"`, { cwd: dir }, (error) => error && log.error(`Error running run.bat: ${error}`))
      return done()
    } catch (error) {
      log.error(`Failed to run OVMS: ${error}`)
      return refused('Failed to run OVMS')
    }
  }

  async stopOvms(): Promise<Outcome> {
    try {
      await execPwshCommand(
        "Get-WmiObject Win32_Process | Where-Object { $_.CommandLine -like 'ovms.exe*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
      )
      this.server = null
      log.info('OVMS process stopped successfully')
      return done('OVMS process stopped successfully')
    } catch (error) {
      log.error(`Failed to stop OVMS process: ${error}`)
      return refused('Failed to stop OVMS process')
    }
  }

  /**
   * Download `modelId` with ovdnd.exe (from `modelSource`, an HF endpoint such as hf-mirror, when
   * given), register it in models/config.json and apply any matching patch.
   */
  async addModel(
    modelName: string,
    modelId: string,
    modelSource: string,
    task: string = 'text_generation'
  ): Promise<Outcome> {
    log.info(`Adding model: ${modelName} with ID: ${modelId}, Source: ${modelSource}, Task: ${task}`)
    const dir = serverDir()
    const modelDir = path.join(dir, 'models', modelId)

    if (await fs.pathExists(modelDir)) {
      log.error(`Model with ID ${modelId} already exists`)
      return refused('Model ID already exists!')
    }

    const pythonDir = path.join(dir, 'python')
    const command = [
      `"${path.join(dir, 'ovdnd.exe')}"`,
      '--pull',
      `--model_repository_path "${dir}/models"`,
      `--source_model "${modelId}"`,
      `--model_name "${modelName}"`,
      '--target_device GPU',
      `--task ${task}`,
      '--overwrite_models'
    ].join(' ')
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      OVMS_DIR: dir,
      PYTHONHOME: pythonDir,
      PATH: `${process.env.PATH};${dir};${pythonDir}`,
      ...(modelSource ? { HF_ENDPOINT: modelSource } : {})
    }

    try {
      log.info(`Running command: ${command} from ${modelSource}`)
      const { stdout } = await run(command, { env, cwd: dir })
      log.info('Model download completed')
      log.debug(`Command output: ${stdout}`)
    } catch (error) {
      if (await fs.pathExists(modelDir)) {
        log.info(`Removing failed model directory: ${modelDir}`)
        await fs.remove(modelDir)
      }
      log.error(`Failed to add model: ${error}`)
      return {
        success: false,
        message: `Download model ${modelId} failed, please check following items and try it again:<p>- the model id</p><p>- network connection and proxy</p>`
      }
    }

    if (!(await this.registerModel(modelName, modelId))) {
      log.error('Failed to update model config')
      return refused('Failed to update model config')
    }
    if (!(await applyModelPatches(modelDir))) {
      log.error('Failed to apply model patchs')
      return refused('Failed to apply model patchs')
    }
    log.info(`Model ${modelName} added successfully with ID ${modelId}`)
    return done()
  }

  /** Cancel a running download by killing every ovdnd.exe tree (without waiting for them). */
  async stopAddModel(): Promise<Outcome> {
    try {
      const downloads = await processesNamed('ovdnd')
      if (downloads.length === 0) {
        log.info('ovdnd process is not running')
        return done('Model download process is not running')
      }
      for (const download of downloads) void killProcessTree(download.Id)
      log.info('Model download process stopped successfully')
      return done('Model download process stopped successfully')
    } catch (error) {
      log.error(`Failed to stop model download process: ${error}`)
      return refused('Failed to stop model download process')
    }
  }

  /** The image generation models in models/config.json. */
  async getModels(): Promise<ModelEntry[]> {
    try {
      const config = await readModelsConfig()
      if (!config) return []
      const images = config.mediapipe_config_list.filter((entry) => {
        const name = entry.name.toLowerCase()
        return IMAGE_MODEL_PREFIXES.some((prefix) => name.startsWith(prefix))
      })
      log.info(`Found ${images.length} image generation models`)
      return images
    } catch (error) {
      log.error(`Failed to get models: ${error}`)
      return []
    }
  }

  /** Add or replace (by base_path) the model's entry in models/config.json. */
  private async registerModel(modelName: string, modelId: string): Promise<boolean> {
    const file = configFile()
    try {
      await fs.ensureDir(path.dirname(file))
      const config: ModelsConfig = (await fs.pathExists(file)) ? await fs.readJson(file) : { mediapipe_config_list: [] }
      const list = (config.mediapipe_config_list ??= [])
      const entry: ModelEntry = { name: modelName, base_path: modelId }
      const index = list.findIndex((existing) => existing.base_path === modelId)
      if (index >= 0) list[index] = entry
      else list.push(entry)
      log.info(`${index >= 0 ? 'Updated existing' : 'Added new'} model config: ${modelName}`)

      await fs.writeJson(file, config, { spaces: 2 })
      log.info(`Config file updated: ${file}`)
      return true
    } catch (error) {
      log.error(`Failed to update model config: ${error}`)
      return false
    }
  }
}

export const ovmsManager = isOvmsSupported ? new OvmsManager() : undefined
