import db from '@renderer/databases'
import i18n from '@renderer/i18n'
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

/** The names shown in the Claw's location chip, in the language of the interface. */
const text = (key: string, values?: Record<string, string>) =>
  i18n.t(`stayContext.${key}`, { ...values, interpolation: { escapeValue: false } })

const NAMED_MODULES = new Set([
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references',
  'authors',
  'journals',
  'git',
  'skills'
])

const SETTINGS_PAGES = new Map([
  ['general', 'settings_general'],
  ['provider', 'settings_provider'],
  ['research-claw', 'settings_claw']
])

const moduleLabelOf = (moduleKey: string) => (NAMED_MODULES.has(moduleKey) ? text(`module.${moduleKey}`) : null)

const splitPath = (pathname: string) => pathname.split('/').filter(Boolean)

const getProjectDisplayName = (projectName: string | null, projectId: string) =>
  projectName?.trim() || text('unnamed_project', { id: projectId })

const getDatahubItemTypeLabel = (type?: string | null) => {
  if (type === 'table') return text('type_table')
  if (type === 'figure') return text('type_figure')
  return text('type_chart')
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
    return createStayContext(normalizedPath, text('projects'))
  }

  if (segments[0] === 'project' && segments[1]) {
    const projectId = segments[1]
    const projectLabel = getProjectDisplayName((await db.projects.get(projectId))?.name || null, projectId)
    const projectTitle = text('project', { name: projectLabel })

    if (isDataHubEditorPath(normalizedPath)) {
      const itemId = segments[3]
      const item = itemId ? await db.datahub_items.get(itemId) : null
      const itemLabel = item?.name?.trim() || itemId || text('unnamed_chart')
      return createStayContext(
        normalizedPath,
        text('datahub_editor', {
          project: projectTitle,
          type: getDatahubItemTypeLabel(item?.type),
          name: itemLabel
        }),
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
      const sessionLabel = session?.journalName?.trim() || sessionId || text('unnamed_submission')
      return createStayContext(normalizedPath, text('submission', { project: projectTitle, name: sessionLabel }), {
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
      return createStayContext(normalizedPath, `${projectTitle} / ${moduleLabelOf('references')} / ${referenceLabel}`, {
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
      return createStayContext(normalizedPath, `${projectTitle} / ${moduleLabelOf('journals')} / ${entityLabel}`, {
        moduleKey: 'journals',
        projectId,
        projectLabel,
        entityType: 'journal-detail',
        entityId: projectSubTab.journalId,
        entityLabel
      })
    }

    const moduleKey = segments[2] || 'idea'
    const moduleLabel = moduleLabelOf(moduleKey) || decodePathSegment(moduleKey) || moduleKey
    return createStayContext(normalizedPath, `${projectTitle} / ${moduleLabel}`, {
      moduleKey,
      projectId,
      projectLabel
    })
  }

  if (segments[0] === 'settings') {
    const page = SETTINGS_PAGES.get(segments[1] || '')
    const sectionLabel = page ? text(page) : decodePathSegment(segments[1]) || text('settings')
    return createStayContext(normalizedPath, `${text('settings')} / ${sectionLabel}`)
  }

  if (normalizedPath === '/notes') return createStayContext(normalizedPath, text('notes'))

  return createStayContext(normalizedPath, decodePathSegment(segments.join(' / ')) || normalizedPath)
}
