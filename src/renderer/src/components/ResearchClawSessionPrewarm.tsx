import { loggerService } from '@logger'
import { useDefaultModel, useSafeAssistant } from '@renderer/hooks/useAssistant'
import { buildOpenCodeModelId } from '@renderer/services/OpenCodeConversationBridge'
import { resolveOpenCodeSurfaceWorkingDirectory } from '@renderer/services/OpenCodeSurfaceService'
import { getResearchClawCurrentPageProjectId } from '@renderer/services/ResearchClawProjectContextService'
import { buildResearchClawTopicPrompt, prewarmResearchClawTopic } from '@renderer/services/ResearchClawSharedSession'
import { useAppSelector } from '@renderer/store'
import { useEffect, useMemo, useRef } from 'react'

const logger = loggerService.withContext('ResearchClawSessionPrewarm')
const RESEARCH_CLAW_PREWARM_DELAY_MS = 1500
const RESEARCH_CLAW_DEFAULT_MODEL_ID = 'easyidea:easyidea-expert-agent'

export default function ResearchClawSessionPrewarm() {
  const authUser = useAppSelector((state) => state.auth.user)
  const { quickAssistantId } = useAppSelector((state) => state.llm)
  const activeProjectId = useAppSelector((state) => state.project.activeProjectId)
  const researchClawTask = useAppSelector((state) => state.researchClaw.task)
  const workspaceContext = useAppSelector((state) => state.workspaceContext)
  const { defaultModel } = useDefaultModel()
  const {
    assistant: sharedAssistant,
    ready: sharedAssistantReady,
    model: safeAssistantModel
  } = useSafeAssistant(quickAssistantId)
  const completedPrewarmKeysRef = useRef(new Set<string>())
  const inflightPrewarmKeysRef = useRef(new Set<string>())
  const workspaceProjectId = workspaceContext.projectId || null
  const workspaceRoute = workspaceContext.route || null
  const authUserId = authUser?.id || null
  const currentProjectId = useMemo(
    () =>
      getResearchClawCurrentPageProjectId({
        project: { activeProjectId },
        researchClaw: { task: { currentStayRoute: researchClawTask.currentStayRoute } },
        workspaceContext: {
          projectId: workspaceProjectId,
          route: workspaceRoute
        }
      }) || null,
    [activeProjectId, researchClawTask.currentStayRoute, workspaceProjectId, workspaceRoute]
  )
  const assistantId = sharedAssistant?.id || 'default'
  const modelId = useMemo(
    () =>
      buildOpenCodeModelId(defaultModel?.id, defaultModel?.provider) ||
      buildOpenCodeModelId(safeAssistantModel?.id, safeAssistantModel?.provider) ||
      RESEARCH_CLAW_DEFAULT_MODEL_ID,
    [defaultModel?.id, defaultModel?.provider, safeAssistantModel?.id, safeAssistantModel?.provider]
  )
  const prompt = useMemo(() => buildResearchClawTopicPrompt(''), [])
  const prewarmKey = useMemo(
    () => `${assistantId}::${modelId}::${currentProjectId || 'global'}`,
    [assistantId, currentProjectId, modelId]
  )

  useEffect(() => {
    if (!authUserId || !sharedAssistantReady) {
      return
    }
    if (completedPrewarmKeysRef.current.has(prewarmKey) || inflightPrewarmKeysRef.current.has(prewarmKey)) {
      return
    }

    let cancelled = false
    const timer = window.setTimeout(() => {
      if (completedPrewarmKeysRef.current.has(prewarmKey) || inflightPrewarmKeysRef.current.has(prewarmKey)) {
        return
      }

      inflightPrewarmKeysRef.current.add(prewarmKey)
      void (async () => {
        try {
          const workingDirectory = await resolveOpenCodeSurfaceWorkingDirectory({
            projectId: currentProjectId || undefined
          })
          if (cancelled) {
            return
          }

          await prewarmResearchClawTopic(assistantId, modelId, prompt, workingDirectory)
          if (cancelled) {
            return
          }

          completedPrewarmKeysRef.current.add(prewarmKey)
          logger.info('Prewarmed ResearchClaw topic in background', {
            assistantId,
            modelId,
            projectId: currentProjectId,
            workingDirectory
          })
        } catch (error) {
          if (!cancelled) {
            logger.warn('Failed to prewarm ResearchClaw topic in background', error as Error)
          }
        } finally {
          inflightPrewarmKeysRef.current.delete(prewarmKey)
        }
      })()
    }, RESEARCH_CLAW_PREWARM_DELAY_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [assistantId, authUserId, currentProjectId, modelId, prewarmKey, prompt, sharedAssistantReady])

  return null
}
