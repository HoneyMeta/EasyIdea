export const AUTO_LAUNCH_TRAY_ARG = '--easyidea-auto-launch-to-tray'

export function isAutoLaunchTrayStartup(argv: string[] = process.argv): boolean {
  return argv.includes(AUTO_LAUNCH_TRAY_ARG)
}

export function shouldStartMainWindowHiddenOnStartup(options: {
  launchToTray: boolean
  trayEnabled: boolean
  argv?: string[]
}): boolean {
  if (options.launchToTray) {
    return true
  }

  if (!options.trayEnabled) {
    return false
  }

  return isAutoLaunchTrayStartup(options.argv)
}
