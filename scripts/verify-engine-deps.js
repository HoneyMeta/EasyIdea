/**
 * Fails the build when a package that the OpenCode engine needs at runtime is missing from app.asar.
 *
 * electron-builder copies dependencies but not peer dependencies, while pnpm installs peers for
 * development. A peer the engine imports unconditionally (e.g. `redis` for @effect/platform-node)
 * then works in `pnpm dev` and crashes the packaged app on first use. This walks the dependency
 * graph from @opencode/sdk inside the archive, resolving like Node, and reports required and
 * non-optional peer dependencies that cannot be found.
 */
const fs = require('fs')
const path = require('path')

// Present in the graph but never loaded at runtime by EasyIdea's use of the engine.
const IGNORED = new Set([
  'node-addon-api', // build-time headers of @parcel/watcher (prebuilt binary is used)
  '@ai-sdk/provider-utils' // peer of gitlab-ai-provider (GitLab models are not offered)
])

function loadAsar() {
  // pnpm doesn't hoist electron-builder's own dependencies: go through electron-builder → app-builder-lib.
  const builderDir = path.dirname(require.resolve('electron-builder/package.json'))
  const libDir = path.dirname(require.resolve('app-builder-lib/package.json', { paths: [builderDir] }))
  return require(require.resolve('@electron/asar', { paths: [libDir] }))
}

function verifyEngineDependencies(asarPath, rootPackage = '@opencode/sdk') {
  const asar = loadAsar()
  const unpackedRoot = `${asarPath}.unpacked`
  const files = new Set(asar.listPackage(asarPath).map((file) => file.replace(/\\/g, '/')))
  const exists = (file) => files.has(file) || fs.existsSync(path.join(unpackedRoot, file))
  const readJson = (file) => {
    const rel = file.replace(/^\//, '')
    try {
      return JSON.parse(asar.extractFile(asarPath, rel.split('/').join(path.sep)).toString('utf8'))
    } catch {
      try {
        return JSON.parse(fs.readFileSync(path.join(unpackedRoot, rel), 'utf8'))
      } catch {
        return null
      }
    }
  }
  const resolvePackage = (fromDir, name) => {
    let dir = fromDir
    while (true) {
      const candidate = `${dir}/node_modules/${name}/package.json`.replace(/\/+/g, '/')
      if (exists(candidate)) return candidate
      if (dir === '' || dir === '/') return null
      dir = dir.slice(0, dir.lastIndexOf('/'))
    }
  }

  const start = resolvePackage('', rootPackage)
  if (!start) throw new Error(`[verify-engine-deps] ${rootPackage} is not in ${asarPath}`)
  const seen = new Set()
  const missing = new Map()
  const queue = [start]
  while (queue.length) {
    const manifestPath = queue.shift()
    if (seen.has(manifestPath)) continue
    seen.add(manifestPath)
    const manifest = readJson(manifestPath)
    if (!manifest) continue
    const dir = manifestPath.slice(0, -'/package.json'.length)
    const optionalPeers = new Set(
      Object.entries(manifest.peerDependenciesMeta || {})
        .filter(([, meta]) => meta && meta.optional)
        .map(([name]) => name)
    )
    const required = [
      ...Object.keys(manifest.dependencies || {}),
      ...Object.keys(manifest.peerDependencies || {}).filter((name) => !optionalPeers.has(name))
    ]
    for (const name of new Set(required)) {
      const found = resolvePackage(dir, name)
      if (found) queue.push(found)
      else if (!IGNORED.has(name)) {
        if (!missing.has(name)) missing.set(name, new Set())
        missing.get(name).add(manifest.name)
      }
    }
    for (const name of Object.keys(manifest.optionalDependencies || {})) {
      const found = resolvePackage(dir, name)
      if (found) queue.push(found)
    }
  }
  if (missing.size) {
    const list = [...missing].map(([name, from]) => `${name} (needed by ${[...from].join(', ')})`).join('\n  ')
    throw new Error(
      `[verify-engine-deps] app.asar is missing packages the OpenCode engine loads at runtime:\n  ${list}\n` +
        'Add them to "dependencies" in package.json (peer dependencies are not packaged by electron-builder).'
    )
  }
  console.log(`[verify-engine-deps] OpenCode engine dependencies complete (${seen.size} packages)`)
}

module.exports = { verifyEngineDependencies }

if (require.main === module) {
  verifyEngineDependencies(process.argv[2])
}
