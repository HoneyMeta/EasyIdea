/**
 * Download helpers for the install scripts in this folder. They run in a child process started by the main
 * process (Electron as plain Node), so only Node built-ins are available besides node-stream-zip.
 */
const { execFileSync } = require('child_process')
const fs = require('fs')
const https = require('https')
const path = require('path')

const USER_AGENT = 'EasyIdea/2.x'
const REDIRECT_LIMIT = 8
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308])

/** Removes a half-written file; a file that is not there (or cannot be removed) is not an error. */
function discard(file) {
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file)
  } catch {
    // nothing left to do
  }
}

/** One GET; resolves with the response once the status line is in. */
function request(url, idleTimeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' } }, resolve)
    req.on('error', reject)
    if (idleTimeoutMs) {
      req.setTimeout(idleTimeoutMs, () =>
        req.destroy(new Error(`Download failed: no data for ${idleTimeoutMs} ms from ${url}`))
      )
    }
  })
}

/** Streams a 200 response into `destination`; a failure on either side removes the partial file. */
function saveBody(response, destination) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destination)
    const fail = (error) => {
      out.destroy()
      discard(destination)
      reject(error)
    }
    response.on('error', fail)
    out.on('error', fail)
    out.on('finish', () => out.close((error) => (error ? fail(error) : resolve())))
    response.pipe(out)
  })
}

/**
 * Downloads an https URL to `destination`, following up to eight redirects and creating the parent folder.
 * `options.idleTimeoutMs` aborts a connection that sends nothing for that long (no limit by default).
 */
async function downloadWithRedirects(url, destination, options = {}) {
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  let current = url
  for (let redirects = options.redirectCount || 0; ; redirects++) {
    if (redirects > REDIRECT_LIMIT) throw new Error(`Download failed: too many redirects for ${current}`)
    const response = await request(current, options.idleTimeoutMs)
    const status = response.statusCode || 0
    if (REDIRECT_CODES.has(status)) {
      response.resume()
      const location = response.headers.location
      if (!location) throw new Error(`Download failed: redirect location missing for ${current}`)
      current = new URL(location, current).toString()
      continue
    }
    if (status !== 200) {
      response.resume()
      throw new Error(`Download failed: ${status} ${response.statusMessage || 'Unknown Error'}`)
    }
    return saveBody(response, destination)
  }
}

/** A PowerShell single-quoted string literal. */
const psQuote = (text) => `'${String(text).replace(/'/g, "''")}'`

/**
 * Windows only: downloads with PowerShell's Invoke-WebRequest, which uses the system proxy settings and
 * sometimes gets through where Node's https does not. Resolves true once the file exists.
 */
async function downloadWithPowerShell(url, destination) {
  if (process.platform !== 'win32') throw new Error('PowerShell download is only supported on Windows')
  try {
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    const script = [
      "$ProgressPreference = 'SilentlyContinue'",
      `Invoke-WebRequest -UseBasicParsing ${psQuote(url)} -Headers @{'User-Agent'='${USER_AGENT}'} -OutFile ${psQuote(destination)}`
    ].join('; ')
    console.log(`PowerShell: fetching ${url}`)
    execFileSync('powershell', ['-Command', script], { stdio: 'inherit' })
  } catch (error) {
    throw new Error(`PowerShell download failed: ${error.message}`)
  }
  if (!fs.existsSync(destination)) throw new Error('Download failed: File not found after download')
  console.log(`Saved ${destination}`)
  return true
}

/**
 * Tries each URL in turn until one downloads; with `viaPowerShell`, a failed direct download is retried
 * through PowerShell on Windows before moving on. Resolves with the URL that worked.
 */
async function downloadFirstAvailable(urls, destination, { viaPowerShell = false } = {}) {
  let lastError = null
  for (const url of urls) {
    discard(destination)
    try {
      console.log(`Downloading ${url}`)
      await downloadWithRedirects(url, destination)
      return url
    } catch (error) {
      lastError = error
      console.warn(`Direct download failed: ${error.message}`)
    }
    if (!viaPowerShell || process.platform !== 'win32') continue
    discard(destination)
    try {
      await downloadWithPowerShell(url, destination)
      return url
    } catch (error) {
      console.warn(`PowerShell download failed: ${error.message}`)
      lastError = new Error(`${lastError.message}; ${error.message}`)
    }
  }
  throw lastError || new Error('No download URL succeeded')
}

module.exports = { discard, downloadFirstAvailable, downloadWithPowerShell, downloadWithRedirects }
