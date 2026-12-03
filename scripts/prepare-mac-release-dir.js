#!/usr/bin/env node

const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const repoRoot = path.resolve(__dirname, '..')

function printHelp() {
  console.log(`Usage: node scripts/prepare-mac-release-dir.js [options]

Options:
  --version <version>       Version to collect. Defaults to package.json version.
  --output <release-dir>    Output release directory. Defaults to dist-mac-release-{version}.
  --arm64-dir <dir>         arm64 builder output. Defaults to dist-arm64-release.
  --x64-dir <dir>           x64 builder output. Defaults to dist-x64-release.
  --help                    Show this help message`)
}

function readOption(argv, name) {
  const inlinePrefix = `--${name}=`
  const inline = argv.find((arg) => arg.startsWith(inlinePrefix))
  if (inline) return inline.slice(inlinePrefix.length)

  const index = argv.indexOf(`--${name}`)
  if (index >= 0) return argv[index + 1]
  return null
}

function parseArgs(argv) {
  if (argv.includes('--help')) {
    printHelp()
    process.exit(0)
  }

  const version = readOption(argv, 'version') || require(path.join(repoRoot, 'package.json')).version
  return {
    version,
    output: path.resolve(repoRoot, readOption(argv, 'output') || `dist-mac-release-${version}`),
    arm64Dir: path.resolve(repoRoot, readOption(argv, 'arm64-dir') || 'dist-arm64-release'),
    x64Dir: path.resolve(repoRoot, readOption(argv, 'x64-dir') || 'dist-x64-release')
  }
}

function copyRequiredFile(from, to) {
  if (!fs.existsSync(from)) {
    throw new Error(`Missing required mac release artifact: ${from}`)
  }

  fs.copyFileSync(from, to)
}

function copyArchArtifacts({ version, arch, sourceDir, outputDir }) {
  const prefix = `EasyIdea-${version}-${arch}`
  copyRequiredFile(path.join(sourceDir, `${prefix}.dmg`), path.join(outputDir, `${prefix}.dmg`))
  copyRequiredFile(path.join(sourceDir, `${prefix}.zip`), path.join(outputDir, `${prefix}.zip`))
  copyRequiredFile(path.join(sourceDir, `${prefix}.zip.blockmap`), path.join(outputDir, `${prefix}.zip.blockmap`))
  copyRequiredFile(path.join(sourceDir, 'latest-mac.yml'), path.join(outputDir, `latest-mac-${arch}.yml`))
}

function runNodeScript(script, args) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, script), ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: 'pipe'
  })

  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.status !== 0) {
    throw new Error(`${script} failed with exit code ${result.status ?? 'unknown'}`)
  }
}

function listOutputFiles(outputDir) {
  return fs
    .readdirSync(outputDir)
    .filter((name) => fs.statSync(path.join(outputDir, name)).isFile())
    .sort()
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  fs.mkdirSync(options.output, { recursive: true })

  copyArchArtifacts({
    version: options.version,
    arch: 'arm64',
    sourceDir: options.arm64Dir,
    outputDir: options.output
  })
  copyArchArtifacts({
    version: options.version,
    arch: 'x64',
    sourceDir: options.x64Dir,
    outputDir: options.output
  })

  runNodeScript('scripts/merge-mac-update-yml.js', ['--dir', options.output])

  console.log(`Prepared mac release directory: ${options.output}`)
  for (const file of listOutputFiles(options.output)) {
    console.log(`- ${file}`)
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
