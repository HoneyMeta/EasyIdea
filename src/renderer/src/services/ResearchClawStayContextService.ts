import db from '@renderer/databases'
import {
  isDataHubEditorPath,
  isJournalSubmissionPath,
  parseProjectSubTabPath
} from '@renderer/pages/project/projectSubTabRoutes'

export interface ResearchClawStayContext {
  route: string | null
  moduleKey: string | null
  projectId: string | null
  projectLabel: string | null
  entityType: string | null
  entityId: string | null
  entityLabel: string | null
  label: string | null
  promptContext: string | null
}

const PROJECT_MODULE_LABELS: Record<string, string> = {
  idea: '灵感图',
  coding: '实验代码',
  writing: '论文写作',
  report: '一秒报告',
  datahub: '图表中心',
  references: '参考文献',
  authors: '作者信息',
  journals: '期刊模块',
  git: '项目 Git',
  skills: '技能'
}

const SETTINGS_LABELS: Record<string, string> = {
  general: '通用设置',
  provider: '模型设置',
  'research-claw': '科研Claw 设置'
}

const splitPath = (pathname: string) => pathname.split('/').filter(Boolean)

const getProjectDisplayName = (projectName: string | null, projectId: string) =>
  projectName?.trim() || `项目 ${projectId}`

const getDatahubItemTypeLabel = (type?: string | null) => {
  if (type === 'table') return '表格'
  if (type === 'figure') return '图片'
  return '图表'
}

const decodePathSegment = (value?: string | null) => {
  if (!value) {
    return null
  }

  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const buildPromptContext = (label: string | null, route: string) => {
  if (!label) return null

  return [
    '以下是当前本地用户在 EasyIdea 主界面的停留位置：',
    `- 当前停留：${label}`,
    `- 当前路由：${route}`,
    '如果用户在科研Claw小窗或通用AI对话里直接说“继续”“改一下”“帮我补充一下”等省略对象的话，优先理解为针对这个当前停留页面或其正在查看的对象。'
  ].join('\n')
}

const createStayContext = (
  route: string,
  label: string | null,
  options?: {
    moduleKey?: string | null
    projectId?: string | null
    projectLabel?: string | null
    entityType?: string | null
    entityId?: string | null
    entityLabel?: string | null
  }
): ResearchClawStayContext => ({
  route,
  moduleKey: options?.moduleKey ?? null,
  projectId: options?.projectId ?? null,
  projectLabel: options?.projectLabel ?? null,
  entityType: options?.entityType ?? null,
  entityId: options?.entityId ?? null,
  entityLabel: options?.entityLabel ?? null,
  label,
  promptContext: buildPromptContext(label, route)
})

export function applyStayContextEntity(
  context: ResearchClawStayContext,
  entity?: {
    entityType?: string | null
    entityId?: string | null
    entityLabel?: string | null
  } | null
): ResearchClawStayContext {
  const entityLabel = entity?.entityLabel?.trim() || null
  const nextLabel = entityLabel && context.label ? `${context.label} / ${entityLabel}` : context.label

  return {
    ...context,
    entityType: entity?.entityType ?? null,
    entityId: entity?.entityId ?? null,
    entityLabel,
    label: nextLabel,
    promptContext: buildPromptContext(nextLabel, context.route || '/')
  }
}

export async function resolveResearchClawStayContext(pathname: string): Promise<ResearchClawStayContext> {
  const normalizedPath = pathname || '/'
  const segments = splitPath(normalizedPath)

  if (segments.length === 0 || normalizedPath === '/' || normalizedPath === '/projects') {
    return createStayContext(normalizedPath, '项目列表')
  }

  if (segments[0] === 'project' && segments[1]) {
    const projectId = segments[1]
    const projectLabel = getProjectDisplayName((await db.projects.get(projectId))?.name || null, projectId)

    if (isDataHubEditorPath(normalizedPath)) {
      const itemId = segments[3]
      const item = itemId ? await db.datahub_items.get(itemId) : null
      const itemLabel = item?.name?.trim() || itemId || '未命名图表'
      return createStayContext(
        normalizedPath,
        `项目《${projectLabel}》的${getDatahubItemTypeLabel(item?.type)}《${itemLabel}》编辑器`,
        {
          moduleKey: 'datahub',
          projectId,
          projectLabel,
          entityType: 'datahub-item',
          entityId: itemId || null,
          entityLabel: itemLabel
        }
      )
    }

    if (isJournalSubmissionPath(normalizedPath)) {
      const sessionId = segments[4]
      const session = sessionId ? await db.journal_submission_sessions.get(sessionId) : null
      const sessionLabel = session?.journalName?.trim() || sessionId || '投稿会话'
      return createStayContext(normalizedPath, `项目《${projectLabel}》的期刊投稿《${sessionLabel}》`, {
        moduleKey: 'journals',
        projectId,
        projectLabel,
        entityType: 'journal-submission-session',
        entityId: sessionId || null,
        entityLabel: sessionLabel
      })
    }

    const projectSubTab = parseProjectSubTabPath(normalizedPath)
    if (projectSubTab?.kind === 'reference-viewer') {
      const reference = await db.references.get(projectSubTab.referenceId)
      const referenceLabel = reference?.title?.trim() || projectSubTab.referenceId
      return createStayContext(normalizedPath, `项目《${projectLabel}》 / 参考文献 / ${referenceLabel}`, {
        moduleKey: 'references',
        projectId,
        projectLabel,
        entityType: 'reference',
        entityId: projectSubTab.referenceId,
        entityLabel: referenceLabel
      })
    }

    if (projectSubTab?.kind === 'journal-detail') {
      const journalSlug = decodePathSegment(segments[5])
      const entityLabel = journalSlug || projectSubTab.journalId
      return createStayContext(normalizedPath, `项目《${projectLabel}》 / 期刊模块 / ${entityLabel}`, {
        moduleKey: 'journals',
        projectId,
        projectLabel,
        entityType: 'journal-detail',
        entityId: projectSubTab.journalId,
        entityLabel
      })
    }

    const moduleKey = segments[2] || 'idea'
    const moduleLabel = PROJECT_MODULE_LABELS[moduleKey] || decodePathSegment(moduleKey) || moduleKey
    return createStayContext(normalizedPath, `项目《${projectLabel}》 / ${moduleLabel}`, {
      moduleKey,
      projectId,
      projectLabel
    })
  }

  if (segments[0] === 'settings') {
    const sectionLabel = SETTINGS_LABELS[segments[1] || ''] || decodePathSegment(segments[1]) || '设置'
    return createStayContext(normalizedPath, `设置 / ${sectionLabel}`)
  }

  return createStayContext(normalizedPath, decodePathSegment(segments.join(' / ')) || normalizedPath)
}
