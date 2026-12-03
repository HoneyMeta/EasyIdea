/**
 * electron-builder `artifactBuildCompleted` hook, called once per finished artifact (installer, zip, dmg ...).
 *
 * - Artifact names must not contain spaces (the update feed and the download links use them as they are),
 *   so spaces become dashes and electron-builder is told the new path.
 * - macOS DMGs built on a Mac are mounted and checked for the Electron Framework binary. electron-builder has
 *   produced DMGs without it; such a DMG is rebuilt with hdiutil from the packaged .app and checked again.
 *   When the build environment cannot mount disk images at all (sandboxed shells), a valid checksum is
 *   accepted with a warning.
 */
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const TAG = '[artifact build completed]'
const MISSING_FRAMEWORK = 'macOS DMG is missing Electron Framework'

/** hdiutil errors that mean "this environment cannot mount images", not "this image is broken". */
const CANNOT_MOUNT_HINTS = [
  'Cannot start hdiejectd because app is sandboxed',
  'unable to set up framework server',
  '设备未配置'
]

class CannotMountError extends Error {}

const hdiutil = (args, options) => execFileSync('hdiutil', args, options)

/** Mounts the DMG read-only and returns its mount point (the last /Volumes/... path hdiutil prints). */
function mount(dmgPath) {
  try {
    const output = hdiutil(['attach', '-nobrowse', '-readonly', dmgPath], { encoding: 'utf8' })
    const mountPoint = output
      .match(/\/Volumes\/.+/g)
      ?.at(-1)
      ?.trim()
    if (!mountPoint) throw new Error(`Unable to find mount point from hdiutil output: ${output}`)
    return mountPoint
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || error)
    if (!CANNOT_MOUNT_HINTS.some((hint) => detail.includes(hint))) throw error
    try {
      hdiutil(['verify', dmgPath], { stdio: 'ignore' })
    } catch {
      throw error
    }
    throw new CannotMountError(
      `${TAG} macOS DMG checksum is valid, but this environment cannot mount it: ${detail.trim()}`
    )
  }
}

function assertFrameworkInside(dmgPath, productFilename) {
  const mountPoint = mount(dmgPath)
  try {
    const framework = path.join(
      mountPoint,
      `${productFilename}.app`,
      'Contents',
      'Frameworks',
      'Electron Framework.framework'
    )
    const required = [
      path.join(framework, 'Electron Framework'),
      path.join(framework, 'Versions', 'A', 'Electron Framework')
    ]
    const missing = required.filter((file) => !fs.existsSync(file))
    if (missing.length > 0) throw new Error(`${TAG} ${MISSING_FRAMEWORK}: ${missing.join(', ')}`)
  } finally {
    hdiutil(['detach', mountPoint], { stdio: 'ignore' })
  }
}

/** The packaged .app next to the DMG: mac-arm64/, mac/, the output folder itself, then any other sub-folder. */
function findPackagedApp(outputDir, productFilename) {
  const appName = `${productFilename}.app`
  const preferred = ['mac-arm64', 'mac', ''].map((dir) => path.join(outputDir, dir, appName))
  const others = fs
    .readdirSync(outputDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(outputDir, entry.name, appName))
  return [...preferred, ...others].find((candidate) => fs.existsSync(candidate)) ?? null
}

/** "EasyIdea-2.0.46-arm64.dmg" -> volume "EasyIdea 2.0.46-arm64", as electron-builder names it. */
function volumeName(dmgPath, productFilename) {
  const base = path.basename(dmgPath, '.dmg')
  const prefix = `${productFilename}-`
  return base.startsWith(prefix) ? `${productFilename} ${base.slice(prefix.length)}` : base
}

/** Replaces a DMG with one made from the packaged .app; the broken original is kept as *.electron-builder-broken.dmg. */
function rebuildDmg(dmgPath, productFilename) {
  const app = findPackagedApp(path.dirname(dmgPath), productFilename)
  if (!app) throw new Error(`${TAG} unable to find packaged ${productFilename}.app beside ${dmgPath}`)

  const { dir, name, ext } = path.parse(dmgPath)
  const brokenCopy = path.join(dir, `${name}.electron-builder-broken${ext}`)
  const rebuilt = path.join(dir, `${name}.rebuilt.dmg`)
  for (const leftover of [brokenCopy, rebuilt]) fs.rmSync(leftover, { force: true })
  fs.renameSync(dmgPath, brokenCopy)
  try {
    const createArgs = ['create', '-volname', volumeName(dmgPath, productFilename), '-srcfolder', app]
    hdiutil([...createArgs, '-ov', '-format', 'UDZO', rebuilt], { stdio: 'inherit' })
    fs.renameSync(rebuilt, dmgPath)
  } catch (error) {
    fs.rmSync(rebuilt, { force: true })
    if (!fs.existsSync(dmgPath) && fs.existsSync(brokenCopy)) fs.renameSync(brokenCopy, dmgPath)
    throw error
  }
  console.warn(`${TAG} rebuilt macOS DMG from ${app}; broken builder output saved to ${brokenCopy}`)
}

function checkMacDmg(file, productFilename) {
  if (process.platform !== 'darwin' || path.extname(file) !== '.dmg') return
  try {
    assertFrameworkInside(file, productFilename)
  } catch (error) {
    if (error instanceof CannotMountError) {
      console.warn(error.message)
      return
    }
    if (!String(error.message || error).includes(MISSING_FRAMEWORK)) throw error
    rebuildDmg(file, productFilename)
    assertFrameworkInside(file, productFilename)
  }
}

function artifactBuildCompleted(buildResult) {
  try {
    console.log(`${TAG} checking artifact name...`)
    if (buildResult.file.includes(' ')) {
      const dashed = buildResult.file.replace(/ /g, '-')
      fs.renameSync(buildResult.file, dashed)
      console.log(`${TAG} renamed ${buildResult.file} to ${dashed}`)
      buildResult.file = dashed
    }
    checkMacDmg(buildResult.file, buildResult.packager?.appInfo?.productFilename ?? 'EasyIdea')
  } catch (error) {
    console.error('Error handling completed artifact:', error)
    throw error
  }
}

module.exports = { default: artifactBuildCompleted }
