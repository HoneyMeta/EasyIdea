/**
 * Installs the OpenVINO Model Server for the local OVMS provider (Windows on Intel CPUs only) into
 * ~/.easyidea/ovms. Run by the main process (IPC App_InstallOvmsBinary) without arguments.
 *
 * Layout afterwards, read by src/main/services/OvmsManager.ts:
 *   ~/.easyidea/ovms/ovms/ovms.exe         the server (from the official Windows package)
 *   ~/.easyidea/ovms/ovms/ovdnd.exe        a copy of ovms.exe used to download models
 *   ~/.easyidea/ovms/ovms/run.bat          setupvars.bat plus the server start line (REST port 8000)
 *   ~/.easyidea/ovms/ovms/models/config.json
 *   ~/.easyidea/ovms/patch/                per-model fixes from the extra package
 *
 * Exit codes: 0 installed, 101 not an Intel CPU, 102 not Windows, 103 a download failed, 104 unpacking
 * failed, 105 ovdnd.exe could not be created, 106 run.bat could not be written, 110 the previous
 * installation could not be removed, 100 unexpected error.
 */
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { discard, downloadWithPowerShell } = require('./download')

const BASE_PACKAGE_URL =
  'https://storage.openvinotoolkit.org/repositories/openvino_model_server/packages/2025.4.1/ovms_windows_python_on.zip'
const EXTRA_PACKAGE_URL = 'https://gitcode.com/gcw_ggDjjkY3/kjfile/releases/download/download/ovms_25.4_ex.zip'

const easyIdeaHome = path.join(os.homedir(), '.easyidea')
const ovmsHome = path.join(easyIdeaHome, 'ovms')
const serverDir = path.join(ovmsHome, 'ovms')

const RUN_BAT_TAIL = [
  '',
  'del %USERPROFILE%\\.easyidea\\ovms_log.log',
  'ovms.exe --config_path models/config.json --rest_port 8000 --log_level DEBUG --log_path %USERPROFILE%\\.easyidea\\ovms_log.log',
  ''
].join('\r\n')
const EMPTY_MODEL_CONFIG = '{"mediapipe_config_list":[],"model_config_list":[]}'

/** The CPU name from WMI ('' when it cannot be read, e.g. without PowerShell). */
function cpuName() {
  try {
    const script = 'Get-CimInstance -ClassName Win32_Processor | Select-Object Name, DeviceID | ConvertTo-Json'
    const parsed = JSON.parse(execFileSync('powershell', ['-Command', script]).toString())
    return (Array.isArray(parsed) ? parsed[0] : parsed)?.Name || ''
  } catch (error) {
    console.error(`Could not read the CPU name: ${error.message}`)
    return ''
  }
}

function removePreviousInstall() {
  console.log(`Removing any previous installation in ${ovmsHome}`)
  if (!fs.existsSync(ovmsHome)) return 0
  try {
    fs.rmSync(ovmsHome, { recursive: true })
    return 0
  } catch (error) {
    console.warn(`Could not remove the previous installation: ${error.message}`)
    return 110
  }
}

/** Downloads a zip with PowerShell and unpacks it into ~/.easyidea/ovms. Returns 0, 103 or 104. */
async function fetchAndUnpack(label, url, zipName) {
  const archive = path.join(os.tmpdir(), zipName)
  try {
    console.log(`Downloading OVMS ${label} Package from ${url} to ${archive}...`)
    await downloadWithPowerShell(url, archive)
  } catch (error) {
    console.error(`Download OVMS ${label} failed: ${error.message}`)
    discard(archive)
    return 103
  }
  try {
    fs.mkdirSync(ovmsHome, { recursive: true })
    console.log(`Extracting OVMS ${label} to ${ovmsHome}...`)
    execFileSync('tar', ['-xf', archive, '-C', ovmsHome], { stdio: 'inherit' })
    discard(archive)
    return 0
  } catch (error) {
    console.error(`Error installing OVMS ${label}: ${error.message}`)
    discard(archive)
    return 104
  }
}

/** The official server package plus what EasyIdea adds around it (ovdnd.exe, run.bat, an empty model list). */
async function installBase() {
  const unpacked = await fetchAndUnpack('Base', BASE_PACKAGE_URL, 'ovms.zip')
  if (unpacked !== 0) return unpacked

  try {
    fs.copyFileSync(path.join(serverDir, 'ovms.exe'), path.join(serverDir, 'ovdnd.exe'))
  } catch (error) {
    console.error(`Could not create ovdnd.exe: ${error.message}`)
    return 105
  }
  const runBat = path.join(serverDir, 'run.bat')
  try {
    fs.copyFileSync(path.join(serverDir, 'setupvars.bat'), runBat)
    fs.appendFileSync(runBat, RUN_BAT_TAIL)
    console.log(`Created run.bat at: ${runBat}`)
  } catch (error) {
    console.error(`Could not write run.bat: ${error.message}`)
    return 106
  }
  const modelConfig = path.join(serverDir, 'models', 'config.json')
  fs.mkdirSync(path.dirname(modelConfig), { recursive: true })
  fs.writeFileSync(modelConfig, EMPTY_MODEL_CONFIG)
  console.log(`Created config file: ${modelConfig}`)
  return 0
}

/** The extra package: model patches, plus server files under patch/ovms that replace the official ones. */
async function installExtra() {
  const unpacked = await fetchAndUnpack('Extra', EXTRA_PACKAGE_URL, 'ovms_ex.zip')
  if (unpacked !== 0) return unpacked

  const serverPatch = path.join(ovmsHome, 'patch', 'ovms')
  try {
    for (const file of fs.readdirSync(serverPatch)) {
      fs.copyFileSync(path.join(serverPatch, file), path.join(serverDir, file))
      console.log(`  patched ${file}`)
    }
  } catch (error) {
    console.error(`Server patch not applied: ${error.message}`)
  }
  return 0
}

async function installOvms() {
  const name = cpuName()
  console.log(`Detected platform: ${os.platform()}, CPU: ${name}`)
  if (!name.toLowerCase().includes('intel')) {
    console.error(`OVMS needs an Intel CPU; found "${name}"`)
    return 101
  }
  if (os.platform() !== 'win32') {
    console.error('OVMS can only be installed on Windows')
    return 102
  }

  const cleaned = removePreviousInstall()
  if (cleaned !== 0) return cleaned

  const base = await installBase()
  if (base !== 0) {
    console.error(`OVMS Base installation failed with code: ${base}`)
    removePreviousInstall()
    return base
  }
  const extra = await installExtra()
  if (extra !== 0) console.error(`OVMS Extra installation failed with code: ${extra}`)
  return extra
}

installOvms()
  .then((code) => {
    console[code === 0 ? 'log' : 'error'](code === 0 ? 'OVMS is installed' : `OVMS installer exits with ${code}`)
    process.exit(code)
  })
  .catch((error) => {
    console.error('OVMS installer crashed:', error)
    process.exit(100)
  })
