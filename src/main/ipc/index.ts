/**
 * Registers every IPC channel the preload script exposes as `window.api`.
 * Called once, after the main window exists.
 */
import type { BrowserWindow } from 'electron'

import { easyIdeaAuthBrokerService } from '../services/EasyIdeaAuthBrokerService'
import { privacyLockService } from '../services/PrivacyLockService'
import { remoteWorkspaceService } from '../services/remoteWorkspace/RemoteWorkspaceService'
import { setGitIdentityAccountProvider } from '../utils/gitIdentity'
import { registerAgentChannels } from './agentChannels'
import { registerAppChannels } from './appChannels'
import { registerFileChannels } from './fileChannels'
import { registerProviderChannels } from './providerChannels'
import { registerResearchChannels } from './researchChannels'
import { registerScreenshotChannels } from './screenshotChannels'
import { registerWindowChannels } from './windowChannels'
import { registerWorkspaceChannels } from './workspaceChannels'

export async function registerIpc(mainWindow: BrowserWindow, app: Electron.App): Promise<void> {
  // Services that need the signed-in EasyIdea user or the main window get them first.
  const signedInUser = () => easyIdeaAuthBrokerService.getAuthState()?.user ?? null
  privacyLockService.setAuthProvider(signedInUser)
  setGitIdentityAccountProvider(signedInUser)
  remoteWorkspaceService.setMainWindow(mainWindow)

  registerAppChannels(mainWindow, app)
  registerFileChannels()
  registerWindowChannels(mainWindow)
  registerScreenshotChannels()
  registerResearchChannels()
  registerAgentChannels()
  registerWorkspaceChannels(mainWindow)
  await registerProviderChannels()
}
