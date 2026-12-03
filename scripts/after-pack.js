/**
 * electron-builder `afterPack` hook: runs on the assembled app folder of one platform/arch, before signing
 * and before the installers are made.
 *
 * - Removes native binaries for other platforms/archs from app.asar.unpacked (macOS: several packages;
 *   Windows: onnxruntime-node, which ships every platform, about 200 MB unpacked).
 * - Fails the build when app.asar lacks a package the OpenCode engine or opencode-mem loads at runtime.
 * - Makes node-pty's spawn-helper executable (non-Windows build hosts).
 * - macOS: fails when the Electron Framework binary is missing from the .app.
 * - Windows: drops Electron's and Chromium's licence files from the install folder (the notices ship in
 *   THIRD_PARTY_LICENSES.txt).
 */
const fs = require('fs')
const path = require('path')

const { verifyEngineDependencies } = require('./verify-engine-deps')

/** electron-builder's Arch enum values that matter here. */
const ARCH_BY_ENUM = { 1: 'x64', 3: 'arm64' }

function targetArch(context) {
  const named = ARCH_BY_ENUM[context.arch] ?? String(context.arch)
  if (named === 'arm64' || named === 'x64') return named
  return context.appOutDir.includes('mac-arm64') ? 'arm64' : 'x64'
}

const appBundle = (context) => path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)

function resourcesDirOf(context, platform) {
  return platform === 'mac'
    ? path.join(appBundle(context), 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')
}

/** Deletes the sub-folders of `dir` whose names are not in `keep` (files stay). Returns how many went. */
function keepOnlySubfolders(dir, keep) {
  if (!fs.existsSync(dir)) return 0
  let removed = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || keep.includes(entry.name)) continue
    fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true })
    removed += 1
  }
  return removed
}

/** macOS: the platform folders each native package keeps for `arch`. */
function macKeepRules(arch) {
  return [
    ['onnxruntime-node/bin/napi-v6', ['darwin']],
    ['onnxruntime-node/bin/napi-v6/darwin', [arch]],
    ['usearch/prebuilds', ['darwin-arm64+x64']],
    ['node-pty/prebuilds', [`darwin-${arch}`]],
    ['@img', ['colour', `sharp-darwin-${arch}`, `sharp-libvips-darwin-${arch}`]],
    ['font-list/libs', ['darwin']],
    ['usearch/numkong/javascript', [`@numkong-darwin-${arch}`]]
  ]
}

function pruneForeignBinaries(resourcesDir, platform, arch) {
  const unpacked = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules')
  if (platform === 'mac') {
    if (!fs.existsSync(unpacked)) return
    let removed = 0
    for (const [dir, keep] of macKeepRules(arch)) removed += keepOnlySubfolders(path.join(unpacked, dir), keep)
    if (removed > 0) {
      console.log(`[after-pack] Pruned app.asar.unpacked for darwin/${arch}: removed ${removed} platform dir(s)`)
    }
  } else if (platform === 'windows') {
    const napi = path.join(unpacked, 'onnxruntime-node', 'bin', 'napi-v6')
    const removed = keepOnlySubfolders(napi, ['win32']) + keepOnlySubfolders(path.join(napi, 'win32'), [arch])
    if (removed > 0) {
      console.log(`[after-pack] Pruned onnxruntime-node binaries for other platforms: removed ${removed} dir(s)`)
    }
  }
}

/** Every node-pty prebuilds folder under app.asar.unpacked: the hoisted copy and the ones in .pnpm. */
function nodePtyPrebuildDirs(appOutDir) {
  const dirs = []
  for (const resources of [path.join(appOutDir, 'resources'), path.join(appOutDir, 'Contents', 'Resources')]) {
    const nodeModules = path.join(resources, 'app.asar.unpacked', 'node_modules')
    dirs.push(path.join(nodeModules, 'node-pty', 'prebuilds'))
    const store = path.join(nodeModules, '.pnpm')
    if (!fs.existsSync(store)) continue
    for (const entry of fs.readdirSync(store, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('node-pty@')) {
        dirs.push(path.join(store, entry.name, 'node_modules', 'node-pty', 'prebuilds'))
      }
    }
  }
  return dirs
}

/** node-pty starts shells through `spawn-helper`, which must keep its execute bit (not needed on Windows hosts). */
function makeSpawnHelpersExecutable(appOutDir) {
  if (process.platform === 'win32') return
  for (const dir of nodePtyPrebuildDirs(appOutDir)) {
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const helper = path.join(dir, entry.name, 'spawn-helper')
      if (entry.isDirectory() && fs.existsSync(helper)) fs.chmodSync(helper, 0o755)
    }
  }
}

function assertElectronFramework(appPath) {
  const framework = path.join(appPath, 'Contents', 'Frameworks', 'Electron Framework.framework')
  const required = [
    path.join(framework, 'Electron Framework'),
    path.join(framework, 'Versions', 'A', 'Electron Framework')
  ]
  const missing = required.filter((file) => !fs.existsSync(file))
  if (missing.length > 0) throw new Error(`[after-pack] macOS app is missing Electron Framework: ${missing.join(', ')}`)
}

async function afterPack(context) {
  const platform = context.packager.platform.name
  const arch = targetArch(context)
  const resourcesDir = resourcesDirOf(context, platform)

  pruneForeignBinaries(resourcesDir, platform, arch)
  const asar = path.join(resourcesDir, 'app.asar')
  verifyEngineDependencies(asar)
  verifyEngineDependencies(asar, 'opencode-mem')
  makeSpawnHelpersExecutable(context.appOutDir)

  if (platform === 'mac') assertElectronFramework(appBundle(context))
  if (platform === 'windows') {
    for (const notice of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
      fs.rmSync(path.join(context.appOutDir, notice), { force: true })
    }
  }
}

module.exports = { default: afterPack }
