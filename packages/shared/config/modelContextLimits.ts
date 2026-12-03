export type KnownModelContextLimit = {
  context: number
}

// EasyIdea 托管模型（个人版 easyidea-expert-agent 与企业版 easyidea-enterprise-expert-agent）共用的
// 上下文上限：受中转后端真实上下文窗口限制，超过它上游会返回空补全 → 会话空步骤自终止，故不能设过高。
export const EASYIDEA_PERSONAL_CONTEXT_LIMIT = 258_000

// 托管 Expert Agent 的单次输出（max_tokens）上限。默认 4096 太小：写长文（如整篇 LaTeX）会被截断、
// 带思考的模型还没轮到输出工具调用就到顶自终止（表现为"刚要执行 PowerShell 就自己停了"）。
// 取稳妥档 64K：Claude 系列普遍支持的输出上限，写长文足够，又不会触发上游 max_tokens 超限。
export const EASYIDEA_MANAGED_EXPERT_AGENT_OUTPUT_LIMIT = 64_000

const KNOWN_MODEL_CONTEXT_LIMITS: Array<[RegExp, KnownModelContextLimit]> = [
  [/^(?:easyidea[.:])?easyidea-expert-agent$/iu, { context: EASYIDEA_PERSONAL_CONTEXT_LIMIT }],
  [/^(?:easyidea-enterprise[.:])?easyidea-enterprise-expert-agent$/iu, { context: EASYIDEA_PERSONAL_CONTEXT_LIMIT }],
  [/^easyidea-super-agent$/iu, { context: 384_000 }],
  [/^(?:anthropic[.:])?claude-/iu, { context: 200_000 }],
  [/^gemini-(?:1\.5|2(?:\.0|\.5)?)-/iu, { context: 1_000_000 }],
  [/^(?:gpt-4\.1|gpt-4o|gpt-5|o[134](?:-|$))/iu, { context: 128_000 }],
  [/^deepseek-/iu, { context: 128_000 }]
]

export function isEasyIdeaPersonalExpertAgentModel(modelId?: string, providerId?: string): boolean {
  const normalizedModelId = modelId?.trim().toLowerCase()
  if (!normalizedModelId) {
    return false
  }

  if (
    normalizedModelId === 'easyidea:easyidea-expert-agent' ||
    normalizedModelId === 'easyidea.easyidea-expert-agent'
  ) {
    return true
  }

  const normalizedProviderId = providerId?.trim().toLowerCase()
  return normalizedModelId === 'easyidea-expert-agent' && (!normalizedProviderId || normalizedProviderId === 'easyidea')
}

export function isEasyIdeaEnterpriseExpertAgentModel(modelId?: string, providerId?: string): boolean {
  const normalizedModelId = modelId?.trim().toLowerCase()
  if (!normalizedModelId) {
    return false
  }

  if (
    normalizedModelId === 'easyidea-enterprise:easyidea-enterprise-expert-agent' ||
    normalizedModelId === 'easyidea-enterprise.easyidea-enterprise-expert-agent'
  ) {
    return true
  }

  const normalizedProviderId = providerId?.trim().toLowerCase()
  return (
    normalizedModelId === 'easyidea-enterprise-expert-agent' &&
    (!normalizedProviderId || normalizedProviderId === 'easyidea-enterprise')
  )
}

/**
 * 个人版 + 企业版托管 Expert Agent 的统一判定。两者共用 EASYIDEA_PERSONAL_CONTEXT_LIMIT，
 * 且该上限必须优先于「模型对象上的 maxContextTokens」生效——因为用户本地早先持久化的模型配置
 * 里可能还存着旧的 384K，会盖过这里的新上限（这正是企业版改了仍显示 384K 的根因）。
 */
export function isEasyIdeaManagedExpertAgentModel(modelId?: string, providerId?: string): boolean {
  return (
    isEasyIdeaPersonalExpertAgentModel(modelId, providerId) || isEasyIdeaEnterpriseExpertAgentModel(modelId, providerId)
  )
}

export function findKnownModelContextLimit(modelId?: string, providerId?: string): KnownModelContextLimit | undefined {
  const normalizedModelId = modelId?.trim()
  if (!normalizedModelId) {
    return undefined
  }

  const candidates = [normalizedModelId]
  const normalizedProviderId = providerId?.trim()
  if (normalizedProviderId) {
    candidates.push(`${normalizedProviderId}:${normalizedModelId}`, `${normalizedProviderId}.${normalizedModelId}`)
  }

  for (const candidate of candidates) {
    for (const [pattern, limit] of KNOWN_MODEL_CONTEXT_LIMITS) {
      if (pattern.test(candidate)) {
        return limit
      }
    }
  }

  return undefined
}
