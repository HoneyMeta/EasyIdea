const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { spawnSync } = require('child_process')

const { downloadWithRedirects } = require('../resources/scripts/download')

const PYTHON_VERSION = '3.13.12'
const PYTHON_STANDALONE_RELEASE = '20260203'
const PYTHON_STANDALONE_GITHUB_BASE = 'https://github.com/astral-sh/python-build-standalone/releases/download'
const PYTHON_STAGE_ROOT = path.join(__dirname, '..', 'build', 'python-runtime')
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
/**
 * Licences of the libraries built into CPython (OpenSSL, libffi, SQLite, expat, mpdecimal, ...), shipped next
 * to the runtime archive as `licenses/`. The macOS install_only archive has only CPython's own LICENSE.txt,
 * and the LICENSE.txt of python.org's Windows embeddable package lacks expat and mpdecimal, so both get this
 * folder: the python-build-standalone release's licence files, kept in third_party/ (see the README there).
 */
const PYTHON_STANDALONE_LICENSES_DIR = path.join(
  __dirname,
  '..',
  'third_party',
  'python-build-standalone',
  PYTHON_STANDALONE_RELEASE,
  'licenses'
)

/**
 * SHA-256 of the pinned macOS archives, from the release's SHA256SUMS. The archive is fetched from
 * mirrors and GitHub proxies (GitHub itself is often unreachable from China), which can serve truncated
 * files with a 200 status, so every download is checked against these.
 */
const PYTHON_STANDALONE_SHA256 = {
  'aarch64-apple-darwin': '740b063ae2ddb79da346ca9e3fca0181c32732456bcddb0437bdc0f661362f37',
  'x86_64-apple-darwin': '1daac91f096e86d8817aca0660e4d0e390f5aaa7e01f594531128b6444f03830'
}

/**
 * Where to fetch a pinned python-build-standalone asset, in order. Mirrors such as NJU keep only
 * recent releases, so the pinned one may be gone there; GitHub (direct or proxied) always has it.
 */
function pythonStandaloneUrls(archiveName) {
  const file = `${PYTHON_STANDALONE_RELEASE}/${encodeURIComponent(archiveName)}`
  const github = `${PYTHON_STANDALONE_GITHUB_BASE}/${file}`
  return [
    process.env.EASYIDEA_PYTHON_STANDALONE_MIRROR_BASE &&
      `${process.env.EASYIDEA_PYTHON_STANDALONE_MIRROR_BASE.replace(/\/+$/, '')}/${file}`,
    `https://mirror.nju.edu.cn/github-release/astral-sh/python-build-standalone/${file}`,
    `https://gh-proxy.com/${github}`,
    `https://ghfast.top/${github}`,
    github
  ].filter(Boolean)
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

/** Download the first source that yields a file with the expected hash; returns the URL used. */
async function downloadVerified(urls, destinationPath, expectedSha256) {
  const partPath = `${destinationPath}.part`
  const failures = []
  for (const url of urls) {
    try {
      fs.rmSync(partPath, { force: true })
      await downloadWithRedirects(url, partPath, { idleTimeoutMs: DOWNLOAD_IDLE_TIMEOUT_MS })
      const actual = sha256File(partPath)
      if (expectedSha256 && actual !== expectedSha256) {
        throw new Error(`SHA-256 mismatch (got ${actual}, ${fs.statSync(partPath).size} bytes)`)
      }
      fs.renameSync(partPath, destinationPath)
      return url
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failures.push(`${url}: ${message}`)
      console.warn(`[prepare-python-runtime] ${url} failed: ${message}`)
    } finally {
      fs.rmSync(partPath, { force: true })
    }
  }
  throw new Error(
    `Could not download ${path.basename(destinationPath)} from any source. Set EASYIDEA_PYTHON_STANDALONE_MIRROR_BASE ` +
      `to a mirror that has release ${PYTHON_STANDALONE_RELEASE}, or put the file at ${destinationPath}.\n` +
      failures.join('\n')
  )
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options
  })

  if (result.error) {
    throw result.error
  }

  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `${command} exited with ${result.status}`).trim())
  }

  return result.stdout || ''
}

function pruneStageDir(targetDir, keepNames) {
  if (!fs.existsSync(targetDir)) {
    return
  }

  for (const entry of fs.readdirSync(targetDir)) {
    if (keepNames.has(entry)) {
      continue
    }

    fs.rmSync(path.join(targetDir, entry), { recursive: true, force: true })
  }
}

function detectDeveloperIdIdentity() {
  if (process.env.CSC_NAME && /Developer ID Application:/i.test(process.env.CSC_NAME)) {
    return process.env.CSC_NAME
  }

  // Same switch as electron-builder: an unsigned (test) build leaves the Python archive unsigned too.
  if (process.platform !== 'darwin' || process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false') {
    return null
  }

  try {
    const output = run('security', ['find-identity', '-v', '-p', 'codesigning'])
    for (const line of output.split(/\r?\n/)) {
      const match = line.match(/"([^"]*Developer ID Application:[^"]*)"/i)
      if (match) {
        return match[1]
      }
    }

    return null
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[prepare-python-runtime] Failed to detect Developer ID identity: ${message}`)
    return null
  }
}

function walkFiles(rootDir) {
  const entries = []

  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = path.join(rootDir, entry.name)
    if (entry.isDirectory()) {
      entries.push(...walkFiles(fullPath))
      continue
    }

    if (entry.isFile()) {
      entries.push(fullPath)
    }
  }

  return entries
}

function isMachOFile(filePath) {
  try {
    return /Mach-O/i.test(run('file', ['-b', filePath]).trim())
  } catch {
    return false
  }
}

function shouldEnableRuntime(filePath) {
  const baseName = path.basename(filePath)
  if (baseName.endsWith('.dylib') || baseName.endsWith('.so')) {
    return false
  }

  return /python(?:\d+(?:\.\d+)*)?(?:-config)?$/.test(baseName)
}

function signMacFile(filePath, identity) {
  const args = ['--force', '--sign', identity, '--timestamp']
  if (shouldEnableRuntime(filePath)) {
    args.push('--options', 'runtime')
  }
  args.push(filePath)

  try {
    run('codesign', args)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (
      !/timestamp service is not available/i.test(message) ||
      process.env.EASYIDEA_PYTHON_RUNTIME_ALLOW_UNSIGNED_TIMESTAMP_FALLBACK !== '1'
    ) {
      throw error
    }

    console.warn(
      `[prepare-python-runtime] Apple timestamp service unavailable while signing ${filePath}; retrying without timestamp`
    )
    run(
      'codesign',
      args.filter((arg) => arg !== '--timestamp')
    )
  }
}

function signMacPythonArchive(archivePath) {
  if (process.platform !== 'darwin') {
    return
  }

  const identity = detectDeveloperIdIdentity()
  if (!identity) {
    console.warn(
      '[prepare-python-runtime] Developer ID Application identity not found; skipping Python archive re-signing'
    )
    return
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'easyidea-python-runtime-'))
  const extractDir = path.join(tempRoot, 'extract')
  const repackedArchivePath = path.join(tempRoot, path.basename(archivePath))

  try {
    ensureDir(extractDir)
    run('tar', ['-xzf', archivePath, '-C', extractDir])

    const signableFiles = walkFiles(extractDir)
      .filter(isMachOFile)
      .sort((left, right) => right.length - left.length)

    for (const filePath of signableFiles) {
      signMacFile(filePath, identity)
    }

    const topLevelEntries = fs.readdirSync(extractDir)
    if (topLevelEntries.length === 0) {
      throw new Error(`Extracted Python archive is empty: ${archivePath}`)
    }

    run('tar', ['-czf', repackedArchivePath, '-C', extractDir, ...topLevelEntries])
    fs.copyFileSync(repackedArchivePath, archivePath)
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
}

function resolveWindowsBundle(arch) {
  const archiveName =
    arch === 'arm64' ? `python-${PYTHON_VERSION}-embed-arm64.zip` : `python-${PYTHON_VERSION}-embed-amd64.zip`
  return {
    archiveKind: 'zip',
    archiveName,
    archiveUrl: `https://www.python.org/ftp/python/${PYTHON_VERSION}/${archiveName}`,
    entryPath: 'python.exe',
    runtimeRoot: '.',
    licensesDir: PYTHON_STANDALONE_LICENSES_DIR
  }
}

function resolveMacBundle(arch) {
  const target = arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
  const archiveName = `cpython-${PYTHON_VERSION}+${PYTHON_STANDALONE_RELEASE}-${target}-install_only.tar.gz`
  const archiveUrls = pythonStandaloneUrls(archiveName)
  return {
    archiveKind: 'tar.gz',
    archiveName,
    archiveUrl: archiveUrls[0],
    archiveUrls,
    sha256: PYTHON_STANDALONE_SHA256[target],
    entryPath: path.join('python', 'bin', 'python3'),
    runtimeRoot: 'python',
    licensesDir: PYTHON_STANDALONE_LICENSES_DIR
  }
}

/** Copies the runtime's licence folder, when the bundle needs one, to `<stage dir>/licenses`. */
function stageRuntimeLicenses(bundle, targetDir) {
  if (!bundle.licensesDir) return
  if (!fs.existsSync(bundle.licensesDir)) {
    throw new Error(`Python runtime licences missing: ${bundle.licensesDir}`)
  }
  fs.cpSync(bundle.licensesDir, path.join(targetDir, 'licenses'), { recursive: true })
}

async function resolveBundle(platform, arch) {
  if (platform === 'win32') {
    return resolveWindowsBundle(arch)
  }

  if (platform === 'darwin') {
    return resolveMacBundle(arch)
  }

  throw new Error(`Bundled Python is only supported for win32/darwin, received ${platform}`)
}

async function preparePythonRuntime({ platform, arch }) {
  const targetDir = path.join(PYTHON_STAGE_ROOT, `${platform}-${arch}`)
  ensureDir(targetDir)

  const bundle = await resolveBundle(platform, arch)
  pruneStageDir(targetDir, new Set([bundle.archiveName, 'manifest.json']))

  const archivePath = path.join(targetDir, bundle.archiveName)

  if (!fs.existsSync(archivePath)) {
    if (bundle.archiveUrls) {
      bundle.archiveUrl = await downloadVerified(bundle.archiveUrls, archivePath, bundle.sha256)
    } else {
      await downloadWithRedirects(bundle.archiveUrl, archivePath)
    }
  }

  if (platform === 'darwin' && bundle.archiveKind === 'tar.gz') {
    signMacPythonArchive(archivePath)
  }

  stageRuntimeLicenses(bundle, targetDir)

  const manifest = {
    version: PYTHON_VERSION,
    platform,
    arch,
    archiveName: bundle.archiveName,
    archiveKind: bundle.archiveKind,
    archiveUrl: bundle.archiveUrl,
    entryPath: bundle.entryPath,
    runtimeRoot: bundle.runtimeRoot,
    preparedAt: new Date().toISOString()
  }

  fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  return targetDir
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const platform = args[args.indexOf('--platform') + 1]
  const arch = args[args.indexOf('--arch') + 1]

  preparePythonRuntime({ platform, arch })
    .then((targetDir) => {
      process.stdout.write(`${targetDir}\n`)
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`)
      process.exit(1)
    })
}

module.exports = {
  PYTHON_VERSION,
  PYTHON_STANDALONE_RELEASE,
  PYTHON_STANDALONE_LICENSES_DIR,
  preparePythonRuntime,
  stageRuntimeLicenses
}
