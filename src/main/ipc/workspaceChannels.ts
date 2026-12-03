/**
 * Workspace tooling: native git, the Ungit view, local terminals and remote (SSH) workspaces.
 */
import { IpcChannel } from '@shared/IpcChannel'
import type { BrowserWindow } from 'electron'

import { GitService } from '../services/GitService'
import { remoteIdeSessionService } from '../services/remoteWorkspace/RemoteIdeSessionService'
import { remoteWorkspaceService } from '../services/remoteWorkspace/RemoteWorkspaceService'
import { terminalService } from '../services/TerminalService'
import { UngitService } from '../services/UngitService'
import { handle, routeArgs, routeWithEvent } from './registry'

function registerGit() {
  routeWithEvent(GitService, {
    [IpcChannel.Git_Init]: 'init',
    [IpcChannel.Git_AddAll]: 'addAll',
    [IpcChannel.Git_Commit]: 'commit',
    [IpcChannel.Git_Log]: 'log',
    [IpcChannel.Git_Status]: 'status',
    [IpcChannel.Git_Checkout]: 'checkout',
    [IpcChannel.Git_GetRepoInfo]: 'getRepoInfo',
    [IpcChannel.Git_StatusDetailed]: 'statusDetailed',
    [IpcChannel.Git_ListBranches]: 'listBranches',
    [IpcChannel.Git_Diff]: 'diff',
    [IpcChannel.Git_Stage]: 'stage',
    [IpcChannel.Git_Unstage]: 'unstage',
    [IpcChannel.Git_Discard]: 'discard',
    [IpcChannel.Git_Fetch]: 'fetch',
    [IpcChannel.Git_Pull]: 'pull',
    [IpcChannel.Git_Push]: 'push',
    [IpcChannel.Git_AddRemote]: 'addRemote',
    [IpcChannel.Git_SetRemoteUrl]: 'setRemoteUrl',
    [IpcChannel.Git_RemoveRemote]: 'removeRemote',
    [IpcChannel.Git_CreateBranch]: 'createBranch',
    [IpcChannel.Git_GraphLog]: 'graphLog',
    [IpcChannel.Git_Revert]: 'revertCommit',
    [IpcChannel.Git_Reset]: 'resetToCommit',
    [IpcChannel.Git_DiffRange]: 'diffRange',
    [IpcChannel.Git_RestoreFile]: 'restoreFile',
    [IpcChannel.Git_GetFileAtRef]: 'getFileAtRef'
  })
  routeWithEvent(UngitService, {
    [IpcChannel.Ungit_Start]: 'start',
    [IpcChannel.Ungit_Stop]: 'stop',
    [IpcChannel.Ungit_GetStatus]: 'getStatus'
  })
}

function registerTerminals(mainWindow: BrowserWindow) {
  handle(IpcChannel.Terminal_Create, (_e, options: { id: string; cwd?: string; shell?: string }) => {
    terminalService.setMainWindow(mainWindow)
    return terminalService.create(options)
  })
  routeArgs(terminalService, {
    [IpcChannel.Terminal_Write]: 'write',
    [IpcChannel.Terminal_Resize]: 'resize',
    [IpcChannel.Terminal_Kill]: 'kill',
    [IpcChannel.Terminal_List]: 'list',
    [IpcChannel.Terminal_Exec]: 'exec',
    [IpcChannel.Terminal_ExecInPty]: 'execInPty',
    [IpcChannel.Terminal_ReadBufferClean]: 'readBufferClean'
  })
}

function registerRemoteWorkspaces() {
  routeArgs(remoteWorkspaceService, {
    [IpcChannel.RemoteWorkspace_TestConnection]: 'testConnection',
    [IpcChannel.RemoteWorkspace_BrowseDirectory]: 'browseDirectory',
    [IpcChannel.RemoteWorkspace_ListProfiles]: 'listProfiles',
    [IpcChannel.RemoteWorkspace_SaveProfile]: 'saveProfile',
    [IpcChannel.RemoteWorkspace_ActivateSelection]: 'activateSelection',
    [IpcChannel.RemoteWorkspace_ListDirectory]: 'listDirectory',
    [IpcChannel.RemoteWorkspace_GetDirectoryStructureAll]: 'getDirectoryStructureAll',
    [IpcChannel.RemoteWorkspace_ReadFile]: 'readFile',
    [IpcChannel.RemoteWorkspace_StatFile]: 'statFile',
    [IpcChannel.RemoteWorkspace_WriteFile]: 'writeFile',
    [IpcChannel.RemoteWorkspace_Mkdir]: 'mkdir',
    [IpcChannel.RemoteWorkspace_Rename]: 'rename',
    [IpcChannel.RemoteWorkspace_DeletePath]: 'deletePath',
    [IpcChannel.RemoteWorkspace_UploadLocalEntries]: 'uploadLocalEntries',
    [IpcChannel.RemoteWorkspace_DownloadToLocal]: 'downloadToLocal',
    [IpcChannel.RemoteWorkspace_CreateTerminal]: 'createTerminal',
    [IpcChannel.RemoteWorkspace_ListTerminals]: 'listTerminals',
    [IpcChannel.RemoteWorkspace_ExecTerminal]: 'execTerminal',
    [IpcChannel.RemoteWorkspace_ReadTerminal]: 'readTerminal',
    [IpcChannel.RemoteWorkspace_WriteTerminal]: 'writeTerminal',
    [IpcChannel.RemoteWorkspace_ResizeTerminal]: 'resizeTerminal',
    [IpcChannel.RemoteWorkspace_KillTerminal]: 'killTerminal'
  })
  routeArgs(remoteIdeSessionService, {
    [IpcChannel.RemoteWorkspace_StartIdeSession]: 'startSession',
    [IpcChannel.RemoteWorkspace_OpenFileInIde]: 'openFileInIde'
  })

  // These answer with nothing, whatever the service methods return.
  handle(IpcChannel.RemoteWorkspace_SaveSecret, (_e, profileId: string, payload) => {
    remoteWorkspaceService.saveSecret(profileId, payload)
  })
  handle(IpcChannel.RemoteWorkspace_DeleteSecret, (_e, profileId: string) => {
    remoteWorkspaceService.deleteSecret(profileId)
  })
  handle(IpcChannel.RemoteWorkspace_StopIdeSession, async (_e, profileId: string) => {
    await remoteIdeSessionService.stopSession(profileId)
  })
  // Deleting a profile first stops its IDE session.
  handle(IpcChannel.RemoteWorkspace_DeleteProfile, async (_e, profileId: string) => {
    await remoteIdeSessionService.stopSession(profileId)
    remoteWorkspaceService.deleteProfile(profileId)
  })
}

export function registerWorkspaceChannels(mainWindow: BrowserWindow): void {
  registerGit()
  registerTerminals(mainWindow)
  registerRemoteWorkspaces()
}
