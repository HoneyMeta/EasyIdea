/**
 * Research features: ResearchClaw channels, journal submission, paper fetching,
 * Zotero, LaTeX, the code graph and idea maps.
 */
import { IpcChannel } from '@shared/IpcChannel'

import { codeGraphService } from '../services/CodeGraphService'
import { ideaMapService } from '../services/IdeaMapService'
import { journalSubmissionService } from '../services/JournalSubmissionService'
import { LaTeXService } from '../services/LaTeXService'
import { paperFetchService } from '../services/PaperFetchService'
import { researchClawRemoteCommandService } from '../services/ResearchClawRemoteCommandService'
import { researchClawService } from '../services/ResearchClawService'
import { zoteroLocalService } from '../services/ZoteroLocalService'
import { handle, listen, relayToAllWindows, routeArgs, routeWithEvent } from './registry'

function registerResearchClaw() {
  routeWithEvent(researchClawService, {
    [IpcChannel.ResearchClaw_GetChannelConfig]: 'getChannelConfig',
    [IpcChannel.ResearchClaw_SaveChannelConfig]: 'saveChannelConfig',
    [IpcChannel.ResearchClaw_ValidateChannelConfig]: 'validateChannelConfig',
    [IpcChannel.ResearchClaw_TestChannelConfig]: 'testChannelConfig'
  })

  listen(IpcChannel.ResearchClaw_RemoteQuestionState, (_e, payload) =>
    researchClawRemoteCommandService.syncPendingQuestionState(payload)
  )
  // session_rename runs in the main window's renderer; the mini window must see the new title too.
  relayToAllWindows(IpcChannel.ResearchClaw_SessionRenamed)
}

function registerLiterature() {
  routeArgs(journalSubmissionService, {
    [IpcChannel.JournalSubmission_PrepareSession]: 'prepareSession',
    [IpcChannel.JournalSubmission_StartAutomation]: 'startAutomation',
    [IpcChannel.JournalSubmission_StopAutomation]: 'stopAutomation',
    [IpcChannel.JournalSubmission_FlushSessionStorage]: 'flushSessionStorage'
  })
  routeArgs(paperFetchService, {
    [IpcChannel.PaperFetch_FetchPdf]: 'fetchPaperPdf',
    [IpcChannel.PaperFetch_FetchWebMarkdown]: 'fetchPaperWebMarkdown',
    [IpcChannel.PaperFetch_OpenLandingPage]: 'openLandingPage'
  })
  handle(IpcChannel.Reference_ZoteroReadLocalLibrary, () => zoteroLocalService.readLocalLibrary())
}

function registerAuthoringTools() {
  routeWithEvent(LaTeXService, {
    [IpcChannel.LaTeX_Detect]: 'detect',
    [IpcChannel.LaTeX_Compile]: 'compile',
    [IpcChannel.LaTeX_Clean]: 'clean',
    [IpcChannel.LaTeX_GetLog]: 'getLog',
    [IpcChannel.LaTeX_InverseSearch]: 'inverseSearch',
    [IpcChannel.LaTeX_ImportTemplateArchive]: 'importTemplateArchive',
    [IpcChannel.LaTeX_ScanTemplates]: 'scanTemplates'
  })
  routeArgs(codeGraphService, {
    [IpcChannel.CodeGraph_Status]: 'status',
    [IpcChannel.CodeGraph_Analyze]: 'analyze',
    [IpcChannel.CodeGraph_GetGraph]: 'getGraph',
    [IpcChannel.CodeGraph_Search]: 'search',
    [IpcChannel.CodeGraph_GetNode]: 'getNode',
    [IpcChannel.CodeGraph_Impact]: 'impact',
    [IpcChannel.CodeGraph_PatchFiles]: 'patchFiles',
    [IpcChannel.CodeGraph_ApplySemantics]: 'applySemantics',
    [IpcChannel.CodeGraph_Delete]: 'delete'
  })
  routeArgs(ideaMapService, {
    [IpcChannel.IdeaMap_Create]: 'create',
    [IpcChannel.IdeaMap_Update]: 'update',
    [IpcChannel.IdeaMap_List]: 'list',
    [IpcChannel.IdeaMap_Delete]: 'delete'
  })
}

export function registerResearchChannels(): void {
  registerResearchClaw()
  registerLiterature()
  registerAuthoringTools()
}
