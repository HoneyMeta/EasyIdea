// Keep these two imports first: bootstrap settles the userData folder and config loads settings
// before any other module reads them.
// eslint-disable-next-line
import './bootstrap'

import '@main/config'

import process from 'node:process'

import { electronApp, optimizer } from '@electron-toolkit/utils'
import { loggerService } from '@logger'
import { app, crashReporter } from 'electron'
import installExtension, { REACT_DEVELOPER_TOOLS, REDUX_DEVTOOLS } from 'electron-devtools-installer'

import { isDev, isLinux, isWin } from './constant'
import { registerIpc } from './ipc'
import { analyticsService } from './services/AnalyticsService'
import { apiServerService } from './services/ApiServerService'
import { appMenuService } from './services/AppMenuService'
import { configManager } from './services/ConfigManager'
import { docxOpenRequestService } from './services/DocxOpenRequestService'
import { easyIdeaLocalApiService } from './services/EasyIdeaLocalApiService'
import { journalSubmissionService } from './services/JournalSubmissionService'
import mcpService from './services/MCPService'
import { openClawService } from './services/OpenClawService'
import { openCodeConversationService } from './services/OpenCodeConversationService'
import { isOvmsSupported } from './services/OvmsManager'
import powerMonitorService from './services/PowerMonitorService'
import * as protocol from './services/ProtocolClient'
import { registerShortcuts } from './services/ShortcutService'
import { startupDiagnosticService } from './services/StartupDiagnosticService'
import { TrayService } from './services/TrayService'
import { versionService } from './services/VersionService'
import { initWebviewHotkeys } from './services/WebviewService'
import { windowService } from './services/WindowService'
import { shouldStartMainWindowHiddenOnStartup } from './utils/startupLaunch'

const log = loggerService.withContext('MainEntry')

// =============================================================================================
// Chromium and process settings (must happen before `ready`)

/** Renderer heap size: EASYIDEA_RENDERER_MAX_OLD_SPACE_MB clamped to 2-12 GB, 6 GB by default. */
function rendererHeapMb(): number {
  const requested = Number(process.env.EASYIDEA_RENDERER_MAX_OLD_SPACE_MB)
  if (!Number.isFinite(requested) || requested <= 0) return 6144
  return Math.min(12288, Math.max(2048, Math.floor(requested)))
}

function configureChromium(): void {
  const cli = app.commandLine

  const heapMb = rendererHeapMb()
  cli.appendSwitch('js-flags', `--max-old-space-size=${heapMb}`)
  log.info(`Renderer V8 max old space size set to ${heapMb} MB`)

  if (['1', 'true'].includes(process.env.EASYIDEA_DEBUG_NO_SANDBOX ?? '')) {
    cli.appendSwitch('no-sandbox')
    log.warn('Debug: Electron sandbox disabled via EASYIDEA_DEBUG_NO_SANDBOX')
  }

  // Crash dumps stay on this machine; nothing is uploaded.
  crashReporter.start({ companyName: 'EasyIdea', productName: 'EasyIdea', submitURL: '', uploadToServer: false })
  log.info(`Crash dumps path: ${app.getPath('crashDumps')}`)

  if (configManager.getDisableHardwareAcceleration()) app.disableHardwareAcceleration()

  // Window animations make transparent helper windows flash when shown (electron/electron#12130).
  if (isWin) cli.appendSwitch('wm-window-animations-disabled')

  if (isLinux) {
    // lets window managers (X11 and Wayland) identify the app
    cli.appendSwitch('class', 'EasyIdea')
    cli.appendSwitch('name', 'EasyIdea')
  }

  // - DocumentPolicyIncludeJSCallStacksInCrashReports: lets us log the JS stack of a hung renderer
  // - EarlyEstablishGpuChannel / EstablishGpuChannelAsync: faster startup (as in VS Code, microsoft/vscode#241640)
  // - GlobalShortcutsPortal: global shortcuts under Wayland
  // All in one switch: a second 'enable-features' would replace the first.
  const features = [
    'DocumentPolicyIncludeJSCallStacksInCrashReports',
    'EarlyEstablishGpuChannel',
    'EstablishGpuChannelAsync'
  ]
  if (isLinux && process.env.XDG_SESSION_TYPE === 'wayland') features.push('GlobalShortcutsPortal')
  cli.appendSwitch('enable-features', features.join(','))
}

function watchProcesses(): void {
  app.on('web-contents-created', (_event, contents) => {
    // opt every page into the document policy above
    contents.session.webRequest.onHeadersReceived((details, respond) => {
      respond({
        responseHeaders: { ...details.responseHeaders, 'Document-Policy': ['include-js-call-stacks-in-crash-reports'] }
      })
    })

    contents.on('unresponsive', async () => {
      log.error('A renderer stopped responding')
      const stack = await contents.mainFrame.collectJavaScriptCallStack()
      log.error(`JS call stack of the unresponsive renderer:\n ${stack}`)
    })

    if (isDev) {
      contents.on('console-message', (_e, level, message, line, sourceId) => {
        if (level >= 3) log.warn('Renderer console message', { level, line, message, sourceId })
      })
    }
  })

  app.on('child-process-gone', (_event, details) => log.error(`Child process gone: ${JSON.stringify(details)}`))

  // In production an uncaught error is logged instead of showing Electron's crash dialog.
  if (!isDev) {
    process.on('uncaughtException', (error) => log.error('Uncaught exception in the main process:', error))
    process.on('unhandledRejection', (reason, promise) =>
      log.error(`Unhandled promise rejection: ${promise} reason: ${reason}`)
    )
  }
}

// =============================================================================================
// Startup

/** Background work that must not delay the first window. */
function startBackgroundServices(): void {
  easyIdeaLocalApiService.ensureStarted().catch((error) => {
    log.warn('Failed to ensure local EasyIdea API is running', error as Error)
  })

  // Machines without git get the managed runtime downloaded in the background (IntelliJ-style), so it is
  // usually ready before the first git action. With git installed this returns immediately.
  setTimeout(() => {
    import('@main/utils/process')
      .then(({ ensureGitAvailable }) => ensureGitAvailable())
      .catch((error) => log.warn('Background git availability check failed', error as Error))
  }, 15_000)
}

/**
 * Users who switched the local API server on (old settings) get it at startup; otherwise the
 * project chat and ResearchClaw start it when they need it.
 */
async function startApiServerIfEnabled(): Promise<void> {
  try {
    const { enabled, host, port } = await apiServerService.getCurrentConfig()
    log.info('API server settings', { enabled, host, port })
    if (enabled) await apiServerService.start()
  } catch (error) {
    log.error('Could not start the local API server:', error as Error)
  }
}

async function onReady(): Promise<void> {
  versionService.recordCurrentVersion()
  initWebviewHotkeys()
  electronApp.setAppUserModelId(import.meta.env.VITE_MAIN_BUNDLE_ID || 'com.honeymeta.EasyIdea')

  // macOS: when launching into the tray, hide the dock icon before any window exists.
  const startHidden = shouldStartMainWindowHiddenOnStartup({
    launchToTray: configManager.getLaunchToTray(),
    trayEnabled: configManager.getTray()
  })
  if (startHidden) app.dock?.hide()

  const main = windowService.createMainWindow()
  await registerIpc(main, app)
  startupDiagnosticService.recordMainStartup()
  startBackgroundServices()

  new TrayService()
  appMenuService?.setupApplicationMenu()
  for (const service of [powerMonitorService, analyticsService]) service.init()

  // macOS: clicking the dock icon brings the main window back (or recreates it)
  app.on('activate', () => {
    const current = windowService.getMainWindow()
    if (current && !current.isDestroyed()) windowService.showMainWindow()
    else windowService.createMainWindow()
  })

  registerShortcuts(main)
  await protocol.setupAppImageDeepLink()

  if (isDev) {
    installExtension([REDUX_DEVTOOLS, REACT_DEVELOPER_TOOLS])
      .then((name) => log.info(`Added Extension: ${name}`))
      .catch((error) => log.error('Installing the devtools extensions failed: ', error))
  }

  void startApiServerIfEnabled()
}

// =============================================================================================
// Links and files handed to the app by the OS

/** easyidea:// links (Windows/Linux pass them on the command line). */
function openProtocolLinkFrom(argv: string[]): void {
  const link = argv.find((arg) => arg.startsWith(`${protocol.EASYIDEA_PROTOCOL}://`))
  if (link) protocol.handleProtocolUrl(link)
}

function acceptLinksAndFiles(): void {
  protocol.registerProtocolClient(app)

  // macOS delivers links through open-url, also while the app is running
  app.on('open-url', (e, link) => {
    e.preventDefault()
    protocol.handleProtocolUrl(link)
  })
  openProtocolLinkFrom(process.argv)

  // A .docx opened from Explorer ("Open with EasyIdea") on a cold start; queued until the renderer is ready.
  docxOpenRequestService.enqueueFromArgv(process.argv, process.cwd())
  // macOS Finder "Open With" / drop on the Dock icon; may arrive before `ready`.
  app.on('open-file', (e, filePath) => {
    e.preventDefault()
    docxOpenRequestService.enqueuePaths([filePath])
  })

  // Starting the app again focuses this instance and hands over its link or file.
  app.on('second-instance', (_event, argv, workingDirectory) => {
    windowService.showMainWindow()
    openProtocolLinkFrom(argv)
    docxOpenRequestService.enqueueFromArgv(argv, workingDirectory)
  })
}

// =============================================================================================
// Shutdown

function handleQuit(): void {
  // OpenCode needs to finish (and persist) before the process exits, so the first quit is held
  // back until that cleanup is done, then quit is requested again.
  let cleanup: Promise<void> | null = null
  let cleanedUp = false

  app.on('before-quit', (e) => {
    app.isQuitting = true
    if (cleanedUp) return

    e.preventDefault()
    if (!cleanup) {
      log.info('Running pre-quit cleanup before exit')
      cleanup = openCodeConversationService
        .dispose()
        .catch((error) => log.warn('Pre-quit cleanup failed', error as Error))
        .finally(() => {
          cleanedUp = true
        })
    }
    void cleanup.finally(() => setImmediate(() => app.quit()))
  })

  app.on('will-quit', stopServices)
}

/** Last-moment cleanup, in order; the first failing step ends the sequence (it is only logged). */
async function stopServices(): Promise<void> {
  await journalSubmissionService.flushAllSessionStorage()

  if (isOvmsSupported) {
    const ovms = (await import('./services/OvmsManager')).ovmsManager
    if (ovms) await ovms.stopOvms()
    else log.warn('OVMS is supported here but its manager is missing')
  }

  const steps = [
    () => analyticsService.destroy(),
    () => openClawService.shutdown(),
    () => journalSubmissionService.cleanup(),
    () => mcpService.cleanup(),
    () => apiServerService.stop(),
    () => easyIdeaLocalApiService.stop()
  ]
  try {
    for (const step of steps) await step()
  } catch (error) {
    log.warn('Error cleaning up services:', error as Error)
  }

  log.finish()
}

// =============================================================================================

configureChromium()
watchProcesses()

if (app.requestSingleInstanceLock()) {
  void app.whenReady().then(onReady)
  acceptLinksAndFiles()
  app.on('browser-window-created', (_event, window) => optimizer.watchWindowShortcuts(window))
  handleQuit()
} else {
  // another instance is running and has been told about us (second-instance)
  app.quit()
  process.exit(0)
}
