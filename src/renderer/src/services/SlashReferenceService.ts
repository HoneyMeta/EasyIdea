import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type { ProjectModuleKey, ScopedInstalledSkill, SkillScope } from '@renderer/types'

import { BUILTIN_LITERATURE_SKILL_FILENAME, ensureBuiltInModuleSkills } from './BuiltInSkillService'
import { CodingWorkspaceGateway } from './CodingWorkspaceGateway'
import { CrossModuleService } from './CrossModuleService'
import { ScopedSkillService } from './ScopedSkillService'
import { SkillBindingService } from './SkillBindingService'

const logger = loggerService.withContext('SlashReferenceService')

export type SlashReferenceModule =
  | 'idea'
  | 'coding'
  | 'writing'
  | 'report'
  | 'research'
  | 'datahub'
  | 'references'
  | 'skills'

export interface SlashReferenceIndexItem {
  key: string
  moduleType: SlashReferenceModule
  itemId: string
  title: string
  subtitle?: string
  description?: string
  contextText?: string
  metadata?: Record<string, unknown>
  scope?: SkillScope
  filename?: string
  // 仅 Skills 条目：该技能绑定的模块（用于 / 菜单里 Skills 的二级"按模块"分类）。
  skillModuleKeys?: ProjectModuleKey[]
}

const MODULE_LABELS: Record<SlashReferenceModule, string> = {
  idea: '一秒灵感',
  coding: '一秒编程',
  writing: '一秒写作',
  report: '一秒报告',
  research: '科研 Claw',
  datahub: '图表',
  references: '核心文献',
  skills: 'Skills'
}

function trimText(text: string | undefined, maxChars = 320): string {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized) return ''
  return normalized.length > maxChars ? `${normalized.slice(0, maxChars)}…` : normalized
}

function getDisplayFileName(filePath: string | undefined): string {
  const normalized = String(filePath || '').trim()
  if (!normalized) return ''
  return normalized.split(/[\\/]/).pop() || normalized
}

async function loadBuiltInLiteratureSkillSnippet(): Promise<string> {
  try {
    const content = await ScopedSkillService.readContent({
      scope: 'global',
      filename: BUILTIN_LITERATURE_SKILL_FILENAME
    })
    return trimText(content, 600)
  } catch (error) {
    logger.warn('Load built-in literature skill for slash context failed', error as Error)
    return ''
  }
}

function getWritingItemLabel(itemType: string): string {
  switch (itemType) {
    case 'main':
      return '主文档'
    case 'cover_letter':
      return 'Cover Letter'
    case 'response':
      return 'Response'
    case 'supplementary':
      return '补充材料'
    default:
      return itemType || '写作条目'
  }
}

function getReportItemLabel(itemType: string): string {
  switch (itemType) {
    case 'main':
      return '主汇报 PPT'
    case 'reference_ppt':
      return '文献汇报 PPT'
    case 'slides':
      return 'Slides'
    default:
      return itemType || '报告条目'
  }
}

function getDatahubTypeLabel(type: string): string {
  switch (type) {
    case 'chart':
      return '图表'
    case 'table':
      return '表格'
    case 'figure':
      return '示意图'
    default:
      return type || '图表条目'
  }
}

function getSlideCount(slidesJson?: string): number {
  if (!slidesJson) return 0
  try {
    const parsed = JSON.parse(slidesJson)
    return Array.isArray(parsed?.slides) ? parsed.slides.length : 0
  } catch {
    return 0
  }
}

function buildSkillIndexEntries(
  skills: ScopedInstalledSkill[],
  scope: SkillScope,
  moduleKeysByFilename: Map<string, ProjectModuleKey[]>
): SlashReferenceIndexItem[] {
  return skills.map((skill) => ({
    key: `skills:${scope}:${skill.filename}`,
    moduleType: 'skills',
    itemId: skill.filename,
    title: skill.metadata.name || skill.filename,
    subtitle: `${scope === 'project' ? '项目' : '全局'} Skill`,
    description: trimText(skill.metadata.description, 140),
    scope,
    filename: skill.filename,
    // 没有绑定记录的技能默认归到 'all'（全局/通用），保证一定能落到某个二级模块分类下。
    skillModuleKeys: moduleKeysByFilename.get(skill.filename)?.length
      ? moduleKeysByFilename.get(skill.filename)!
      : ['all']
  }))
}

export async function loadSlashReferenceIndex(projectId: string): Promise<SlashReferenceIndexItem[]> {
  await ensureBuiltInModuleSkills().catch((error) => {
    logger.warn('Ensure built-in skills for slash index failed', error as Error)
  })

  const [project, ideaMaps, writingItems, reportItems, datahubItems, references, researchWorkflowRuns] =
    await Promise.all([
      db.projects.get(projectId),
      db.idea_maps.where('projectId').equals(projectId).toArray(),
      db.writing_items.where('projectId').equals(projectId).toArray(),
      db.report_items.where('projectId').equals(projectId).toArray(),
      db.datahub_items.where('projectId').equals(projectId).toArray(),
      db.references.where('projectId').equals(projectId).toArray(),
      db.research_workflow_runs.where('projectId').equals(projectId).toArray()
    ])

  const [projectSkills, globalSkills, projectBindings, globalBindings] = await Promise.all([
    ScopedSkillService.listInstalled({ scope: 'project', projectId }).catch((error) => {
      logger.warn('Load project skills for slash index failed', error as Error)
      return [] as ScopedInstalledSkill[]
    }),
    ScopedSkillService.listInstalled({ scope: 'global' }).catch((error) => {
      logger.warn('Load global skills for slash index failed', error as Error)
      return [] as ScopedInstalledSkill[]
    }),
    SkillBindingService.listProjectBindings(projectId).catch(() => []),
    SkillBindingService.listGlobalBindings().catch(() => [])
  ])

  const projectModuleKeysByFilename = new Map<string, ProjectModuleKey[]>(
    projectBindings.map((binding) => [binding.filename, binding.moduleKeys] as [string, ProjectModuleKey[]])
  )
  const globalModuleKeysByFilename = new Map<string, ProjectModuleKey[]>(
    globalBindings.map((binding) => [binding.filename, binding.moduleKeys] as [string, ProjectModuleKey[]])
  )

  const entries: SlashReferenceIndexItem[] = [
    {
      key: 'coding:project-summary',
      moduleType: 'coding',
      itemId: 'project-summary',
      title: '代码目录',
      subtitle: project?.dataPath ? `${project.dataPath}/codes` : '整个项目代码结构',
      description: '引用当前项目代码结构与关键文件概览'
    },
    ...ideaMaps.map((map) => ({
      key: `idea:${map.id}`,
      moduleType: 'idea' as const,
      itemId: map.id,
      title: map.title || '未命名导图',
      subtitle: `${map.mode || 'normal'} 导图`,
      description: '引用灵感导图的主支路与关键节点'
    })),
    ...writingItems.map((item) => ({
      key: `writing:${item.id}`,
      moduleType: 'writing' as const,
      itemId: item.id,
      title: getWritingItemLabel(item.itemType),
      subtitle: item.filePath ? `${item.filePath}/main.tex` : item.itemType,
      description: '引用写作文档内容与 LaTeX 路径'
    })),
    ...reportItems.map((item) => ({
      key: `report:${item.id}`,
      moduleType: 'report' as const,
      itemId: item.id,
      title: item.title || getReportItemLabel(item.itemType),
      subtitle: `${getReportItemLabel(item.itemType)} · ${getSlideCount(item.slidesJson)} 页`,
      description: '引用报告页目录与重点页摘要'
    })),
    ...researchWorkflowRuns.map((run) => ({
      key: `research:${run.id}`,
      moduleType: 'research' as const,
      itemId: run.id,
      title: run.title || '科研工作流运行',
      subtitle: `${run.status} · 阶段 ${run.currentStageId ?? '-'}`,
      description: trimText(run.kickoffPrompt, 140) || '引用科研 Claw 的阶段状态、门控与产物落地情况'
    })),
    ...datahubItems.map((item) => ({
      key: `datahub:${item.id}`,
      moduleType: 'datahub' as const,
      itemId: item.id,
      title: item.name || '未命名图表',
      subtitle: getDatahubTypeLabel(item.type),
      description: trimText(item.description, 140) || '引用图表条目、PNG 路径和关联数据'
    })),
    ...references.map((ref) => ({
      key: `references:${ref.id}`,
      moduleType: 'references' as const,
      itemId: ref.id,
      title: ref.title || '未命名文献',
      subtitle: ref.venue || '核心文献',
      description: trimText(ref.aiSummary || ref.abstract, 140) || '引用文献摘要与来源信息'
    })),
    ...buildSkillIndexEntries(projectSkills, 'project', projectModuleKeysByFilename),
    ...buildSkillIndexEntries(globalSkills, 'global', globalModuleKeysByFilename)
  ]

  return entries.sort((left, right) => {
    const moduleCompare = MODULE_LABELS[left.moduleType].localeCompare(MODULE_LABELS[right.moduleType], 'zh-CN')
    if (moduleCompare !== 0) return moduleCompare
    return left.title.localeCompare(right.title, 'zh-CN')
  })
}

async function buildIdeaContext(itemId: string): Promise<string> {
  const map = await db.idea_maps.get(itemId)
  const mainBranch = await CrossModuleService.ideaGetMainBranch(itemId)
  const nodeSummary = mainBranch.length
    ? mainBranch
        .map((node) => `- ${node.label}${node.description ? `：${trimText(node.description, 80)}` : ''}`)
        .join('\n')
    : '（暂无主支路，可提示 AI 先补全主支路）'

  return [
    `### ${MODULE_LABELS.idea}｜${map?.title || '未命名导图'}`,
    `- 导图模式：${map?.mode || 'normal'}`,
    '- 主支路要点：',
    nodeSummary
  ].join('\n')
}

async function buildCodingContext(projectId: string): Promise<string> {
  const project = await db.projects.get(projectId)
  const workspace = project?.dataPath
    ? await CodingWorkspaceGateway.getActiveWorkspace(projectId, project.dataPath)
    : null
  const summary = project?.dataPath
    ? await CrossModuleService.codingGetSummary(projectId, project.dataPath)
    : '无代码目录'
  const workspaceMode = workspace?.kind === 'remote' ? '远端' : '本地'
  return [
    `### ${MODULE_LABELS.coding}｜代码目录`,
    `- 工作区类型：${workspaceMode}`,
    `- 代码路径：${workspace?.rootPath || '未知'}`,
    '- 代码摘要：',
    trimText(summary, 1200) || '无'
  ].join('\n')
}

async function buildWritingContext(itemId: string): Promise<string> {
  const item = await db.writing_items.get(itemId)
  const content = await CrossModuleService.writingGetContent(itemId)
  return [
    `### ${MODULE_LABELS.writing}｜${getWritingItemLabel(item?.itemType || '')}`,
    `- 文档路径：${item?.filePath ? `${item.filePath}/main.tex` : '未知'}`,
    '- 内容摘录：',
    trimText(content, 1800) || '（暂无正文内容）'
  ].join('\n')
}

async function buildReportContext(itemId: string): Promise<string> {
  const item = await db.report_items.get(itemId)
  const slides = await CrossModuleService.reportGetSlides(itemId)
  if (!slides?.success) {
    return [
      `### ${MODULE_LABELS.report}｜${item?.title || getReportItemLabel(item?.itemType || '')}`,
      '- 当前报告暂无可读取幻灯片内容'
    ].join('\n')
  }

  const previewLines = (slides.slides || [])
    .slice(0, 5)
    .map((slide) => `- 第${slide.pageNumber}页（${slide.slideId}）：${slide.previewText}`)
    .join('\n')

  return [
    `### ${MODULE_LABELS.report}｜${item?.title || getReportItemLabel(item?.itemType || '')}`,
    `- 总页数：${slides.totalSlides}`,
    '- 页目录预览：',
    previewLines || '（暂无页目录）'
  ].join('\n')
}

async function buildResearchContext(itemId: string): Promise<string> {
  const run = await db.research_workflow_runs.get(itemId)
  if (!run) {
    return `### ${MODULE_LABELS.research}｜科研工作流
- 运行不存在`
  }

  let stageStates: Array<{ stageId: number; title: string; status: string; summary?: string }> = []
  let messages: Array<{ role?: string; content?: string }> = []
  try {
    stageStates = JSON.parse(run.stageStatesJson || '[]')
  } catch {
    stageStates = []
  }
  try {
    messages = JSON.parse(run.messagesJson || '[]')
  } catch {
    messages = []
  }

  const currentStage = stageStates.find((stage) => stage.stageId === run.currentStageId)
  const completedCount = stageStates.filter((stage) => stage.status === 'completed').length
  const latestMessage = messages.at(-1)?.content || ''

  return [
    `### ${MODULE_LABELS.research}｜${run.title || '科研工作流运行'}`,
    `- 状态：${run.status}`,
    `- 当前阶段：${currentStage ? `${currentStage.stageId}. ${currentStage.title}` : '无'}`,
    `- 已完成阶段：${completedCount}/${stageStates.length || 23}`,
    `- 触发来源：${run.triggerSource}`,
    `- Kickoff：${trimText(run.kickoffPrompt, 600) || '无'}`,
    `- 最新进展：${trimText(latestMessage, 600) || '无'}`
  ].join('\n')
}

async function buildDatahubContext(itemId: string): Promise<string> {
  const item = await CrossModuleService.datahubGetItem(itemId)
  if (!item) {
    return `### ${MODULE_LABELS.datahub}｜图表条目\n- 条目不存在`
  }

  let citations: Array<{ module?: string; filePath?: string; lineNumber?: number }> = []
  try {
    citations = JSON.parse(item.citationsJson || '[]')
  } catch {
    citations = []
  }

  const citationLines = citations
    .slice(0, 5)
    .map(
      (citation) =>
        `- [${citation.module || 'unknown'}] ${citation.filePath || ''}${citation.lineNumber ? `:${citation.lineNumber}` : ''}`
    )
    .join('\n')

  return [
    `### ${MODULE_LABELS.datahub}｜${item.name}`,
    `- 类型：${getDatahubTypeLabel(item.type)}`,
    `- 描述：${item.description || '无'}`,
    `- 最终 PNG：${item.userReplacedImagePath || item.renderedImagePath || '暂无'}`,
    `- 预览 SVG：${item.previewSvgPath || '暂无'}`,
    `- 可编辑 XML：${item.diagramXmlPath || '暂无'}`,
    `- Plotly 图表：${item.plotlyChartCount ? `${item.plotlyChartCount} 个（${item.plotlyManifestPath || 'manifest 未记录'}）` : '无'}`,
    `- 数据文件：${item.dataFilePaths.length ? item.dataFilePaths.join('，') : '无'}`,
    citationLines ? '- 已有关联：\n' + citationLines : '- 已有关联：无'
  ].join('\n')
}

async function buildReferenceContext(itemId: string): Promise<string> {
  const item = await CrossModuleService.referencesGetItem(itemId)
  if (!item) {
    return `### ${MODULE_LABELS.references}
- Reference not found`
  }

  const builtInSkillSnippet = await loadBuiltInLiteratureSkillSnippet()
  const storedPdfName = getDisplayFileName(item.pdfPath)
  const parsedTextName = getDisplayFileName(item.parsedMarkdownPath || item.parsedTextPath)
  const sourceLine = item.sourceUrl
    ? `- Source URL: ${item.sourceUrl}`
    : storedPdfName
      ? `- Managed PDF: ${storedPdfName}`
      : parsedTextName
        ? `- Parsed full text: ${parsedTextName}`
        : '- Source: unknown'
  const fullTextLine =
    item.parsedMarkdownPath || item.parsedTextPath
      ? '- Full text: call `references_get_markdown` to get `markdownPath` and preview, then prefer `references_read_markdown` for chunked full-text reading.'
      : '- Full text: no extracted markdown yet; generate the paper markdown in the References module first.'
  const imageLine = item.imageCount
    ? '- Figures: call `references_get_images` to get standard asset objects for extracted paper figures.'
    : '- Figures: no extracted paper images yet.'

  return [
    `### ${MODULE_LABELS.references} | ${item.title || 'Untitled reference'}`,
    `- refId: ${item.id}`,
    '- Tool arg hint: when calling `references_get_item` / `references_get_markdown` / `references_read_markdown` / `references_get_images`, prefer this `refId`; do not pass the original user file path.',
    sourceLine,
    parsedTextName ? `- Parsed full text: ${parsedTextName}` : '',
    `- Abstract: ${trimText(item.abstract, 1200) || 'N/A'}`,
    `- AI Summary: ${trimText(item.aiSummary, 800) || 'N/A'}`,
    '- Related Skills: Built-in Skill · References Workflow; Built-in Skill · Literature Interpretation.',
    '- Available tools: `references_get_item`, `references_get_markdown`, `references_read_markdown`, `references_get_images`.',
    fullTextLine,
    imageLine,
    builtInSkillSnippet ? `- Skill snippet: ${builtInSkillSnippet}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

async function buildSkillContext(projectId: string, item: SlashReferenceIndexItem): Promise<string> {
  if (!item.filename || !item.scope) {
    return `### ${MODULE_LABELS.skills}｜${item.title}\n- Skill 元数据不完整`
  }

  const content = await ScopedSkillService.readContent({
    scope: item.scope,
    projectId: item.scope === 'project' ? projectId : undefined,
    filename: item.filename
  })

  return [
    `### ${MODULE_LABELS.skills}｜${item.title}`,
    `- 作用域：${item.scope === 'project' ? '项目' : '全局'}`,
    `- 描述：${item.description || '无'}`,
    '- Skill 内容摘录：',
    trimText(content, 1800) || '（Skill 内容为空）'
  ].join('\n')
}

export async function buildSlashReferenceContext(
  projectId: string,
  references: SlashReferenceIndexItem[]
): Promise<string> {
  if (!references.length) return ''

  const sections = await Promise.all(
    references.map(async (item) => {
      try {
        if (item.contextText?.trim()) {
          return [`### ${MODULE_LABELS[item.moduleType]}｜${item.title}`, item.contextText.trim()].join('\n')
        }

        switch (item.moduleType) {
          case 'idea':
            return await buildIdeaContext(item.itemId)
          case 'coding':
            return await buildCodingContext(projectId)
          case 'writing':
            return await buildWritingContext(item.itemId)
          case 'report':
            return await buildReportContext(item.itemId)
          case 'research':
            return await buildResearchContext(item.itemId)
          case 'datahub':
            return await buildDatahubContext(item.itemId)
          case 'references':
            return await buildReferenceContext(item.itemId)
          case 'skills':
            return await buildSkillContext(projectId, item)
          default:
            return ''
        }
      } catch (error) {
        logger.warn('Build slash reference context failed', error as Error, {
          projectId,
          moduleType: item.moduleType,
          itemId: item.itemId
        })
        return `### ${MODULE_LABELS[item.moduleType]}｜${item.title}\n- 引用上下文加载失败，已保留基础索引信息`
      }
    })
  )

  const filtered = sections.filter(Boolean)
  if (!filtered.length) return ''

  return ['## 已引用上下文', ...filtered].join('\n\n')
}

export function getSlashReferenceModuleLabel(moduleType: SlashReferenceModule): string {
  return MODULE_LABELS[moduleType]
}
