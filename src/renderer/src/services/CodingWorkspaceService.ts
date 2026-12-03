import { loggerService } from '@logger'
import db from '@renderer/databases'
import type { ActiveCodingWorkspace, CodingWorkspaceProfile, CodingWorkspaceSelection } from '@renderer/types/easyidea'
import type { RemoteWorkspaceSecretPayload } from '@shared/remoteWorkspace'
import { v4 as uuid } from 'uuid'

const logger = loggerService.withContext('CodingWorkspaceService')

export const DEFAULT_REMOTE_CODE_SERVER_VERSION = 'v1'
export const DEFAULT_REMOTE_CODE_SERVER_ASSET_FILE = 'code-server-linux-x64.tar.gz'
const LOCAL_WORKSPACE_NAME = '本地 codes'

function nowIso(): string {
  return new Date().toISOString()
}

function getSelectionId(projectId: string): string {
  return `coding-workspace-selection:${projectId}`
}

export function getLocalCodingRoot(projectDataPath: string): string {
  return `${projectDataPath}/codes`
}

export function createDefaultManagedCodeServerMetadata() {
  return {
    version: DEFAULT_REMOTE_CODE_SERVER_VERSION,
    assetFileName: DEFAULT_REMOTE_CODE_SERVER_ASSET_FILE
  }
}

export function createLocalCodingWorkspace(projectId: string, projectDataPath: string): ActiveCodingWorkspace {
  return {
    kind: 'local',
    projectId,
    name: LOCAL_WORKSPACE_NAME,
    rootPath: getLocalCodingRoot(projectDataPath)
  }
}

async function syncProfilesFromMain(projectId: string): Promise<void> {
  try {
    const profiles = await window.api.remoteWorkspace.listProfiles(projectId)
    if (profiles.length > 0) {
      await db.coding_workspace_profiles.bulkPut(profiles)
    }
  } catch (error) {
    logger.warn('Failed to sync remote workspace profiles from main store', {
      projectId,
      error: error instanceof Error ? error.message : String(error)
    })
  }
}

export const CodingWorkspaceService = {
  async listProfiles(projectId: string): Promise<CodingWorkspaceProfile[]> {
    await syncProfilesFromMain(projectId)
    return db.coding_workspace_profiles.where('projectId').equals(projectId).sortBy('updatedAt')
  },

  async getProfile(projectId: string, profileId?: string): Promise<CodingWorkspaceProfile | undefined> {
    if (!profileId) {
      return undefined
    }

    const direct = await db.coding_workspace_profiles.get(profileId)
    if (direct) {
      return direct
    }

    const syncedProfiles = await this.listProfiles(projectId)
    return syncedProfiles.find((profile) => profile.id === profileId)
  },

  async getSelection(projectId: string): Promise<CodingWorkspaceSelection> {
    const selectionId = getSelectionId(projectId)
    const selection = await db.coding_workspace_state.get(selectionId)
    if (selection) {
      return selection
    }

    return {
      id: selectionId,
      projectId,
      activeKind: 'local',
      updatedAt: nowIso()
    }
  },

  async saveSelection(selection: CodingWorkspaceSelection): Promise<CodingWorkspaceSelection> {
    await db.coding_workspace_state.put(selection)
    await window.api.remoteWorkspace.activateSelection({
      projectId: selection.projectId,
      activeKind: selection.activeKind,
      activeProfileId: selection.activeProfileId
    })
    return selection
  },

  async activateLocal(projectId: string): Promise<CodingWorkspaceSelection> {
    return this.saveSelection({
      id: getSelectionId(projectId),
      projectId,
      activeKind: 'local',
      updatedAt: nowIso()
    })
  },

  async activateRemote(projectId: string, profileId: string): Promise<CodingWorkspaceSelection> {
    const profile = await this.getProfile(projectId, profileId)
    if (!profile) {
      throw new Error(`Remote workspace profile not found: ${profileId}`)
    }

    return this.saveSelection({
      id: getSelectionId(projectId),
      projectId,
      activeKind: 'remote',
      activeProfileId: profile.id,
      updatedAt: nowIso()
    })
  },

  async resolveActiveWorkspace(projectId: string, projectDataPath: string): Promise<ActiveCodingWorkspace> {
    const selection = await this.getSelection(projectId)
    if (selection.activeKind === 'remote' && selection.activeProfileId) {
      const profile = await this.getProfile(projectId, selection.activeProfileId)
      if (profile) {
        return {
          kind: 'remote',
          projectId,
          profileId: profile.id,
          name: profile.name,
          rootPath: profile.remoteConfig.remoteRoot,
          remoteConfig: profile.remoteConfig
        }
      }
    }

    return createLocalCodingWorkspace(projectId, projectDataPath)
  },

  async createProfile(input: {
    id?: string
    projectId: string
    name: string
    remoteConfig: CodingWorkspaceProfile['remoteConfig']
    createdAt?: string
    updatedAt?: string
  }): Promise<CodingWorkspaceProfile> {
    const now = nowIso()
    const profile: CodingWorkspaceProfile = {
      id: input.id || uuid(),
      projectId: input.projectId,
      name: input.name,
      kind: 'remote',
      remoteConfig: input.remoteConfig,
      createdAt: input.createdAt || now,
      updatedAt: input.updatedAt || now
    }

    await this.saveProfile(profile)
    return profile
  },

  async saveProfile(profile: CodingWorkspaceProfile): Promise<CodingWorkspaceProfile> {
    const nextProfile = {
      ...profile,
      updatedAt: nowIso()
    }
    await db.coding_workspace_profiles.put(nextProfile)
    await window.api.remoteWorkspace.saveProfile(nextProfile)
    return nextProfile
  },

  async deleteProfile(projectId: string, profileId: string): Promise<void> {
    const selection = await this.getSelection(projectId)
    await db.coding_workspace_profiles.delete(profileId)
    await window.api.remoteWorkspace.deleteProfile(profileId)
    if (selection.activeKind === 'remote' && selection.activeProfileId === profileId) {
      await this.activateLocal(projectId)
    }
  },

  async saveSecret(profileId: string, payload: RemoteWorkspaceSecretPayload): Promise<void> {
    await window.api.remoteWorkspace.saveSecret(profileId, payload)
  },

  async deleteSecret(profileId: string): Promise<void> {
    await window.api.remoteWorkspace.deleteSecret(profileId)
  }
}

export default CodingWorkspaceService
