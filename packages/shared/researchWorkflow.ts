/**
 * Shapes of the stored research workflow runs (Dexie table research_workflow_runs), kept so old
 * projects still export and import with their runs. Nothing runs workflows any more.
 */
export type ResearchWorkflowTriggerSource = 'app_researchclaw' | 'launchpad_card' | 'openclaw' | 'feishu' | 'dingtalk'

export type ResearchWorkflowRunStatus = 'idle' | 'running' | 'waiting_confirmation' | 'paused' | 'completed' | 'failed'

export type ResearchWorkflowStageStatus =
  | 'pending'
  | 'running'
  | 'waiting_confirmation'
  | 'completed'
  | 'failed'
  | 'skipped'

export type ResearchWorkflowPhaseKey =
  | 'scoping'
  | 'discovery'
  | 'synthesis'
  | 'design'
  | 'execution'
  | 'analysis'
  | 'writing'
  | 'finalization'

export type ResearchWorkflowModuleTarget =
  | 'research'
  | 'idea'
  | 'coding'
  | 'writing'
  | 'report'
  | 'datahub'
  | 'references'
  | 'authors'
  | 'journals'

export type ResearchWorkflowArtifactKind =
  | 'idea_map'
  | 'reference'
  | 'datahub_item'
  | 'code_file'
  | 'writing_item'
  | 'report_item'
  | 'report_file'
  | 'note'

export interface ResearchWorkflowArtifactRef {
  id: string
  stageId: number
  kind: ResearchWorkflowArtifactKind
  moduleTarget: ResearchWorkflowModuleTarget
  title: string
  targetId?: string
  path?: string
  description?: string
  createdAt: string
}

export interface ResearchWorkflowStageDefinition {
  stageId: number
  stageKey: string
  phaseKey: ResearchWorkflowPhaseKey
  phaseLabel: string
  title: string
  moduleTargets: ResearchWorkflowModuleTarget[]
  requiresConfirmation: boolean
}

export interface ResearchWorkflowStageState extends ResearchWorkflowStageDefinition {
  status: ResearchWorkflowStageStatus
  summary?: string
  error?: string | null
  startedAt?: string | null
  completedAt?: string | null
  artifactRefs: ResearchWorkflowArtifactRef[]
}

export interface ResearchWorkflowMessage {
  id: string
  role: 'assistant' | 'user' | 'system'
  content: string
  createdAt: string
}

export interface ResearchWorkflowRun {
  id: string
  projectId: string
  title: string
  kickoffPrompt: string
  triggerSource: ResearchWorkflowTriggerSource
  status: ResearchWorkflowRunStatus
  currentStageId: number | null
  currentPhaseKey: ResearchWorkflowPhaseKey | null
  autoRunEnabled: boolean
  stageStatesJson: string
  artifactRefsJson: string
  messagesJson: string
  lastError?: string | null
  createdAt: string
  updatedAt: string
}

export interface ResearchWorkflowRuntimeSummary {
  status: ResearchWorkflowRunStatus
  currentStageId: number | null
  currentPhaseKey: ResearchWorkflowPhaseKey | null
  completedStageCount: number
  waitingStageId: number | null
  failedStageId: number | null
  totalStageCount: number
}
