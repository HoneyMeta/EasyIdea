require('dotenv').config()
const { execFileSync } = require('child_process')

function run(command, args) {
  try {
    return {
      ok: true,
      output: execFileSync(command, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      }).trim()
    }
  } catch (error) {
    return {
      ok: false,
      output: String(error.stderr || error.stdout || error.message || '').trim()
    }
  }
}

function hasAll(names) {
  return names.every((name) => !!process.env[name])
}

function detectNotarizationStrategy() {
  if (process.env.APPLE_KEYCHAIN_PROFILE) {
    return 'keychain-profile'
  }

  if (hasAll(['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'])) {
    return 'api-key'
  }

  if (hasAll(['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'])) {
    return 'apple-id'
  }

  return null
}

function main() {
  const issues = []
  const notes = []

  if (process.platform !== 'darwin') {
    issues.push('This release check must run on macOS.')
  }

  const identities = run('security', ['find-identity', '-v', '-p', 'codesigning'])
  const identityOutput = identities.output
  const hasDeveloperIdIdentity = /Developer ID Application:/i.test(identityOutput)
  const hasAppleDistributionIdentity = /Apple Distribution:/i.test(identityOutput)
  const hasCscLink = hasAll(['CSC_LINK', 'CSC_KEY_PASSWORD'])

  if (!identities.ok) {
    issues.push('Unable to list code signing identities from Keychain.')
  } else if (!hasDeveloperIdIdentity && !hasCscLink) {
    issues.push(
      'Developer ID Application signing is not configured. Install a Developer ID Application certificate or set CSC_LINK + CSC_KEY_PASSWORD.'
    )
  }

  if (hasAppleDistributionIdentity && !hasDeveloperIdIdentity && !hasCscLink) {
    notes.push(
      'Apple Distribution was found, but website distribution still requires Developer ID Application signing.'
    )
  }

  const notarytool = run('xcrun', ['--find', 'notarytool'])
  if (!notarytool.ok) {
    issues.push('xcrun notarytool is unavailable. Install Xcode Command Line Tools or Xcode 14+.')
  }

  const notarizationStrategy = detectNotarizationStrategy()
  if (!notarizationStrategy) {
    issues.push(
      'No notarization credentials configured. Set APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID, or APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER, or APPLE_KEYCHAIN_PROFILE.'
    )
  }

  if (hasDeveloperIdIdentity) {
    notes.push('Developer ID Application identity detected in Keychain.')
  }

  if (hasCscLink) {
    notes.push('CSC_LINK + CSC_KEY_PASSWORD are configured for certificate import.')
  }

  if (notarizationStrategy) {
    notes.push(`Notarization credentials detected via ${notarizationStrategy}.`)
  }

  if (notarytool.ok) {
    notes.push(`notarytool path: ${notarytool.output}`)
  }

  console.log('macOS release preflight')
  if (notes.length > 0) {
    for (const note of notes) {
      console.log(`- ${note}`)
    }
  }

  if (issues.length > 0) {
    console.error('\nBlocking issues')
    for (const issue of issues) {
      console.error(`- ${issue}`)
    }
    process.exit(1)
  }

  console.log('\nReady for Developer ID signing and notarization.')
}

main()
