/**
 * electron-builder `beforePack` hook: everything that has to be in place before the app folder for one
 * platform/arch is assembled.
 *
 * 1. Cross builds: install the target's prebuilt native packages (pnpm only installs the host's).
 * 2. Windows hosts: let node-pty rebuild without the Spectre-mitigated MSVC libraries.
 * 3. Stage extra resources: the Remote IDE bundle (opt-in), the Python runtime and lxml for DOCX
 *    validation (Windows/macOS), ripgrep, and the combined third-party licence file.
 * 4. Narrow the packaged file list: workspace leftovers, and native prebuilds of other platforms/archs.
 */
const { Arch } = require('electron-builder')
const { execSync, spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const YAML = require('yaml')

const { preparePythonRuntime } = require('./prepare-python-runtime')
const { prepareRipgrep } = require('./prepare-ripgrep')

const ROOT = path.join(__dirname, '..')
const BUILD_DIR = path.join(ROOT, 'build')

/** electron-builder's platform names -> Node's `process.platform` values. */
const NODE_PLATFORM = { mac: 'darwin', windows: 'win32', linux: 'linux', linuxmusl: 'linuxmusl' }

/** Workspace output folders that must never end up in the package (also listed in electron-builder.yml). */
const WORKSPACE_LEFTOVERS = ['outputs', 'server', 'playwright-report', 'test-results', 'officeParserTemp'].flatMap(
  (dir) => [`!${dir}`, `!${dir}/**`]
)

// The lxml wheel used on macOS; the same version as on Windows (scripts/ensure-lxml-windows.mjs).
const LXML_VERSION = '6.0.2'
const LXML_STAGE_DIR = path.join(BUILD_DIR, 'docx-python-packages')

function resolveTarget(context) {
  return {
    platform: NODE_PLATFORM[context.packager.platform.name],
    arch: context.arch === Arch.arm64 ? 'arm64' : 'x64'
  }
}

// ---------------------------------------------------------------------------------------------
// 1. Native prebuilds of the target

/**
 * The per-platform prebuilt packages (sharp, libvips, libsql ...): the optionalDependencies of package.json
 * whose name carries a platform. Each one only belongs in a package for its own platform and arch.
 */
function nativePrebuildPackages() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'))
  return Object.keys(manifest.optionalDependencies ?? {}).filter((name) => /darwin|linux|win32/.test(name))
}

/** `!node_modules/<pkg>/**` for every prebuild that is not for the target platform and arch. */
function foreignPrebuildFilters({ platform, arch }) {
  return nativePrebuildPackages()
    .filter((name) => !(name.includes(platform) && name.includes(arch)))
    .map((name) => `!node_modules/${name}/**`)
}

/**
 * pnpm installs optional platform packages only for the platforms listed under supportedArchitectures in
 * pnpm-workspace.yaml. For a cross build the target is added there for one `pnpm install`; the file is put
 * back afterwards whatever happens.
 */
function installTargetPrebuilds({ platform, arch }) {
  if (platform === process.platform && arch === process.arch) {
    console.log(`[before-pack] Target ${platform}/${arch} is this machine; no extra install needed`)
    return
  }
  const workspaceFile = path.join(ROOT, 'pnpm-workspace.yaml')
  const original = fs.readFileSync(workspaceFile, 'utf-8')
  const workspace = YAML.parse(original)
  const supported = workspace.supportedArchitectures
  for (const [list, value] of [
    [supported.os, platform],
    [supported.cpu, arch]
  ]) {
    if (!list.includes(value)) list.push(value)
  }
  const widened = YAML.stringify(workspace)
  console.log(`[before-pack] Installing prebuilt packages for ${platform}/${arch} with:\n${widened}`)
  fs.writeFileSync(workspaceFile, widened)
  try {
    execSync('pnpm install', { stdio: 'inherit' })
  } finally {
    fs.writeFileSync(workspaceFile, original)
  }
}

// ---------------------------------------------------------------------------------------------
// 2. node-pty on Windows build machines

/** The gyp blocks that make MSVC link node-pty against the Spectre-mitigated libraries. */
const SPECTRE_BLOCK =
  /\r?\n\s*'msvs_configuration_attributes':\s*\{\r?\n\s*'SpectreMitigation':\s*'Spectre'\r?\n\s*\},/g

/** Windows hosts: removes SPECTRE_BLOCK from node-pty's gyp files, so a rebuild works without those libraries. */
function relaxNodePtySpectreRequirement() {
  if (process.platform !== 'win32') return
  let ptyDir
  try {
    ptyDir = path.dirname(require.resolve('node-pty/package.json', { paths: [ROOT] }))
  } catch (error) {
    console.warn(
      `[before-pack] node-pty package not found, skipping Spectre build compatibility patch: ${error.message}`
    )
    return
  }
  let changed = 0
  for (const gypFile of ['binding.gyp', path.join('deps', 'winpty', 'src', 'winpty.gyp')]) {
    const file = path.join(ptyDir, gypFile)
    if (!fs.existsSync(file)) {
      console.warn(`[before-pack] node-pty gyp file missing, skipping: ${gypFile}`)
      continue
    }
    const text = fs.readFileSync(file, 'utf8')
    const relaxed = text.replace(SPECTRE_BLOCK, '')
    if (relaxed === text) continue
    fs.writeFileSync(file, relaxed, 'utf8')
    changed += 1
  }
  if (changed > 0) console.log(`[before-pack] Patched node-pty Spectre rebuild requirement in ${changed} file(s)`)
}

// ---------------------------------------------------------------------------------------------
// 3. Extra resources

const folderResource = (from, to) => ({ from, to, filter: ['**/*'] })

/** Windows hosts: the code-server bundle for remote coding, built by prepare-remote-code-server.ps1. */
function stageRemoteIde() {
  if (process.platform !== 'win32') return null
  const script = path.join(__dirname, 'prepare-remote-code-server.ps1')
  if (!fs.existsSync(script)) return null

  const outputDir = path.join(BUILD_DIR, 'remote-ide-artifact')
  fs.rmSync(outputDir, { recursive: true, force: true })
  fs.mkdirSync(outputDir, { recursive: true })
  const result = spawnSync(
    process.platform === 'win32' ? 'pwsh.exe' : 'pwsh',
    ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-OutputDir', outputDir],
    { cwd: ROOT, stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1' } }
  )
  if (result.status !== 0) {
    throw new Error(`prepare-remote-code-server.ps1 failed with exit code ${result.status ?? 'unknown'}`)
  }
  return outputDir
}

/**
 * Windows: lxml from build/mineru-runtime/python-packages. A folder without it (a fresh clone) first gets
 * the pinned wheel from ensure-lxml-windows.mjs; when that fails the package is built without lxml.
 */
async function stageLxmlForWindows(arch) {
  try {
    const ensure = await import(pathToFileURL(path.join(__dirname, 'ensure-lxml-windows.mjs')).href)
    await ensure.ensureWindowsLxml({ arch })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.warn(`[before-pack] Could not fetch lxml for win32/${arch}: ${reason}`)
  }
  return stageLxmlFromMineruBundle()
}

/** Copies lxml (package, its .libs folder and dist-info) from the Windows MinerU runtime bundle. */
function stageLxmlFromMineruBundle() {
  const source = path.join(BUILD_DIR, 'mineru-runtime', 'python-packages')
  if (!fs.existsSync(source)) {
    console.warn('[before-pack] build/mineru-runtime/python-packages is missing; DOCX offline validation requires lxml')
    return null
  }
  const parts = fs
    .readdirSync(source)
    .filter((name) => name === 'lxml' || name === 'lxml.libs' || /^lxml-.+\.dist-info$/.test(name))
  if (!parts.includes('lxml')) {
    console.warn('[before-pack] build/mineru-runtime/python-packages/lxml is missing; DOCX offline validation may fail')
    return null
  }
  fs.rmSync(LXML_STAGE_DIR, { force: true, recursive: true })
  fs.mkdirSync(LXML_STAGE_DIR, { recursive: true })
  for (const part of parts) {
    fs.cpSync(path.join(source, part), path.join(LXML_STAGE_DIR, part), { recursive: true })
  }
  return LXML_STAGE_DIR
}

/**
 * macOS: downloads the lxml wheel for the bundled CPython 3.13 and the target arch from a PyPI mirror (pip
 * verifies the index hashes; wheels are cached in build/docx-python-wheels) and unpacks it.
 */
function stageLxmlWheelForMac(arch) {
  const platformTag = arch === 'arm64' ? 'macosx_10_13_universal2' : 'macosx_10_13_x86_64'
  const cacheDir = path.join(BUILD_DIR, 'docx-python-wheels', `darwin-${arch}`)
  const cachedWheel = () =>
    fs.existsSync(cacheDir)
      ? fs
          .readdirSync(cacheDir)
          .find((name) => name.startsWith(`lxml-${LXML_VERSION}-`) && name.endsWith(`-${platformTag}.whl`))
      : undefined

  if (!cachedWheel()) {
    fs.mkdirSync(cacheDir, { recursive: true })
    const index = process.env.EASYIDEA_PYPI_INDEX_URL || 'https://pypi.tuna.tsinghua.edu.cn/simple'
    const pipArgs = ['download', `lxml==${LXML_VERSION}`, '--no-deps', '--only-binary=:all:', '--implementation', 'cp']
    pipArgs.push('--python-version', '3.13', '--abi', 'cp313', '--platform', platformTag, '-d', cacheDir, '-i', index)
    const download = spawnSync('python3', ['-m', 'pip', ...pipArgs], { stdio: 'inherit' })
    if (download.status !== 0) {
      console.warn(
        `[before-pack] Could not download lxml ${LXML_VERSION} for darwin/${arch}; DOCX offline validation will fail`
      )
      return null
    }
  }
  const wheel = cachedWheel()
  if (!wheel) {
    console.warn(
      `[before-pack] lxml wheel for darwin/${arch} not found in ${cacheDir}; DOCX offline validation will fail`
    )
    return null
  }
  fs.rmSync(LXML_STAGE_DIR, { force: true, recursive: true })
  fs.mkdirSync(LXML_STAGE_DIR, { recursive: true })
  const unzip = spawnSync('python3', ['-m', 'zipfile', '-e', path.join(cacheDir, wheel), LXML_STAGE_DIR], {
    stdio: 'inherit'
  })
  if (unzip.status !== 0 || !fs.existsSync(path.join(LXML_STAGE_DIR, 'lxml'))) {
    console.warn(`[before-pack] Could not unpack ${wheel}; DOCX offline validation will fail`)
    return null
  }
  return LXML_STAGE_DIR
}

async function collectExtraResources({ platform, arch }, configured) {
  const resources = Array.isArray(configured) ? [...configured] : []

  if (process.env.EASYIDEA_EMBED_REMOTE_IDE_ARTIFACT === '1') {
    try {
      const remoteIde = stageRemoteIde()
      if (remoteIde) resources.push(folderResource(remoteIde, 'remote-ide'))
    } catch (error) {
      if (process.env.CI === 'true' || process.env.EASYIDEA_STRICT_REMOTE_IDE_ARTIFACT === '1') throw error
      const reason = error instanceof Error ? error.message : String(error)
      console.warn(`[before-pack] Remote IDE artifact unavailable, continuing with runtime fallback: ${reason}`)
    }
  } else if (platform === 'win32') {
    console.log('[before-pack] Skipping bundled Remote IDE artifact; runtime will use on-demand download fallback')
  }

  if (platform === 'win32' || platform === 'darwin') {
    resources.push(folderResource(await preparePythonRuntime({ platform, arch }), 'python'))
    const lxml = platform === 'darwin' ? stageLxmlWheelForMac(arch) : await stageLxmlForWindows(arch)
    if (lxml) resources.push(folderResource(lxml, 'python-packages'))
  }

  // ripgrep runs as a child process (file search, the filesystem MCP server, AI sessions), so it ships as a
  // real file under <resources>/ripgrep rather than inside the asar.
  if (platform === 'win32' || platform === 'darwin' || platform === 'linux') {
    resources.push(folderResource(await prepareRipgrep({ platform, arch }), 'ripgrep'))
  }

  // electron-builder drops the packages' own LICENSE/NOTICE files; <resources>/THIRD_PARTY_LICENSES.txt
  // carries them instead.
  const licenses = await import(pathToFileURL(path.join(__dirname, 'generate-third-party-licenses.mjs')).href)
  resources.push({ from: licenses.generateThirdPartyLicenses(), to: 'THIRD_PARTY_LICENSES.txt' })
  return resources
}

// ---------------------------------------------------------------------------------------------
// 4. Packaged files

/** The `files` list of electron-builder.yml plus the target-specific exclusions, without duplicates. */
function packagedFileFilters(target) {
  const builderConfig = YAML.parse(fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf-8'))
  const filters = [...builderConfig.files]
  for (const filter of [...WORKSPACE_LEFTOVERS, ...foreignPrebuildFilters(target)]) {
    if (!filters.includes(filter)) filters.push(filter)
  }
  return filters
}

async function beforePack(context) {
  const target = resolveTarget(context)
  installTargetPrebuilds(target)
  relaxNodePtySpectreRequirement()
  context.packager.config.extraResources = await collectExtraResources(target, context.packager.config.extraResources)
  context.packager.config.files[0].filter = packagedFileFilters(target)
}

module.exports = { default: beforePack, foreignPrebuildFilters, nativePrebuildPackages, packagedFileFilters }
