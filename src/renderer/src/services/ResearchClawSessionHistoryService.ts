import type { ResearchClawSessionMetadata } from './ResearchClawSessionMetadataService'

type ResearchClawSessionHistoryScope = 'deleted' | 'directory' | 'global' | 'project' | 'system'

export type ResearchClawHistoryTopicLike = {
  id: string
  name: string
  researchClawMetadata?: ResearchClawSessionMetadata
  sessionDirectory?: string
  sessionProjectID?: string
  updatedAt?: string
}

export type ResearchClawSessionHistoryStatus = {
  label?: string
  tone?: 'idle' | 'permission' | 'question' | 'running'
}

export type ResearchClawSessionHistoryItem<T extends ResearchClawHistoryTopicLike = ResearchClawHistoryTopicLike> = {
  canCreateSession: boolean
  groupKey: string
  groupLabel: string
  groupScope: ResearchClawSessionHistoryScope
  groupSubtitle?: string
  groupWorkingDirectory?: string
  pinned: boolean
  projectId?: string
  status?: ResearchClawSessionHistoryStatus
  topic: T
  updatedAtMs: number
}

export type ResearchClawSessionHistoryGroup<T extends ResearchClawHistoryTopicLike = ResearchClawHistoryTopicLike> = {
  canCreateSession: boolean
  items: ResearchClawSessionHistoryItem<T>[]
  key: string
  label: string
  projectId?: string
  scope: ResearchClawSessionHistoryScope
  subtitle?: string
  updatedAtMs: number
  workingDirectory?: string
}

export type ResearchClawSessionHistoryGroups<T extends ResearchClawHistoryTopicLike = ResearchClawHistoryTopicLike> = {
  groups: ResearchClawSessionHistoryGroup<T>[]
  pinned: ResearchClawSessionHistoryItem<T>[]
}

export type ResearchClawSessionHistoryProjectLike = {
  dataPath?: string
  id: string
  name?: string
}

export type ResearchClawSessionHistoryOptions = {
  activeTopicId?: string
  projects?: ResearchClawSessionHistoryProjectLike[]
  projectsLoaded?: boolean
}

type ResearchClawGroupInfo = {
  canCreateSession: boolean
  key: string
  label: string
  projectId?: string
  scope: ResearchClawSessionHistoryScope
  subtitle?: string
  workingDirectory?: string
}

const parseTime = (value?: string) => {
  if (!value) {
    return 0
  }

  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const getDirectoryLabel = (directory?: string) => {
  const trimmed = directory?.trim()
  if (!trimmed) {
    return ''
  }

  const normalized = trimmed.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).filter(Boolean).pop() || normalized
}

const isEasyIdeaUserDataDirectory = (directory?: string) => {
  const label = getDirectoryLabel(directory).toLowerCase()
  return label === 'easyidea' || label === 'easyideadev'
}

const getProjectById = (options: ResearchClawSessionHistoryOptions | undefined, projectId?: string) => {
  if (!projectId) {
    return undefined
  }

  return options?.projects?.find((project) => project.id === projectId)
}

const getDeletedProjectGroupInfo = (): ResearchClawGroupInfo => ({
  canCreateSession: false,
  key: 'deleted-project',
  label: '已删除项目',
  scope: 'deleted' as const
})

const getGlobalGroupInfo = (): ResearchClawGroupInfo => ({
  canCreateSession: true,
  key: 'global',
  label: '全局',
  scope: 'global' as const
})

const getSystemGroupInfo = (): ResearchClawGroupInfo => ({
  canCreateSession: true,
  key: 'system',
  label: '系统',
  scope: 'system' as const
})

const getProjectGroupInfo = (
  topic: ResearchClawHistoryTopicLike,
  projectId: string,
  label: string,
  options?: ResearchClawSessionHistoryOptions
): ResearchClawGroupInfo => {
  const project = getProjectById(options, projectId)
  const fallbackLabel = label.trim()
  if (options?.projectsLoaded && !project && !fallbackLabel) {
    return getDeletedProjectGroupInfo()
  }

  return {
    canCreateSession: true,
    key: `project:${projectId}`,
    label: project?.name?.trim() || fallbackLabel || projectId,
    projectId,
    scope: 'project' as const,
    workingDirectory: project?.dataPath || topic.researchClawMetadata?.boundWorkingDirectory
  }
}

const hasBindingChangedAfterLastMessage = (metadata?: ResearchClawSessionMetadata) => {
  const lastContext = metadata?.lastMessageContext
  if (!metadata || !lastContext) {
    return false
  }

  const metadataUpdatedAtMs = parseTime(metadata.updatedAt)
  const lastContextSentAtMs = parseTime(lastContext.sentAt)
  if (!metadataUpdatedAtMs || !lastContextSentAtMs || metadataUpdatedAtMs <= lastContextSentAtMs) {
    return false
  }

  if (metadata.boundScope === 'global') {
    return lastContext.scope !== 'global'
  }

  if (metadata.boundScope === 'system') {
    return lastContext.scope !== 'system'
  }

  if (metadata.boundScope === 'project' && metadata.boundProjectId) {
    return lastContext.scope !== 'project' || metadata.boundProjectId !== lastContext.projectId
  }

  return false
}

const getGroupInfo = (
  topic: ResearchClawHistoryTopicLike,
  options?: ResearchClawSessionHistoryOptions
): ResearchClawGroupInfo => {
  const metadata = topic.researchClawMetadata
  const lastContext = metadata?.lastMessageContext
  const bindingChangedAfterLastMessage = hasBindingChangedAfterLastMessage(metadata)

  if (bindingChangedAfterLastMessage && metadata?.boundScope === 'global') {
    return getGlobalGroupInfo()
  }

  if (bindingChangedAfterLastMessage && metadata?.boundScope === 'system') {
    return getSystemGroupInfo()
  }

  if (bindingChangedAfterLastMessage && metadata?.boundScope === 'project' && metadata.boundProjectId) {
    return getProjectGroupInfo(topic, metadata.boundProjectId, metadata.boundProjectName || '', options)
  }

  if (lastContext?.scope === 'project' && lastContext.projectId) {
    return getProjectGroupInfo(
      topic,
      lastContext.projectId,
      lastContext.projectName || lastContext.label || '',
      options
    )
  }

  if (lastContext?.scope === 'global') {
    return getGlobalGroupInfo()
  }

  if (lastContext?.scope === 'system') {
    return getSystemGroupInfo()
  }

  if (metadata?.boundScope === 'project' && metadata.boundProjectId) {
    return getProjectGroupInfo(topic, metadata.boundProjectId, metadata.boundProjectName || '', options)
  }

  if (metadata?.boundScope === 'global') {
    return getGlobalGroupInfo()
  }

  if (metadata?.boundScope === 'system') {
    return getSystemGroupInfo()
  }

  // OpenCode's own project id (a hash of the repository, or "global") names a group only when it is an
  // EasyIdea project or the session carries a project name; otherwise the folder below names it
  if (topic.sessionProjectID && (getProjectById(options, topic.sessionProjectID) || metadata?.boundProjectName)) {
    return getProjectGroupInfo(topic, topic.sessionProjectID, metadata?.boundProjectName || '', options)
  }

  const directoryLabel = getDirectoryLabel(topic.sessionDirectory)
  if (directoryLabel) {
    if (isEasyIdeaUserDataDirectory(topic.sessionDirectory)) {
      return getDeletedProjectGroupInfo()
    }

    return {
      canCreateSession: false,
      key: `directory:${topic.sessionDirectory}`,
      label: directoryLabel,
      scope: 'directory' as const,
      workingDirectory: topic.sessionDirectory
    }
  }

  return getGlobalGroupInfo()
}

const compareHistoryItems = <T extends ResearchClawHistoryTopicLike>(
  left: ResearchClawSessionHistoryItem<T>,
  right: ResearchClawSessionHistoryItem<T>,
  activeTopicId?: string
) => {
  if (activeTopicId && left.topic.id !== right.topic.id) {
    if (left.topic.id === activeTopicId) {
      return -1
    }
    if (right.topic.id === activeTopicId) {
      return 1
    }
  }

  if (left.pinned !== right.pinned) {
    return left.pinned ? -1 : 1
  }

  return right.updatedAtMs - left.updatedAtMs
}

export function buildResearchClawSessionHistoryGroups<T extends ResearchClawHistoryTopicLike>(
  topics: T[],
  getStatus?: (topic: T) => ResearchClawSessionHistoryStatus | undefined,
  options?: ResearchClawSessionHistoryOptions
): ResearchClawSessionHistoryGroups<T> {
  const items = topics.map<ResearchClawSessionHistoryItem<T>>((topic) => {
    const groupInfo = getGroupInfo(topic, options)
    const metadataUpdatedAtMs = parseTime(topic.researchClawMetadata?.updatedAt)
    const topicUpdatedAtMs = parseTime(topic.updatedAt)
    return {
      canCreateSession: groupInfo.canCreateSession,
      groupKey: groupInfo.key,
      groupLabel: groupInfo.label,
      groupScope: groupInfo.scope,
      groupSubtitle: groupInfo.subtitle,
      groupWorkingDirectory: groupInfo.workingDirectory,
      pinned: !!topic.researchClawMetadata?.pinned,
      projectId: groupInfo.projectId,
      status: getStatus?.(topic),
      topic,
      updatedAtMs: Math.max(metadataUpdatedAtMs, topicUpdatedAtMs)
    }
  })

  const pinned = items
    .filter((item) => item.pinned)
    .sort((left, right) => compareHistoryItems(left, right, options?.activeTopicId))
  const groupMap = new Map<string, ResearchClawSessionHistoryGroup<T>>()

  for (const item of items) {
    if (item.pinned) {
      continue
    }

    const existing = groupMap.get(item.groupKey)
    if (existing) {
      existing.items.push(item)
      existing.updatedAtMs = Math.max(existing.updatedAtMs, item.updatedAtMs)
      continue
    }

    groupMap.set(item.groupKey, {
      canCreateSession: item.canCreateSession,
      items: [item],
      key: item.groupKey,
      label: item.groupLabel,
      projectId: item.projectId,
      scope: item.groupScope,
      subtitle: item.groupSubtitle,
      updatedAtMs: item.updatedAtMs,
      workingDirectory: item.groupWorkingDirectory
    })
  }

  for (const project of options?.projects ?? []) {
    const key = `project:${project.id}`
    if (groupMap.has(key)) {
      continue
    }

    groupMap.set(key, {
      canCreateSession: true,
      items: [],
      key,
      label: project.name?.trim() || '未命名项目',
      projectId: project.id,
      scope: 'project',
      updatedAtMs: 0,
      workingDirectory: project.dataPath
    })
  }

  if (!groupMap.has('global')) {
    groupMap.set('global', {
      canCreateSession: true,
      items: [],
      key: 'global',
      label: '全局',
      scope: 'global',
      updatedAtMs: 0
    })
  }

  if (!groupMap.has('system')) {
    groupMap.set('system', {
      canCreateSession: true,
      items: [],
      key: 'system',
      label: '系统',
      scope: 'system',
      updatedAtMs: 0
    })
  }

  const groups = [...groupMap.values()]
    .map((group) => ({
      ...group,
      items: group.items.sort((left, right) => compareHistoryItems(left, right, options?.activeTopicId))
    }))
    .sort((left, right) => {
      if (left.updatedAtMs !== right.updatedAtMs) {
        return right.updatedAtMs - left.updatedAtMs
      }

      return left.label.localeCompare(right.label, 'zh-CN')
    })

  return { groups, pinned }
}
