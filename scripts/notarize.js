/**
 * electron-builder `afterSign` hook: submits the signed macOS app to Apple's notary service.
 *
 * Credentials come from the environment (or .env), first match wins:
 *   APPLE_KEYCHAIN_PROFILE [+ APPLE_KEYCHAIN]          a notarytool keychain profile
 *   APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER  an App Store Connect API key
 *   APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
 * Without any of them notarization is skipped (local test builds).
 */
require('dotenv').config()
const { notarize } = require('@electron/notarize')

function notaryCredentials(env) {
  if (env.APPLE_KEYCHAIN_PROFILE) {
    const keychain = env.APPLE_KEYCHAIN ? { keychain: env.APPLE_KEYCHAIN } : {}
    return { strategy: 'keychain-profile', options: { keychainProfile: env.APPLE_KEYCHAIN_PROFILE, ...keychain } }
  }
  if (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) {
    const options = {
      appleApiKey: env.APPLE_API_KEY,
      appleApiKeyId: env.APPLE_API_KEY_ID,
      appleApiIssuer: env.APPLE_API_ISSUER
    }
    return { strategy: 'api-key', options }
  }
  if (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) {
    const options = {
      appleId: env.APPLE_ID,
      appleIdPassword: env.APPLE_APP_SPECIFIC_PASSWORD,
      teamId: env.APPLE_TEAM_ID
    }
    return { strategy: 'apple-id', options }
  }
  return null
}

async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const credentials = notaryCredentials(process.env)
  if (!credentials) {
    console.log('  • Skipping notarization: no Apple notarization credentials configured')
    return
  }
  const appPath = `${context.appOutDir}/${context.packager.appInfo.productFilename}.app`
  await notarize({ appPath, ...credentials.options })
  console.log(`  • Notarization credentials: ${credentials.strategy}`)
  console.log(`  • Notarized ${appPath}`)
}

module.exports = { default: afterSign, notaryCredentials }
