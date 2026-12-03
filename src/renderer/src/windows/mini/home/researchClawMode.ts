import type { OpenCodeChatMode } from '@renderer/services/OpenCodeChatModeService'

export type ResearchClawSkillMode = 'none' | 'full_process_research'
export type ResearchClawWorkflowMode = 'none' | 'managed_research'
export type ResearchClawMode = 'chat' | 'plan' | 'full_process'

export type ResearchClawModeState = {
  chatMode: OpenCodeChatMode
  skillMode?: ResearchClawSkillMode
  workflowMode?: ResearchClawWorkflowMode
}

export function normalizeResearchClawSkillMode(state: {
  skillMode?: ResearchClawSkillMode
  workflowMode?: ResearchClawWorkflowMode
}): ResearchClawSkillMode {
  if (state.skillMode === 'full_process_research') {
    return 'full_process_research'
  }

  return state.workflowMode === 'managed_research' ? 'full_process_research' : 'none'
}

export function resolveResearchClawMode(state: ResearchClawModeState): ResearchClawMode {
  if (normalizeResearchClawSkillMode(state) === 'full_process_research') {
    return 'full_process'
  }

  return state.chatMode === 'plan' ? 'plan' : 'chat'
}

export function getResearchClawModeState(mode: ResearchClawMode): ResearchClawModeState {
  if (mode === 'full_process') {
    return { chatMode: 'vibe', skillMode: 'full_process_research' }
  }

  if (mode === 'plan') {
    return { chatMode: 'plan', skillMode: 'none' }
  }

  return { chatMode: 'vibe', skillMode: 'none' }
}
