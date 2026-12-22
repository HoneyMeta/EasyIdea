/**
 * easyidea:// deep links: registering the scheme with the OS and routing incoming links.
 *
 *   easyidea://mcp/...        → MCP server install (urlschema/mcp-install)
 *   easyidea://providers/...  → add a provider (urlschema/handle-providers)
 *   anything else             → logged and ignored
 */
import { exec } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import { isPortable } from '@main/constant'
import { app } from 'electron'

import { handleAddProviderLink } from './urlschema/handle-providers'
import { handleMcpInstallLink } from './urlschema/mcp-install'

const log = loggerService.withContext('ProtocolClient')

export const EASYIDEA_PROTOCOL = 'easyidea'

const LINUX_HANDLER_FILE = 'easyidea-url-handler.desktop'

export function registerProtocolClient(electronApp: Electron.App) {
  // The portable build runs from a folder it unpacks to %TEMP% on every start and deletes on exit.
  // Registering would point easyidea:// at that folder, so the link breaks once the app quits, and it
  // would take the handler away from an installed EasyIdea. The portable build leaves it alone.
  if (isPortable) {
    log.info('Portable build: easyidea:// is not registered')
    return
  }
  // Running unpackaged (`electron .`), the OS must start electron with the app path as argument. Only that:
  // Windows keeps the last registration, and a second one without the path would start a bare electron.exe.
  if (process.defaultApp && process.argv.length >= 2) {
    electronApp.setAsDefaultProtocolClient(EASYIDEA_PROTOCOL, process.execPath, [path.resolve(process.argv[1])])
    return
  }
  electronApp.setAsDefaultProtocolClient(EASYIDEA_PROTOCOL)
}

export function handleProtocolUrl(url: string) {
  if (!url) return
  const link = new URL(url)

  const host = link.hostname.toLowerCase()
  if (host === 'mcp') return handleMcpInstallLink(link)
  if (host === 'providers') return void handleAddProviderLink(link)

  // No window listens for other links (the renderer's 'protocol-data' listener is gone).
  log.warn(`Ignoring an easyidea:// link with no handler: ${link.protocol}//${host}${link.pathname}`)
}

/** Single-quote a path for a shell command or a .desktop Exec line. */
const shellQuote = (p: string) => `'${p.replace(/'/g, "'\\''")}'`

/**
 * AppImages are not installed, so on Linux the scheme handler is a hidden .desktop entry in
 * ~/.local/share/applications that points at the current AppImage. Failures never stop startup.
 */
export async function setupAppImageDeepLink(): Promise<void> {
  if (process.platform !== 'linux' || !process.env.APPIMAGE) return
  log.debug('AppImage environment detected on Linux, setting up deep link.')

  try {
    const executable = app.getPath('exe')
    if (!executable) {
      log.error('Could not determine App path.')
      return
    }

    const applications = path.join(app.getPath('home'), '.local', 'share', 'applications')
    const entryFile = path.join(applications, LINUX_HANDLER_FILE)
    const entry = [
      '[Desktop Entry]',
      'Name=EasyIdea',
      `Exec=${shellQuote(executable)} %U`,
      'Terminal=false',
      'Type=Application',
      `MimeType=x-scheme-handler/${EASYIDEA_PROTOCOL};`,
      'NoDisplay=true',
      ''
    ].join('\n')

    await fs.mkdir(applications, { recursive: true })
    await fs.writeFile(entryFile, entry, 'utf-8')
    log.debug(`Created/Updated desktop file: ${entryFile}`)

    // The handler only takes effect once the desktop database is refreshed.
    try {
      const { stdout, stderr } = await promisify(exec)(`update-desktop-database ${shellQuote(applications)}`)
      if (stderr) log.warn(`update-desktop-database stderr: ${stderr}`)
      log.debug(`update-desktop-database stdout: ${stdout}`)
    } catch (error) {
      log.error('Failed to update desktop database:', error as Error)
    }
  } catch (error) {
    log.error('Failed to setup AppImage deep link:', error as Error)
  }
}
