/**
 * Shared by install-uv.js and install-bun.js: the folder EasyIdea keeps managed command-line tools in
 * (~/.easyidea/bin, see HOME_EASYIDEA_DIR in packages/shared/config/constant.ts), musl detection and the
 * way an installer reports its result through the exit code.
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const BIN_DIR = path.join(os.homedir(), '.easyidea', 'bin')

/** Alpine is the musl-based distribution EasyIdea users run; everything else is treated as glibc. */
function onAlpineLinux() {
  if (process.platform !== 'linux') return false
  try {
    return fs.readFileSync('/etc/os-release', 'utf8').toLowerCase().includes('alpine')
  } catch {
    return false
  }
}

/** After a failed install, removes the bin folder if it is empty. Returns false when the folder cannot be checked. */
function removeBinDirIfEmpty() {
  try {
    if (fs.readdirSync(BIN_DIR).length === 0) {
      fs.rmSync(BIN_DIR, { recursive: true })
      console.log(`${BIN_DIR} was empty and has been removed`)
    }
    return true
  } catch (error) {
    console.warn(`Could not check ${BIN_DIR} after the failure: ${error.message}`)
    return false
  }
}

/** Runs an installer that resolves with an exit code; an exception exits with 100. */
function runInstaller(tool, install) {
  install()
    .then((code) => {
      if (code !== 0) console.error(`${tool} installer exits with ${code}`)
      process.exit(code)
    })
    .catch((error) => {
      console.error(`${tool} installer crashed:`, error)
      process.exit(100)
    })
}

module.exports = { BIN_DIR, onAlpineLinux, removeBinDirIfEmpty, runInstaller }
