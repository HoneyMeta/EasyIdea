/**
 * Windows code signing for electron-builder (`win.signtoolOptions.sign`), called once per file to sign.
 *
 * Signing only happens when WIN_SIGN is set. It then uses signtool with a certificate whose private key sits
 * in a hardware token / CSP: EASYIDEA_CERT_PATH (the .cer file), EASYIDEA_CERT_CSP (the provider name) and
 * EASYIDEA_CERT_KEY (the key container). Missing settings fail the build rather than ship unsigned files.
 */
const { execFileSync } = require('child_process')

const TIMESTAMP_URL = 'http://timestamp.comodoca.com'

/** signtool arguments for one file: RFC 3161 timestamp, SHA-256 file and timestamp digests, verbose output. */
function signtoolArgs(file, { certificate, provider, keyContainer }) {
  return ['sign', '/tr', TIMESTAMP_URL, '/td', 'sha256', '/fd', 'sha256', '/v']
    .concat(['/f', certificate, '/csp', provider, '/k', keyContainer])
    .concat([file])
}

function signingSettings(env) {
  const settings = {
    certificate: env.EASYIDEA_CERT_PATH,
    keyContainer: env.EASYIDEA_CERT_KEY,
    provider: env.EASYIDEA_CERT_CSP
  }
  if (!settings.certificate || !settings.keyContainer || !settings.provider) {
    throw new Error('EASYIDEA_CERT_PATH, EASYIDEA_CERT_KEY or EASYIDEA_CERT_CSP is not set')
  }
  return settings
}

async function sign(configuration) {
  const file = configuration.path
  if (!process.env.WIN_SIGN || !file) return
  try {
    const args = signtoolArgs(file, signingSettings(process.env))
    console.log(`[win-sign] Signing ${file}`)
    execFileSync('signtool', args, { stdio: 'inherit' })
    console.log('[win-sign] Signed')
  } catch (error) {
    console.error('[win-sign] Signing failed:', error)
    throw error
  }
}

module.exports = { default: sign, signtoolArgs }
