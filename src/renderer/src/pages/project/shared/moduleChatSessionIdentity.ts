import { openCodeSurfaceSessionService } from '@renderer/services/OpenCodeSurfaceSessionService'

const MODEL_SCOPED_SESSION_MARKER = '::model:'
const SESSION_TITLE_SEPARATOR = ' · '
const MODULE_CHAT_DEFAULT_SESSION_LABELS = new Set([
  '会话',
  '新会话',
  '未命名会话',
  'session',
  'new session',
  'untitled'
])

/** 项目内各模块的中文名（会话历史里标注来源模块）；i18n key 为 moduleChat.session.module.<moduleType> */
export const MODULE_CHAT_MODULE_LABELS: Record<string, string> = {
  idea: '灵感图',
  coding: '实验代码',
  writing: '论文写作',
  report: '汇报',
  datahub: '图表',
  references: '参考文献',
  authors: '作者',
  journals: '期刊',
  journal_submission: '期刊',
  research: '科研全流程',
  git: 'Git',
  skills: '技能',
  memory: '记忆'
}

export type ParsedModuleChatSessionTitle = {
  displayTitle: string
  moduleType: string
  projectId: string
  /** 'default' 表示模块级会话；其余为对象级作用域（如 datahub-item:<id>、reference:<id>） */
  scopeKey: string
}

/**
 * 解析模块助手会话标题：EasyIdea · module-chat · <projectId> · <module>::<scope>[::model:…] · <显示名>
 * （兼容 <module>::vibe|plan::<scope> 旧格式）。不是模块助手会话时返回 null。
 */
export function parseModuleChatSessionTitle(title: string): ParsedModuleChatSessionTitle | null {
  const segments = String(title || '')
    .trim()
    .split(SESSION_TITLE_SEPARATOR)
  if (segments.length < 4 || segments[0] !== 'EasyIdea' || segments[1] !== 'module-chat') {
    return null
  }

  const projectId = segments[2].trim()
  let scopeSegment = segments[3].trim()
  const modelMarkerIndex = scopeSegment.indexOf(MODEL_SCOPED_SESSION_MARKER)
  if (modelMarkerIndex >= 0) {
    scopeSegment = scopeSegment.slice(0, modelMarkerIndex)
  }
  const parts = scopeSegment.split('::')
  const moduleType = parts[0]?.trim()
  if (!projectId || !moduleType) {
    return null
  }

  const scopeParts = parts.length >= 3 && (parts[1] === 'vibe' || parts[1] === 'plan') ? parts.slice(2) : parts.slice(1)
  return {
    displayTitle: segments.slice(4).join(SESSION_TITLE_SEPARATOR).trim(),
    moduleType,
    projectId,
    scopeKey: scopeParts.join('::').trim() || 'default'
  }
}

/** 某项目下所有模块助手会话共有的标题前缀（用于项目级会话历史） */
export function buildModuleChatProjectSessionTitlePrefix(projectId: string) {
  return ['EasyIdea', 'module-chat', projectId, ''].join(SESSION_TITLE_SEPARATOR)
}

export function buildModuleChatSurfaceScopeKey(moduleType: string, scopeKey?: string, modelId?: string) {
  void modelId
  return [moduleType, String(scopeKey || '').trim() || 'default'].join('::')
}

export function buildLegacyModuleChatSurfaceScopeKeys(moduleType: string, scopeKey?: string) {
  return [
    [moduleType, 'vibe', String(scopeKey || '').trim() || 'default'].join('::'),
    [moduleType, 'plan', String(scopeKey || '').trim() || 'default'].join('::')
  ]
}

function buildLegacyModuleChatSessionTitlePrefixes(projectId: string, moduleType: string, scopeKey?: string) {
  return buildLegacyModuleChatSurfaceScopeKeys(moduleType, scopeKey).map((legacyScopeKey) =>
    openCodeSurfaceSessionService.buildSessionTitle('module-chat', {
      projectId,
      scopeKey: legacyScopeKey
    })
  )
}

function buildModuleChatSessionTitlePrefix(projectId: string, moduleType: string, scopeKey?: string) {
  return openCodeSurfaceSessionService.buildSessionTitle('module-chat', {
    projectId,
    scopeKey: buildModuleChatSurfaceScopeKey(moduleType, scopeKey)
  })
}

export function buildModuleChatScopedSessionTitle(
  projectId: string,
  moduleType: string,
  scopeKey: string | undefined,
  displayTitle: string
) {
  const prefix = buildModuleChatSessionTitlePrefix(projectId, moduleType, scopeKey)
  const normalizedDisplayTitle = String(displayTitle || '').trim()
  return [prefix, normalizedDisplayTitle || '会话'].join(SESSION_TITLE_SEPARATOR)
}

function titleMatchesExactScopePrefix(title: string, prefix: string) {
  return title === prefix || title.startsWith(`${prefix}${SESSION_TITLE_SEPARATOR}`)
}

function normalizeModelScopedModuleChatTitle(title: string, currentPrefix: string) {
  const modelScopedPrefix = `${currentPrefix}${MODEL_SCOPED_SESSION_MARKER}`
  if (!title.startsWith(modelScopedPrefix)) {
    return null
  }

  const nextSeparatorIndex = title.indexOf(SESSION_TITLE_SEPARATOR, modelScopedPrefix.length)
  if (nextSeparatorIndex < 0) {
    return currentPrefix
  }

  return `${currentPrefix}${title.slice(nextSeparatorIndex)}`
}

export function isModuleChatSessionTitleForScope(
  title: string,
  projectId: string,
  moduleType: string,
  scopeKey?: string
) {
  const normalizedTitle = String(title || '').trim()
  if (!normalizedTitle) {
    return false
  }

  const currentPrefix = buildModuleChatSessionTitlePrefix(projectId, moduleType, scopeKey)
  if (
    titleMatchesExactScopePrefix(normalizedTitle, currentPrefix) ||
    normalizedTitle.startsWith(`${currentPrefix}${MODEL_SCOPED_SESSION_MARKER}`)
  ) {
    return true
  }

  return buildLegacyModuleChatSessionTitlePrefixes(projectId, moduleType, scopeKey).some((legacyPrefix) =>
    titleMatchesExactScopePrefix(normalizedTitle, legacyPrefix)
  )
}

export function normalizeModuleChatSessionTitle(
  title: string,
  projectId: string,
  moduleType: string,
  scopeKey?: string,
  modelId?: string
) {
  const normalizedTitle = String(title || '').trim()
  if (!normalizedTitle) {
    return normalizedTitle
  }

  void modelId
  const currentPrefix = buildModuleChatSessionTitlePrefix(projectId, moduleType, scopeKey)
  if (titleMatchesExactScopePrefix(normalizedTitle, currentPrefix)) {
    return normalizedTitle
  }

  const modelScopedTitle = normalizeModelScopedModuleChatTitle(normalizedTitle, currentPrefix)
  if (modelScopedTitle) {
    return modelScopedTitle
  }

  const matchedLegacyPrefix = buildLegacyModuleChatSessionTitlePrefixes(projectId, moduleType, scopeKey).find(
    (prefix) => titleMatchesExactScopePrefix(normalizedTitle, prefix)
  )
  if (matchedLegacyPrefix) {
    return `${currentPrefix}${normalizedTitle.slice(matchedLegacyPrefix.length)}`
  }

  return normalizedTitle
}

export function extractModuleChatSessionDisplayTitle(
  title: string,
  projectId: string,
  moduleType: string,
  scopeKey?: string,
  fallback = '新会话'
) {
  const normalizedTitle = normalizeModuleChatSessionTitle(title, projectId, moduleType, scopeKey).trim()
  if (!normalizedTitle) {
    return fallback
  }

  const prefix = buildModuleChatSessionTitlePrefix(projectId, moduleType, scopeKey)
  const prefixSuffix = normalizedTitle.slice(prefix.length)
  // 其他模块的会话（在当前模块里接着聊时）同样只显示名称部分，不显示整串内部前缀
  const rawDisplayTitle = titleMatchesExactScopePrefix(normalizedTitle, prefix)
    ? (prefixSuffix.startsWith(SESSION_TITLE_SEPARATOR)
        ? prefixSuffix.slice(SESSION_TITLE_SEPARATOR.length)
        : prefixSuffix
      ).trim()
    : (parseModuleChatSessionTitle(normalizedTitle)?.displayTitle ?? normalizedTitle)
  if (!rawDisplayTitle) {
    return fallback
  }

  const lowerDisplayTitle = rawDisplayTitle.toLowerCase()
  if (
    MODULE_CHAT_DEFAULT_SESSION_LABELS.has(lowerDisplayTitle) ||
    /^(会话|新会话|未命名会话|session|new session|untitled)\s*[·,，-]/i.test(rawDisplayTitle)
  ) {
    return fallback
  }

  return rawDisplayTitle
}

/**
 * 手动改名时的新标题：来自本项目其他模块的会话保留它原来的模块/作用域前缀（改名不应把会话
 * "搬"到当前模块），其余情况按当前模块/作用域加前缀。
 */
export function buildRenamedModuleChatSessionTitle(
  currentTitle: string,
  nextDisplayTitle: string,
  projectId: string,
  moduleType: string,
  scopeKey?: string
) {
  const parsed = parseModuleChatSessionTitle(currentTitle)
  if (
    parsed &&
    parsed.projectId === projectId &&
    !isModuleChatSessionTitleForScope(currentTitle, projectId, moduleType, scopeKey)
  ) {
    return buildModuleChatScopedSessionTitle(projectId, parsed.moduleType, parsed.scopeKey, nextDisplayTitle)
  }

  return buildModuleChatScopedSessionTitle(projectId, moduleType, scopeKey, nextDisplayTitle)
}

export function isDefaultModuleChatSessionTitle(
  title: string,
  projectId: string,
  moduleType: string,
  scopeKey?: string
) {
  const displayTitle = extractModuleChatSessionDisplayTitle(title, projectId, moduleType, scopeKey, '').trim()
  if (!displayTitle) {
    return true
  }

  const lowerDisplayTitle = displayTitle.toLowerCase()
  return (
    MODULE_CHAT_DEFAULT_SESSION_LABELS.has(lowerDisplayTitle) ||
    /^(会话|新会话|未命名会话|session|new session|untitled)\s*[·,，-]/i.test(displayTitle)
  )
}
