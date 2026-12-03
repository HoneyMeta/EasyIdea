import { loggerService } from '@logger'
import type {
  ProjectModuleKey,
  ScopedInstalledSkill,
  SkillAiResponse,
  SkillDraft,
  SkillMarketplaceEntry,
  SkillRecommendation
} from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import { jsonrepair } from 'jsonrepair'

import { getDefaultModel, getQuickModel } from './AssistantService'
import { EasyIdeaAiService } from './EasyIdeaAiService'
import { mergeStreamingText } from './streamingText'

const logger = loggerService.withContext('SkillAiService')

const MAX_CANDIDATE_COUNT = 18
const MAX_CONTENT_LENGTH = 8_000

type SkillProjectContext = {
  projectId?: string
  projectName?: string
  projectDescription?: string
  userLanguage: string
}

type SkillChatMessage = {
  role: 'user' | 'assistant'
  content: string
}

type GenerateSkillDraftParams = SkillProjectContext & {
  name?: string
  goal: string
  moduleKeys: ProjectModuleKey[]
  extraNotes?: string
  onStreamingPreview?: (preview: string) => void
  onStageChange?: (stage: 'drafting' | 'structuring') => void
}

type RecommendSkillsParams = SkillProjectContext & {
  installedSkills: ScopedInstalledSkill[]
  candidates: SkillMarketplaceEntry[]
}

type ChatAboutSkillsParams = RecommendSkillsParams & {
  messages: SkillChatMessage[]
}

type TranslateSkillParams = SkillProjectContext & {
  title: string
  description?: string
  content?: string
}

function normalizeLanguage(language: string): string {
  const normalized = language.toLowerCase()
  if (normalized.startsWith('zh')) {
    return '简体中文'
  }
  if (normalized.startsWith('en')) {
    return 'English'
  }
  if (normalized.startsWith('ja')) {
    return '日本語'
  }
  if (normalized.startsWith('ko')) {
    return '한국어'
  }
  return language
}

function trimText(text?: string, maxLength = MAX_CONTENT_LENGTH): string {
  if (!text) {
    return ''
  }

  const normalized = text.trim()
  if (normalized.length <= maxLength) {
    return normalized
  }

  return normalized.slice(0, maxLength).trimEnd()
}

function stripCodeFence(text: string): string {
  const cleaned = text.trim()
  if (cleaned.startsWith('```')) {
    return cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '')
  }
  return cleaned
}

function parseJsonResponse(text: string) {
  const cleaned = stripCodeFence(text)
  try {
    return JSON.parse(cleaned)
  } catch {
    return JSON.parse(jsonrepair(cleaned))
  }
}

function sanitizeFilename(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[/\\]/g, '-')
    .replace(/[^a-z0-9_-]/g, '-')
  const compact = normalized.replace(/-+/g, '-').replace(/^[-_]+|[-_]+$/g, '')
  return compact || 'project-skill'
}

function finalizeSkillDraft(
  response: Partial<SkillDraft>,
  params: GenerateSkillDraftParams,
  fallbackBody?: string
): SkillDraft {
  const fallbackName = response.name?.trim() || params.name?.trim() || 'Project Skill'
  const fallbackDescription = response.description?.trim() || trimText(params.goal, 160) || 'Local project skill'
  const normalizedBody = response.body?.trim() || fallbackBody?.trim()
  const body =
    normalizedBody ||
    ['# Goal', params.goal.trim(), '', '# Instructions', '- Follow the current project context carefully.'].join('\n')

  return {
    filename: sanitizeFilename(response.filename || fallbackName),
    name: fallbackName,
    description: fallbackDescription,
    body
  }
}

function extractDraftFromPreview(preview: string, params: GenerateSkillDraftParams): Partial<SkillDraft> {
  const normalized = preview.trim()
  if (!normalized) {
    return {}
  }

  const filename =
    normalized.match(/^(?:\u6587\u4ef6\u540d|filename|file(?:name)?)\s*[:?]\s*(.+)$/im)?.[1]?.trim() || undefined
  const name = normalized.match(/^(?:\u540d\u79f0|name|skill name)\s*[:?]\s*(.+)$/im)?.[1]?.trim() || undefined
  const description =
    normalized.match(/^(?:\u7b80\u4ecb|\u63cf\u8ff0|description|summary)\s*[:?]\s*(.+)$/im)?.[1]?.trim() ||
    trimText(params.goal, 160)

  let body = normalized
  const lines = normalized.replace(/\r\n/g, '\n').split('\n')
  const bodyStartIndex = lines.findIndex((line) => {
    const trimmed = line
      .trim()
      .replace(/[?:]\s*$/, '')
      .toLowerCase()
    return trimmed === '\u6b63\u6587' || trimmed === '\u5185\u5bb9' || trimmed === 'body' || trimmed === 'instructions'
  })
  if (bodyStartIndex >= 0) {
    const candidateBody = lines
      .slice(bodyStartIndex + 1)
      .join('\n')
      .trim()
    if (candidateBody) {
      body = candidateBody
    }
  }

  return {
    filename,
    name,
    description,
    body
  }
}

function buildSkillDraftUserPrompt(params: GenerateSkillDraftParams): string {
  return [
    params.name ? `Suggested name: ${params.name}` : '',
    `Goal: ${params.goal}`,
    params.extraNotes ? `Extra notes: ${params.extraNotes}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

function handlePreviewChunk(chunk: Chunk, currentText: string, onPreview?: (preview: string) => void): string {
  if (chunk.type !== ChunkType.TEXT_DELTA) {
    return currentText
  }

  const model = getQuickModel() || getDefaultModel()
  const nextText = mergeStreamingText(currentText, chunk.text || '', model)
  onPreview?.(nextText)
  return nextText
}

function buildCandidateSnapshot(candidates: SkillMarketplaceEntry[]) {
  return candidates.slice(0, MAX_CANDIDATE_COUNT).map((candidate) => ({
    name: candidate.name,
    provider: candidate.provider,
    description: trimText(candidate.description, 240),
    category: candidate.category,
    tags: candidate.tags?.slice(0, 6) ?? [],
    installable: candidate.scopeInstallable.length > 0,
    stats: candidate.stats ?? {}
  }))
}

function buildInstalledSnapshot(installedSkills: ScopedInstalledSkill[]) {
  return installedSkills.slice(0, MAX_CANDIDATE_COUNT).map((skill) => ({
    name: skill.metadata.name || skill.filename,
    filename: skill.filename,
    description: trimText(skill.metadata.description, 180),
    provider: skill.metadata.sourcePath?.startsWith('marketplace:skill:') ? 'claude-plugins.dev' : 'local',
    tools: skill.metadata.tools ?? []
  }))
}

function normalizeRecommendationName(value: string): string {
  return value.trim().toLowerCase()
}

function rankFallbackCandidates(candidates: SkillMarketplaceEntry[]): SkillRecommendation[] {
  return [...candidates]
    .sort((left, right) => {
      const rightScore = (right.stats?.stars ?? 0) + (right.stats?.installs ?? 0) + (right.stats?.downloads ?? 0)
      const leftScore = (left.stats?.stars ?? 0) + (left.stats?.installs ?? 0) + (left.stats?.downloads ?? 0)
      if (left.scopeInstallable.length !== right.scopeInstallable.length) {
        return right.scopeInstallable.length - left.scopeInstallable.length
      }
      return rightScore - leftScore
    })
    .map((candidate) => ({
      name: candidate.name,
      reason: candidate.scopeInstallable.length > 0 ? '可直接安装，且热度较高。' : '适合作为发现候选，建议先查看详情。'
    }))
}

export function buildFallbackSkillRecommendations(params: {
  candidates: SkillMarketplaceEntry[]
  projectName?: string
  projectDescription?: string
  messages?: SkillChatMessage[]
}): SkillRecommendation[] {
  const merged: SkillRecommendation[] = []
  const ranked = rankFallbackCandidates(params.candidates)

  for (const recommendation of ranked) {
    if (
      merged.some((item) => normalizeRecommendationName(item.name) === normalizeRecommendationName(recommendation.name))
    ) {
      continue
    }
    merged.push(recommendation)
    if (merged.length >= 4) break
  }

  return merged.slice(0, 4)
}

async function requestStructuredResponse<T>(params: {
  projectId?: string
  systemPrompt: string
  userPrompt?: string
  messages?: SkillChatMessage[]
}): Promise<T> {
  if (params.messages && params.messages.length > 0) {
    const result = await EasyIdeaAiService.generateWithHistory({
      systemPrompt: params.systemPrompt,
      messages: params.messages,
      stream: false,
      projectId: params.projectId,
      moduleKey: 'all'
    })

    if (result.error) {
      throw result.error
    }

    return parseJsonResponse(result.text || '{}') as T
  }

  const result = await EasyIdeaAiService.generate({
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt || '请返回结果。',
    stream: false,
    projectId: params.projectId,
    moduleKey: 'all',
    allowLegacyFallback: false
  })

  if (result.error) {
    throw result.error
  }

  return parseJsonResponse(result.text || '{}') as T
}

export const SkillAiService = {
  async recommendSkills(params: RecommendSkillsParams): Promise<SkillAiResponse> {
    const targetLanguage = normalizeLanguage(params.userLanguage)
    const systemPrompt = [
      `你是 EasyIdea 的 Skills 推荐助手，请使用 ${targetLanguage} 输出。`,
      '你需要结合项目情况、已安装技能和候选市场技能，给出简短建议。',
      '只输出 JSON，不要输出 Markdown 代码块。',
      'JSON 结构必须为: {"reply": string, "recommendations": [{"name": string, "reason": string}], "suggestedQuery"?: string }。',
      `项目名称: ${params.projectName || '未命名项目'}`,
      `项目描述: ${trimText(params.projectDescription, 500) || '暂无描述'}`,
      `已安装技能: ${JSON.stringify(buildInstalledSnapshot(params.installedSkills))}`,
      `候选技能: ${JSON.stringify(buildCandidateSnapshot(params.candidates))}`
    ].join('\n')

    try {
      const response = await requestStructuredResponse<SkillAiResponse>({
        projectId: params.projectId,
        systemPrompt,
        userPrompt: '请挑选最值得推荐的 Skills。'
      })
      return {
        reply: response.reply || '我已为你挑选了一批值得优先关注的 Skills。',
        recommendations: Array.isArray(response.recommendations)
          ? response.recommendations.slice(0, 6)
          : buildFallbackSkillRecommendations(params),
        suggestedQuery: response.suggestedQuery
      }
    } catch (error) {
      logger.warn('Failed to recommend skills with AI, using fallback recommendations', {
        error: error instanceof Error ? error.message : String(error)
      })
      return {
        reply: '我先按可安装性和热度帮你挑了一批候选 Skills。',
        recommendations: buildFallbackSkillRecommendations(params)
      }
    }
  },

  async chatAboutSkills(params: ChatAboutSkillsParams): Promise<SkillAiResponse> {
    const targetLanguage = normalizeLanguage(params.userLanguage)
    const systemPrompt = [
      `你是 EasyIdea 的 Skills 顾问，请使用 ${targetLanguage} 回答。`,
      '你的任务是帮助用户理解、搜索、绑定、创建和使用 Skills。',
      '回复时先给自然语言建议，再给可执行的推荐清单。',
      '只输出 JSON，不要输出 Markdown 代码块。',
      'JSON 结构必须为: {"reply": string, "recommendations": [{"name": string, "reason": string}], "suggestedQuery"?: string }。',
      `项目名称: ${params.projectName || '未命名项目'}`,
      `项目描述: ${trimText(params.projectDescription, 500) || '暂无描述'}`,
      `已安装技能: ${JSON.stringify(buildInstalledSnapshot(params.installedSkills))}`,
      `候选技能: ${JSON.stringify(buildCandidateSnapshot(params.candidates))}`
    ].join('\n')

    try {
      const response = await requestStructuredResponse<SkillAiResponse>({
        projectId: params.projectId,
        systemPrompt,
        messages: params.messages
      })
      return {
        reply: response.reply || '我已经整理好了当前最相关的 Skills 建议。',
        recommendations: Array.isArray(response.recommendations)
          ? response.recommendations.slice(0, 6)
          : buildFallbackSkillRecommendations(params),
        suggestedQuery: response.suggestedQuery
      }
    } catch (error) {
      logger.warn('Failed to chat about skills with AI, using fallback response', {
        error: error instanceof Error ? error.message : String(error)
      })
      return {
        reply: '我先根据当前市场结果整理了一批可以优先查看的 Skills。',
        recommendations: buildFallbackSkillRecommendations(params)
      }
    }
  },

  async translateSkill(params: TranslateSkillParams): Promise<string> {
    const targetLanguage = normalizeLanguage(params.userLanguage)
    const systemPrompt = [
      `你是资深技术翻译，请把 Skill 内容翻译为 ${targetLanguage}。`,
      '保留标题层级、列表结构、术语和操作步骤；如果原文已经是目标语言，请做更自然的本地化改写。',
      '直接返回译文正文，不要添加额外说明。'
    ].join('\n')

    const userPrompt = [
      `标题: ${params.title}`,
      params.description ? `简介: ${params.description}` : '',
      params.content ? `正文:\n${trimText(params.content)}` : ''
    ]
      .filter(Boolean)
      .join('\n\n')

    const result = await EasyIdeaAiService.generate({
      systemPrompt,
      userPrompt,
      stream: false,
      projectId: params.projectId,
      moduleKey: 'all',
      allowLegacyFallback: false
    })

    if (result.error) {
      throw result.error
    }

    return (result.text || '').trim()
  },

  async generateSkillDraft(params: GenerateSkillDraftParams): Promise<SkillDraft> {
    const targetLanguage = normalizeLanguage(params.userLanguage)
    const userPrompt = buildSkillDraftUserPrompt(params)

    if (params.onStreamingPreview) {
      params.onStageChange?.('drafting')
      const previewSystemPrompt = [
        `You are EasyIdea's Skill drafting assistant. Reply in ${targetLanguage}.`,
        'Create a readable preview for a local project-level Skill first.',
        'Do not output JSON. Do not wrap the reply in code fences.',
        'Use this exact structure:',
        'Filename: <filename>',
        'Name: <name>',
        'Description: <one-line description>',
        '',
        'Body:',
        '<SKILL.md body in markdown>',
        '',
        'Keep the Skill concise, actionable, and safe. Do not include scripts, hooks, or lifecycle commands.',
        `Project name: ${params.projectName || 'Untitled project'}`,
        `Project description: ${trimText(params.projectDescription, 500) || 'No description'}`,
        `Target modules: ${params.moduleKeys.join(', ')}`
      ].join('\n')

      let previewText = ''
      const previewResult = await EasyIdeaAiService.generate({
        systemPrompt: previewSystemPrompt,
        userPrompt,
        stream: true,
        projectId: params.projectId,
        moduleKey: 'all',
        allowLegacyFallback: false,
        onChunk: (chunk) => {
          previewText = handlePreviewChunk(chunk, previewText, params.onStreamingPreview)
        }
      })

      if (previewResult.error) {
        throw previewResult.error
      }

      const finalPreview = (previewResult.text || previewText || '').trim()
      params.onStreamingPreview(finalPreview)
      params.onStageChange?.('structuring')

      const extractionPrompt = [
        `You are EasyIdea's Skill structuring assistant. Reply in ${targetLanguage}.`,
        'Convert the provided Skill preview into structured JSON.',
        'Output JSON only. Do not output Markdown code fences.',
        'JSON schema: {"filename": string, "name": string, "description": string, "body": string }.',
        'The body field must contain only the SKILL.md body without frontmatter.'
      ].join('\n')

      try {
        const response = await requestStructuredResponse<SkillDraft>({
          projectId: params.projectId,
          systemPrompt: extractionPrompt,
          userPrompt: `Please convert this Skill preview into JSON:\n\n${trimText(finalPreview)}`
        })
        return finalizeSkillDraft(response, params, extractDraftFromPreview(finalPreview, params).body)
      } catch (error) {
        logger.warn('Failed to structure streamed skill draft, falling back to preview parsing', {
          error: error instanceof Error ? error.message : String(error)
        })
        return finalizeSkillDraft(extractDraftFromPreview(finalPreview, params), params, finalPreview)
      }
    }

    const systemPrompt = [
      `You are EasyIdea's Skill drafting assistant. Reply in ${targetLanguage}.`,
      'Generate a local project-level Skill draft.',
      'Keep the Skill concise, actionable, and safe. Do not include scripts, hooks, or lifecycle commands.',
      'Output JSON only. Do not output Markdown code fences.',
      'JSON schema: {"filename": string, "name": string, "description": string, "body": string }.',
      'The body field must contain only the SKILL.md body without frontmatter.',
      `Project name: ${params.projectName || 'Untitled project'}`,
      `Project description: ${trimText(params.projectDescription, 500) || 'No description'}`,
      `Target modules: ${params.moduleKeys.join(', ')}`
    ].join('\n')

    const response = await requestStructuredResponse<SkillDraft>({
      projectId: params.projectId,
      systemPrompt,
      userPrompt
    })

    return finalizeSkillDraft(response, params)
  }
}
