import {
  buildPlanImplementationPrompt,
  isLocalPlanDecisionRequest,
  type OpenCodeSessionQuestionRequest,
  type ResolvedPlanDecision
} from '@renderer/store/openCodeSessionRequests'

export interface OpenCodePlanHandoffCallbacks {
  markQuestionAsked: () => void
  markQuestionResolved: () => void
  markRunFinished: () => void
  markRunning: () => void
  onLocalCustomFeedback?: (feedback: string) => void
  onLocalResolved?: () => void
  onRemoteReplyFailed?: () => void
  onRemoteReplyStarted?: () => void
  onRemoteReplySucceeded?: () => void
  queueBuildHandoff: (prompt: string) => void
  replyQuestion: () => Promise<void>
}

export interface HandleOpenCodePlanDecisionInput {
  callbacks: OpenCodePlanHandoffCallbacks
  decision: ResolvedPlanDecision | null
  planText: string
  request: OpenCodeSessionQuestionRequest
}

export async function handleOpenCodePlanDecisionHandoff(
  input: HandleOpenCodePlanDecisionInput
): Promise<{ handled: boolean }> {
  const { callbacks, decision, planText, request } = input

  if (!decision) {
    return { handled: false }
  }

  const implementationPrompt = buildPlanImplementationPrompt(planText)

  if (isLocalPlanDecisionRequest(request)) {
    callbacks.markQuestionResolved()
    callbacks.onLocalResolved?.()

    if (decision.kind === 'implement') {
      callbacks.markRunFinished()
      callbacks.queueBuildHandoff(implementationPrompt)
    } else if (decision.kind === 'custom' && decision.feedback) {
      callbacks.onLocalCustomFeedback?.(decision.feedback)
    }

    return { handled: true }
  }

  callbacks.markRunning()
  callbacks.markQuestionResolved()

  try {
    callbacks.onRemoteReplyStarted?.()
    await callbacks.replyQuestion()
    callbacks.onRemoteReplySucceeded?.()

    if (decision.kind === 'implement') {
      callbacks.queueBuildHandoff(implementationPrompt)
    }

    return { handled: true }
  } catch (error) {
    callbacks.markQuestionAsked()
    callbacks.onRemoteReplyFailed?.()
    throw error
  }
}
