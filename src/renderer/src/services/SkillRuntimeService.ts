import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import store from '@renderer/store'
import type {
  ProjectModuleKey,
  ScopedInstalledSkill,
  SkillRuntimeActiveRef,
  SkillRuntimeContext,
  SkillRuntimeResult,
  SkillScope,
  WorkspaceInstruction
} from '@renderer/types'

import {
  BUILTIN_IDEA_RESEARCH_GENERATION_SKILL,
  BUILTIN_LITERATURE_SKILL_FILENAME,
  BUILTIN_MODULE_GUIDE_SKILLS,
  BUILTIN_OFFICE_DOCX_SKILL_FILENAME,
  BUILTIN_OFFICE_PDF_SKILL_FILENAME,
  BUILTIN_OFFICE_PPTX_SKILL_FILENAME,
  BUILTIN_OFFICE_XLSX_SKILL_FILENAME,
  BUILTIN_REPORT_IMAGE_PPT_SKILL_FILENAME,
  ensureBuiltInModuleSkills
} from './BuiltInSkillService'
import { toOpenCodeMcpToolName } from './EasyIdeaDomainToolCatalogService'
import { ScopedSkillService } from './ScopedSkillService'
import { SkillBindingService } from './SkillBindingService'
import { WorkspaceInstructionService } from './WorkspaceInstructionService'
import { WorkspaceMcpConfigService } from './WorkspaceMcpConfigService'

const logger = loggerService.withContext('SkillRuntimeService')
const PROJECT_ROUTE_ID_PATTERN = /^\/project\/([^/]+)/i

const MAX_SINGLE_SKILL_CHARS = 20_000
const MAX_TOTAL_SKILL_CHARS = 36_000
const MAX_SKILL_INVENTORY_ITEMS = 12
const MAX_RESEARCH_SKILL_INVENTORY_ITEMS = 6

type RuntimeEntry = {
  ref: SkillRuntimeActiveRef
  content: string
  toolHints: string[]
}

type InventoryEntry = {
  ref: SkillRuntimeActiveRef
  toolHints: string[]
}

type InstalledSkillMatch = {
  scope: SkillScope
  installed: ScopedInstalledSkill
}

const LITERATURE_CONTEXT_MODULES = new Set<ProjectModuleKey>([
  'all',
  'idea',
  'coding',
  'references',
  'writing',
  'report',
  'research'
])
const LITERATURE_TOOL_HINTS = [
  'search_papers',
  'references_get_item',
  'references_get_markdown',
  'references_read_markdown',
  'references_fetch_web_markdown',
  'references_parse_pdf_with_paddleocr',
  'references_get_images',
  'file_read_lines'
]
const MODULE_SKILL_PRIORITY: Partial<Record<ProjectModuleKey, string[]>> = {
  coding: ['builtin-coding-workflow', 'builtin-coding-verification-gate', 'builtin-literature-grounding'],
  datahub: ['builtin-datahub-workflow', BUILTIN_OFFICE_XLSX_SKILL_FILENAME],
  journals: ['builtin-journals-workflow', 'builtin-revision-traceability'],
  references: ['builtin-references-workflow', 'builtin-literature-grounding', BUILTIN_OFFICE_PDF_SKILL_FILENAME],
  report: [
    'builtin-report-workflow',
    BUILTIN_REPORT_IMAGE_PPT_SKILL_FILENAME,
    'builtin-literature-grounding',
    'builtin-citation-quality-gate',
    BUILTIN_OFFICE_PPTX_SKILL_FILENAME,
    BUILTIN_OFFICE_PDF_SKILL_FILENAME,
    BUILTIN_OFFICE_XLSX_SKILL_FILENAME
  ],
  research: [
    'builtin-researchclaw-workflow',
    'builtin-idea-research-generation',
    'builtin-literature-grounding',
    BUILTIN_OFFICE_DOCX_SKILL_FILENAME,
    BUILTIN_OFFICE_PDF_SKILL_FILENAME,
    BUILTIN_OFFICE_PPTX_SKILL_FILENAME,
    BUILTIN_OFFICE_XLSX_SKILL_FILENAME
  ],
  writing: [
    'builtin-writing-workflow',
    'builtin-eipaper-latex-conversion',
    'builtin-literature-grounding',
    BUILTIN_OFFICE_DOCX_SKILL_FILENAME,
    BUILTIN_OFFICE_PDF_SKILL_FILENAME,
    BUILTIN_OFFICE_PPTX_SKILL_FILENAME,
    'builtin-writing-section-recipes',
    'builtin-citation-quality-gate',
    'builtin-revision-traceability',
    'builtin-eipaper-polish',
    'builtin-writing-ai-reduce',
    'builtin-writing-plagiarism-reduce',
    'builtin-latex-install-config'
  ]
}

function stripFrontmatter(content: string): string {
  const match = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/)
  if (!match) {
    return content.trim()
  }

  return content.slice(match[0].length).trim()
}

function trimRuntimeContent(content: string, currentTotalLength: number): string {
  const stripped = stripFrontmatter(content)
  const remaining = Math.max(0, MAX_TOTAL_SKILL_CHARS - currentTotalLength)
  const target = Math.min(MAX_SINGLE_SKILL_CHARS, remaining)

  if (target <= 0) {
    return ''
  }

  if (stripped.length <= target) {
    return stripped
  }

  return `${stripped.slice(0, target).trim()}\n\n[Skill content truncated]`
}

function normalizePathFragment(pathValue?: string): string {
  return pathValue?.replace(/\\/g, '/').replace(/\/+/g, '/').trim().toLowerCase() || ''
}

function extractProjectIdFromRoute(route?: string | null): string {
  return route?.match(PROJECT_ROUTE_ID_PATTERN)?.[1]?.trim() || ''
}

async function resolveResearchClawRuntimeProjectId(
  projectId?: string,
  options?: { disableProjectFallback?: boolean }
): Promise<string | undefined> {
  const tryResolveById = async (candidateId?: string | null) => {
    const normalizedId = String(candidateId || '').trim()
    if (!normalizedId) return null
    const project = await db.projects.get(normalizedId)
    return project?.dataPath ? project : null
  }

  const direct = await tryResolveById(projectId)
  if (direct) {
    return direct.id
  }
  if (options?.disableProjectFallback) {
    return undefined
  }

  const state = store.getState()
  const candidates = Array.from(
    new Set(
      [
        state.researchClaw.task.currentProjectId,
        state.project.activeProjectId,
        state.workspaceContext.projectId,
        extractProjectIdFromRoute(state.researchClaw.task.currentStayRoute),
        extractProjectIdFromRoute(state.workspaceContext.route),
        extractProjectIdFromRoute(state.researchClaw.task.currentRoute)
      ].filter((value): value is string => Boolean(String(value || '').trim()))
    )
  )

  for (const candidateId of candidates) {
    const project = await tryResolveById(candidateId)
    if (project) {
      return project.id
    }
  }

  const boundProjectName = String(state.researchClaw.task.boundProjectName || '')
    .trim()
    .toLowerCase()
  if (!boundProjectName) {
    return undefined
  }

  const projects = await db.projects.toArray()
  const matched = projects.find(
    (project) => project.dataPath && project.name?.trim().toLowerCase() === boundProjectName
  )
  return matched?.id
}

function normalizeEntryName(entry: Pick<SkillRuntimeActiveRef, 'filename' | 'name'>): string {
  return (entry.filename || entry.name || '').trim().toLowerCase()
}

function escapeXmlText(value?: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function getModuleSkillPriority(entry: InventoryEntry, moduleKey: ProjectModuleKey): number {
  const orderedFilenames = MODULE_SKILL_PRIORITY[moduleKey] || []
  const normalizedFilename = normalizeEntryName(entry.ref)
  const index = orderedFilenames.findIndex((filename) => filename.toLowerCase() === normalizedFilename)
  return index >= 0 ? index : orderedFilenames.length + 100
}

function sortInventoryEntriesForModule(entries: InventoryEntry[], moduleKey: ProjectModuleKey): InventoryEntry[] {
  return [...entries].sort((left, right) => {
    const priorityDelta = getModuleSkillPriority(left, moduleKey) - getModuleSkillPriority(right, moduleKey)
    if (priorityDelta !== 0) {
      return priorityDelta
    }

    const leftName = left.ref.name || left.ref.filename
    const rightName = right.ref.name || right.ref.filename
    return leftName.localeCompare(rightName, 'zh-Hans-CN')
  })
}

function getRuntimeEntryDedupKey(entry: RuntimeEntry): string {
  const normalizedName = normalizeEntryName(entry.ref)
  const normalizedOriginPath = normalizePathFragment(entry.ref.originPath)
  return normalizedOriginPath ? `${normalizedOriginPath}::${normalizedName}` : normalizedName
}

function getInventoryEntryDedupKey(entry: InventoryEntry): string {
  const normalizedName = normalizeEntryName(entry.ref)
  const normalizedOriginPath = normalizePathFragment(entry.ref.originPath)
  return normalizedOriginPath ? `${normalizedOriginPath}::${normalizedName}` : normalizedName
}

function dedupeRuntimeEntries(entries: RuntimeEntry[]): RuntimeEntry[] {
  const seen = new Set<string>()
  const dedupedEntries: RuntimeEntry[] = []

  for (const entry of entries) {
    const dedupKey = getRuntimeEntryDedupKey(entry)
    if (!dedupKey || seen.has(dedupKey)) {
      continue
    }

    seen.add(dedupKey)
    dedupedEntries.push(entry)
  }

  return dedupedEntries
}

function applyRuntimeContentBudget(entries: RuntimeEntry[]): RuntimeEntry[] {
  const activeEntries: RuntimeEntry[] = []
  let totalLength = 0

  for (const entry of entries) {
    const trimmedContent = trimRuntimeContent(entry.content, totalLength)
    if (!trimmedContent) {
      break
    }

    activeEntries.push({
      ...entry,
      content: trimmedContent
    })
    totalLength += trimmedContent.length

    if (totalLength >= MAX_TOTAL_SKILL_CHARS) {
      break
    }
  }

  return activeEntries
}

function buildRuntimePromptSection(entries: RuntimeEntry[], title: string, description: string): string {
  if (!entries.length) {
    return ''
  }

  const sections = entries.map(({ ref, content }) => `## ${ref.name || ref.filename}\n${content}`)

  return [title, description, ...sections].join('\n\n')
}

function dedupeInventoryEntries(entries: InventoryEntry[]): InventoryEntry[] {
  const seen = new Set<string>()
  const dedupedEntries: InventoryEntry[] = []

  for (const entry of entries) {
    const dedupKey = getInventoryEntryDedupKey(entry)
    if (!dedupKey || seen.has(dedupKey)) {
      continue
    }

    seen.add(dedupKey)
    dedupedEntries.push(entry)
  }

  return dedupedEntries
}

function buildOpenCodeAvailableSkillsPromptSection(
  entries: InventoryEntry[],
  surface: SkillRuntimeContext['surface']
): string {
  if (!entries.length) {
    return ''
  }

  const maxItems = surface === 'research-claw' ? MAX_RESEARCH_SKILL_INVENTORY_ITEMS : MAX_SKILL_INVENTORY_ITEMS
  const visibleEntries = entries.slice(0, maxItems)
  const omittedCount = Math.max(0, entries.length - visibleEntries.length)
  const primarySkill = visibleEntries[0]?.ref
  // OpenCode's `skill` tool takes `{ id }`, and a skill's id is its folder name, which is the
  // installed skill's `filename`. The display name and the source path (`easyidea-builtin:<folder>`
  // for built-in skills) are not ids, so the entry leads with the id and the text says to pass it.
  const skillLines = visibleEntries.flatMap(({ ref }) => [
    '  <skill>',
    `    <id>${escapeXmlText(ref.filename)}</id>`,
    `    <name>${escapeXmlText(ref.name || ref.filename)}</name>`,
    `    <description>${escapeXmlText(ref.description || 'No description provided.')}</description>`,
    '  </skill>'
  ])

  return [
    'OpenCode available skills for this turn:',
    'Skills provide specialized instructions and workflows for specific tasks.',
    "Use the native OpenCode `skill` tool to load a skill when the user task matches its description. Call it with `id` set to the skill's `<id>` exactly as listed, never with its display `<name>`.",
    'These entries are inventory only; do not treat their full instructions as loaded until the `skill` tool returns `<skill_content>`. Load the smallest applicable skill set before following detailed workflow rules.',
    primarySkill
      ? `Primary module skill to consider first: ${primarySkill.name || primarySkill.filename} (id: ${primarySkill.filename}).`
      : '',
    '<available_skills>',
    ...skillLines,
    '</available_skills>',
    omittedCount > 0 ? `There are ${omittedCount} additional available skills omitted from this prompt.` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

function buildSharedRuntimeGuide(): string {
  return [
    'Shared runtime guide for this turn:',
    `- Prefer the current module's direct EasyIdea tools first.`,
    '- OpenCode Skills follow Desktop semantics: browse the available skill inventory, then use the native `skill` tool to load matching SKILL.md content for the current task.',
    '- AGENTS.md and CLAUDE.md are workspace instruction files, not substitutes for reusable Skills.',
    `- If a required official EasyIdea capability is missing, first query the global registry with ${toOpenCodeMcpToolName('mcp_list_groups')} / ${toOpenCodeMcpToolName('mcp_list_tools')} / ${toOpenCodeMcpToolName('mcp_get_tool_details')}, then call the selected MCP via ${toOpenCodeMcpToolName('mcp_call_tool')}.`,
    `- In ResearchClaw turns that create or switch into a project, query the global registry with mode="skills" via ${toOpenCodeMcpToolName('mcp_list_tools')} / ${toOpenCodeMcpToolName('mcp_get_tool_details')} before doing module writes, then follow the returned official EasyIdea skills for that module.`,
    '- When the global registry is queried with mode="skills", treat the returned skills as query-only inventory and do not execute them as tools.',
    '- MCP tools do not run AI internally; call the real tool and reason from its actual result instead of guessing.',
    '- Bash runtime toolbox: bundled Python is on PATH (absolute path in $EASYIDEA_PYTHON; install missing packages with `python -m pip install ...`, prefer `uv pip install` when uv exists); `git` and ripgrep `rg` are directly callable; if EasyIdea-managed bun exists (~/.easyidea/bin, present on most machines that ran MCP servers), use `bun script.js` to run JavaScript and `bun x <pkg>` for one-off npm CLIs. Probe with `<cmd> --version` before concluding a command is unavailable.'
  ].join('\n')
}

async function loadInstalledSkillMatches(projectId?: string): Promise<{
  byScopedKey: Map<string, ScopedInstalledSkill>
  byFilename: Map<string, InstalledSkillMatch>
}> {
  const [projectInstalled, globalInstalled] = await Promise.all([
    projectId
      ? ScopedSkillService.listInstalled({ scope: 'project', projectId }).catch((error) => {
          logger.warn('Failed to list project scoped skills', { projectId, error })
          return [] as ScopedInstalledSkill[]
        })
      : Promise.resolve([] as ScopedInstalledSkill[]),
    ScopedSkillService.listInstalled({ scope: 'global' }).catch((error) => {
      logger.warn('Failed to list global scoped skills', { error })
      return [] as ScopedInstalledSkill[]
    })
  ])

  const byScopedKey = new Map<string, ScopedInstalledSkill>()
  const byFilename = new Map<string, InstalledSkillMatch>()

  for (const installed of projectInstalled) {
    byScopedKey.set(`project:${installed.filename}`, installed)
    byFilename.set(installed.filename, { scope: 'project', installed })
  }

  for (const installed of globalInstalled) {
    byScopedKey.set(`global:${installed.filename}`, installed)
    if (!byFilename.has(installed.filename)) {
      byFilename.set(installed.filename, { scope: 'global', installed })
    }
  }

  return {
    byScopedKey,
    byFilename
  }
}

async function loadSelectedSkillEntries(
  projectId: string | undefined,
  selectedSkills: SkillRuntimeContext['selectedSkills'],
  installedLookup: Awaited<ReturnType<typeof loadInstalledSkillMatches>>
): Promise<RuntimeEntry[]> {
  if (!selectedSkills?.length) {
    return []
  }

  const uniqueSkills = selectedSkills.filter(
    (skill, index, list) => list.findIndex((item) => item.filename === skill.filename) === index
  )
  const loadedEntries: RuntimeEntry[] = []

  for (const skill of uniqueSkills) {
    const installedMatch = installedLookup.byFilename.get(skill.filename)
    if (!installedMatch) {
      logger.warn('Skipping selected skill because installation metadata is missing', { projectId, skill })
      continue
    }

    try {
      const content = await ScopedSkillService.readContent({
        scope: installedMatch.scope,
        projectId: installedMatch.scope === 'project' ? projectId : undefined,
        filename: skill.filename
      })

      loadedEntries.push({
        ref: {
          filename: skill.filename,
          name: skill.name || installedMatch.installed.metadata.name || skill.filename,
          description: skill.description || installedMatch.installed.metadata.description,
          scope: 'selected',
          format: 'skill',
          origin: 'selected',
          originPath: installedMatch.installed.metadata.sourcePath
        },
        content,
        toolHints: installedMatch.installed.metadata.tools ?? []
      })
    } catch (error) {
      logger.warn('Failed to read selected skill content, skipping', {
        projectId,
        skill,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return loadedEntries
}

async function loadBoundSkillInventoryEntries(
  projectId: string | undefined,
  moduleKey: ProjectModuleKey,
  installedLookup: Awaited<ReturnType<typeof loadInstalledSkillMatches>>
): Promise<InventoryEntry[]> {
  const bindings = projectId
    ? await SkillBindingService.getEffectiveBindings(projectId, moduleKey)
    : (await SkillBindingService.listGlobalBindings()).filter(
        (binding) =>
          binding.enabled &&
          (moduleKey === 'all' || binding.moduleKeys.includes('all') || binding.moduleKeys.includes(moduleKey))
      )
  if (!bindings.length) {
    return []
  }

  const loadedEntries: InventoryEntry[] = []

  for (const binding of bindings) {
    const installed = installedLookup.byScopedKey.get(`${binding.scope}:${binding.filename}`)
    if (!installed) {
      logger.warn('Skipping missing bound skill installation', binding)
      continue
    }

    try {
      loadedEntries.push({
        ref: {
          filename: binding.filename,
          name: installed.metadata.name || binding.filename,
          description: installed.metadata.description,
          scope: binding.scope,
          provider: binding.provider,
          format: 'skill',
          origin: binding.scope,
          originPath: installed.metadata.sourcePath
        },
        toolHints: installed.metadata.tools ?? []
      })
    } catch (error) {
      logger.warn('Failed to resolve bound skill inventory metadata, skipping', {
        binding,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return sortInventoryEntriesForModule(loadedEntries, moduleKey)
}

function toWorkspaceInstructionEntry(instruction: WorkspaceInstruction): RuntimeEntry {
  return {
    ref: {
      filename: instruction.filename,
      name: instruction.name,
      description: instruction.description,
      format: instruction.format,
      origin: instruction.origin,
      originPath: instruction.originPath
    },
    content: instruction.content,
    toolHints: []
  }
}

async function loadProjectSourceLiteratureSkill(
  projectId: string,
  moduleKey: ProjectModuleKey
): Promise<{ promptSection: string; entry?: RuntimeEntry } | null> {
  if (!LITERATURE_CONTEXT_MODULES.has(moduleKey)) {
    return null
  }

  const project = await db.projects.get(projectId)
  if (project?.source?.type !== 'reference') {
    return null
  }

  const sourceReference = await db.references.get(project.source.referenceId)
  const referenceTitle = sourceReference?.title || project.source.referenceTitle
  const promptSection = [
    '## 来源文献上下文',
    '- 当前项目来自源文献。',
    `- 源文献ID: ${project.source.referenceId}`,
    `- 标题: ${referenceTitle || '未命名文献'}`,
    project.source.pdfPath ? `- PDF路径: ${project.source.pdfPath}` : '',
    sourceReference?.abstract ? `- 摘要: ${sourceReference.abstract}` : '',
    sourceReference?.aiSummary ? `- AI摘要: ${sourceReference.aiSummary}` : '',
    '',
    '回答当前问题前，请先判断它是否与这篇源文献直接相关。',
    '若相关：优先使用 references_get_item 获取该文献详情，再使用 references_get_markdown 获取文献 Markdown 预览；若预览不足，再对 markdownPath 使用 file_read_lines 读取全文；若存在图片，再使用 references_get_images 获取关键图像。',
    '若不相关：继续完成当前模块任务，不要强行把回答拉回这篇论文。'
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const content = await ScopedSkillService.readContent({
      scope: 'global',
      filename: BUILTIN_LITERATURE_SKILL_FILENAME
    })

    return {
      promptSection,
      entry: {
        ref: {
          filename: BUILTIN_LITERATURE_SKILL_FILENAME,
          name: '内置 Skill · 文献解读',
          description: '针对来源文献进行相关性判断与深读分析。',
          scope: 'global',
          provider: 'easyidea-builtin',
          format: 'skill',
          origin: 'global',
          originPath: `easyidea-builtin:${BUILTIN_LITERATURE_SKILL_FILENAME}`
        },
        content,
        toolHints: LITERATURE_TOOL_HINTS
      }
    }
  } catch (error) {
    logger.warn('Failed to load contextual literature skill', {
      projectId,
      moduleKey,
      error: error instanceof Error ? error.message : String(error)
    })
    return { promptSection }
  }
}

export const SkillRuntimeService = {
  async resolve(context: SkillRuntimeContext): Promise<SkillRuntimeResult> {
    const effectiveProjectId =
      context.surface === 'research-claw'
        ? await resolveResearchClawRuntimeProjectId(context.projectId, {
            disableProjectFallback: context.disableProjectFallback
          })
        : context.projectId
    const effectiveContext =
      effectiveProjectId === context.projectId ? context : { ...context, projectId: effectiveProjectId }

    await ensureBuiltInModuleSkills().catch((error) => {
      logger.warn('Failed to ensure built-in skills before runtime resolution', {
        context: effectiveContext,
        error: error instanceof Error ? error.message : String(error)
      })
    })

    let installedLookupPromise: Promise<Awaited<ReturnType<typeof loadInstalledSkillMatches>>> | null = null
    const getInstalledLookup = () => {
      if (!installedLookupPromise) {
        installedLookupPromise = loadInstalledSkillMatches(effectiveContext.projectId)
      }
      return installedLookupPromise
    }

    const workspaceInstructionResult = await WorkspaceInstructionService.load({
      projectId: effectiveContext.projectId,
      workspaceRoot: effectiveContext.workspaceRoot
    }).catch((error) => {
      logger.warn('Failed to load workspace instructions', {
        context: effectiveContext,
        error: error instanceof Error ? error.message : String(error)
      })
      return {
        workspaceRoot: null,
        instructions: []
      }
    })

    // 配置驱动的"模块指南必加载"：按当前 moduleKey 自动把该模块的瘦指南 Skill 放进"必加载"，
    // 让"该 load 哪个深度技能"从碰运气变成被点名。每轮只加 1 个当前模块的瘦指南，token 可控。
    const moduleGuideSkills =
      (effectiveContext.moduleKey && BUILTIN_MODULE_GUIDE_SKILLS[effectiveContext.moduleKey]) || []
    // 保留：科研Claw 的 idea/research 仍强制加载灵感研究生成技能（其本身即该场景的指南）。
    const researchClawIdeaSkills =
      effectiveContext.surface === 'research-claw' &&
      (effectiveContext.moduleKey === 'idea' || effectiveContext.moduleKey === 'research')
        ? [BUILTIN_IDEA_RESEARCH_GENERATION_SKILL]
        : []
    const effectiveSelectedSkills = [
      ...(effectiveContext.selectedSkills || []),
      ...moduleGuideSkills,
      ...researchClawIdeaSkills
    ]

    const [selectedEntries, boundInventoryEntries, literatureContext, workspaceMcpSource] = await Promise.all([
      effectiveSelectedSkills?.length
        ? loadSelectedSkillEntries(effectiveContext.projectId, effectiveSelectedSkills, await getInstalledLookup())
        : Promise.resolve([] as RuntimeEntry[]),
      effectiveContext.moduleKey
        ? loadBoundSkillInventoryEntries(
            effectiveContext.projectId,
            effectiveContext.moduleKey,
            await getInstalledLookup()
          )
        : Promise.resolve([] as InventoryEntry[]),
      effectiveContext.projectId && effectiveContext.moduleKey
        ? loadProjectSourceLiteratureSkill(effectiveContext.projectId, effectiveContext.moduleKey)
        : Promise.resolve(null),
      WorkspaceMcpConfigService.load({
        projectId: effectiveContext.projectId,
        workspaceRoot: workspaceInstructionResult.workspaceRoot || effectiveContext.workspaceRoot
      }).catch((error) => {
        logger.warn('Failed to load workspace MCP config', {
          context: effectiveContext,
          error: error instanceof Error ? error.message : String(error)
        })
        return null
      })
    ])

    const workspaceInstructionEntries = applyRuntimeContentBudget(
      dedupeRuntimeEntries(workspaceInstructionResult.instructions.map(toWorkspaceInstructionEntry))
    )
    const loadedSkillEntries = applyRuntimeContentBudget(
      dedupeRuntimeEntries([...selectedEntries, ...(literatureContext?.entry ? [literatureContext.entry] : [])])
    )
    const inventoryEntries = dedupeInventoryEntries(boundInventoryEntries).filter(
      (entry) =>
        !loadedSkillEntries.some(
          (loadedEntry) => getRuntimeEntryDedupKey(loadedEntry) === getInventoryEntryDedupKey(entry)
        )
    )
    const workspaceContextPrompt =
      effectiveContext.surface === 'assistant' ? store.getState().workspaceContext.promptContext || '' : ''

    return {
      promptAdditions: [
        buildSharedRuntimeGuide(),
        workspaceContextPrompt,
        buildRuntimePromptSection(
          workspaceInstructionEntries,
          'Workspace instructions for this turn:',
          'Follow higher-priority workspace instructions first.'
        ),
        buildOpenCodeAvailableSkillsPromptSection(inventoryEntries, effectiveContext.surface),
        buildRuntimePromptSection(
          loadedSkillEntries,
          'Loaded skills for this turn:',
          'The explicitly selected skills or contextual mandatory skills are fully loaded below.'
        ),
        literatureContext?.promptSection
      ]
        .filter(Boolean)
        .join('\n\n'),
      activeSkillRefs: [...workspaceInstructionEntries, ...loadedSkillEntries].map((entry) => entry.ref),
      inventorySkillRefs: inventoryEntries.map((entry) => entry.ref),
      resolvedToolHints: Array.from(
        new Set(
          [...workspaceInstructionEntries, ...loadedSkillEntries]
            .flatMap((entry) => entry.toolHints)
            .concat(inventoryEntries.flatMap((entry) => entry.toolHints))
            .filter((toolHint): toolHint is string => Boolean(toolHint))
        )
      ),
      workspaceMcpServers: workspaceMcpSource?.servers ?? []
    }
  }
}
