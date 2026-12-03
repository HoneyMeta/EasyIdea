/**
 * crossGeneratePrompts.ts - 跨模块一秒生成的轻量提示词构建
 */
import type { ModuleSubItem, ModuleType } from '@renderer/services/CrossModuleService'
import { toOpenCodeMcpToolName } from '@renderer/services/EasyIdeaDomainToolCatalogService'

export interface ModuleChatWorkspaceContext {
  kind?: 'local' | 'remote'
  rootPath?: string
  name?: string
  codeGraphContext?: string
}

export type CrossGenerateSelectedSource = { moduleType: ModuleType; items: ModuleSubItem[] }

export interface CrossGeneratePromptRequest {
  visiblePrompt: string
  internalSystemPrompt: string
}

const MODULE_NAMES: Record<ModuleType, string> = {
  idea: '一秒灵感',
  coding: '一秒编程',
  writing: '一秒写作',
  report: '一秒报告',
  datahub: '图表',
  references: '核心文献',
  journals: '期刊',
  git: 'Git'
}

export { MODULE_NAMES }

const BASE_DIALOGUE_RULES = [
  '## 通用规则',
  '- 默认跟随 EasyIdea 用户语言；如果当前会话没有提供用户语言，则使用中文。除非用户明确要求其他语言，或字段必须保留原文/标识符，否则所有用户可见内容都必须使用当前用户语言。',
  '- 优先遵循当前模块已绑定的 built-in skills 与工具说明；不要靠提示词猜业务规则。',
  '- 需要读取、修改或落库真实项目数据时，必须调用工具，不要假装已经完成。',
  '- 修改前先读取相关内容；只修改目标模块；尽量保持现有结构与风格一致。',
  '- 复杂、多步骤、多工具或跨模块任务先用 TodoWrite 维护 2-5 个短任务，并在关键阶段自然说明下一步；简单问答或单步小改不要为了形式创建任务列表。',
  '- 你运行在 OpenCode Desktop 风格会话中，应该直接使用可用工具/MCP 工具，而不是输出 tool_calls JSON、伪 JSON、XML 包裹工具调用或原始 transcript。',
  '- 收到工具结果后再决定下一步，不要一次性编造多步结果。',
  '- 对于用户已经明确指定对象和目标的任务，默认直接执行，不要先反问确认。只有在缺少关键标识、无法安全执行或存在多个高风险目标时才允许提问。',
  '- 如果需要提问，最多只问 1 个最关键的问题，优先使用现有上下文与工具自行消除歧义。'
].join('\n')

const MODULE_CHAT_SYSTEM_PROMPTS: Record<ModuleType, string> = {
  coding:
    '你服务于 EasyIdea 的「一秒编程」模块。优先遵循内置 skill、真实代码上下文与工具结果，完成读取、修改、运行、验证闭环。',
  writing:
    '你服务于 EasyIdea 的「一秒写作」模块。优先遵循内置 skill、LaTeX 模板与编译结果，完成读取、写入、编译、修复闭环。',
  idea: '你服务于 EasyIdea 的「一秒灵感」模块。优先遵循内置 skill，先理解现有导图结构，再做结构化补充或修正。',
  report:
    '你服务于 EasyIdea 的「一秒报告」模块。优先遵循内置 skill，整套生成默认走 HTML-first deck 与风格 preset；修改已有页时再根据元素能力决定局部绑定还是整页替换。',
  datahub: '你服务于 EasyIdea 的「图表」模块。优先遵循内置 skill，围绕结构化资产、渲染产物与引用链推进。',
  references: '你服务于 EasyIdea 的「核心文献」模块。优先遵循内置 skill，区分全文读取与图片资产读取，避免混用路径。',
  journals: '你服务于 EasyIdea 的「期刊」模块。优先遵循内置 skill，先做真实检索和本地核验，再把结果同步到左侧列表。',
  git: '你服务于 EasyIdea 的「Git」模块。提供简洁、准确的 Git 咨询与操作建议。'
}

function buildModuleSpecificGuidance(moduleType: ModuleType): string {
  if (moduleType === 'idea') {
    return [
      '## 灵感模块补充规则',
      '- 当当前导图ID、主支路节点、选中节点等上下文已存在时，不要为了“确认一下”而再次发 Question；直接调用当前会话里可见的 EasyIdea Domain MCP 工具并执行。',
      `- 对于“解释主支路”“扩展这个节点”“生成 3 个子节点”这类明确任务，优先读取导图结构后直接给结果或直接落库；在 OpenCode 会话中优先使用精确工具名，如 ${toOpenCodeMcpToolName('idea_get_maps')}、${toOpenCodeMcpToolName('idea_get_main_branch')}、${toOpenCodeMcpToolName('idea_get_node_detail')}。`,
      '- 如果当前会话同时可见 academic-search / citation-qa 等学术检索工具，在扩展研究节点、补充方向或生成候选分支时，优先先做一轮轻量文献检索，再产出更有依据的节点标题和描述。',
      '- 写入导图节点时，label、description、annotation 必须使用当前 EasyIdea 用户语言概括；检索 query、论文原始题名、作者、DOI、期刊名和 relatedPapers 元数据可以保留原文。',
      '- 不要把英文论文 abstract 或检索结果原文直接粘贴进节点描述；应改写成当前用户语言的简洁摘要和依据。',
      '- 生成研究型节点时，尽量把“研究现状、关键瓶颈、代表方法、可验证创新点、实验设计”这些高价值信息压缩进节点描述，而不是只给泛泛方向名。',
      '- 生成文献解读、研究方案、论文创造、深入研究、多节点组合或比较这类结构化结果时，默认优先创建 1 个聚合节点，并把栏目写入 idea_add_node / idea_edit_node 的 blocks；不要把 6-10 个栏目直接平铺成目标父节点下的同级画布节点。',
      '- 使用 idea_edit_node 修改已有聚合节点 blocks 时，只传要修改或新增的 block；blocks 会按 block.id 局部合并，不要为未修改 block 传只有 id/title 或空 summary/detail 的占位项。',
      '- 聚合节点 blocks 只允许一层内部块，禁止继续写 block.children；选中内部块要求丰富时，直接改写该块 summary/detail，或创建真实外部画布节点，不要把内容藏进看不见的子块。',
      '- 如果 Question 的推荐方案已经明显可执行，默认按推荐方案继续，不要反复把推荐方案再次问给用户。',
      '- 对于导图结构读取、主支路解释、节点扩展、节点编辑这类任务，不要创建 Task/noop/general/explore 子代理来做占位拆分；当前主会话已具备直接调用 EasyIdea MCP 工具的能力。若工具失败，必须返回具体工具错误，不能用“unsupported/不可用”占位。'
    ].join('\n')
  }

  if (moduleType === 'writing') {
    return [
      '## 写作模块落地规则',
      '- 当用户在已选中的 LaTeX/文本文件、行号范围或当前文稿上下文中提出“生成摘要 / 扩写 / 润色 / 改写 / 补充 / 翻译 / 优化”等写作任务时，默认把结果写回对应文件或选中范围；除非用户明确要求“只预览 / 只给建议 / 不要写入”，不要只在聊天中输出可替换文本。',
      '- 写回前先读取目标片段；局部修改优先使用当前会话可见的文件替换工具。写回后除非用户明确跳过，至少执行一轮 LaTeX 编译验证。'
    ].join('\n')
  }

  if (moduleType !== 'coding') {
    return ''
  }

  return [
    '## 编程模块补充规则',
    '- 如果用户提到 EasyIdea 自带“运行”按钮、“运行设置”、“AI 重设”或“运行命令不能为空”，优先把它当作运行器配置/终端集成问题，而不是直接判断为用户代码报错。',
    '- 如果用户贴出 `__easyidea_exit_...:0` 这类文本，这是 EasyIdea 为读取上一条命令退出码写入的内部标记；不要仅凭它下结论，应继续检查当前运行模板、初始化状态、终端真实输出与当前文件类型的运行命令。',
    '- 普通代码搜索、读取和编辑优先使用 OpenCode 原生 Bash/PowerShell、Read、Grep、Glob、Edit、MultiEdit、Write、ApplyPatch；EasyIdea 的 coding_edit_file 只作为兼容 fallback，且必须用 oldContent/newContent 做局部替换。',
    '- 需要运行脚本、安装依赖、查看环境或执行测试时，优先用 Bash/PowerShell 或 terminal_exec，并基于真实输出继续修复。'
  ].join('\n')
}

function buildProjectDirectorySection(
  projectDataPath?: string,
  moduleType?: ModuleType,
  workspaceContext?: ModuleChatWorkspaceContext
): string {
  if (moduleType === 'coding' && workspaceContext?.rootPath) {
    return [
      '## 编程工作区',
      `- 当前 coding workspace: ${workspaceContext.kind || 'local'}${workspaceContext.name ? `（${workspaceContext.name}）` : ''}`,
      `- 当前代码根目录: \`${workspaceContext.rootPath}\``,
      '- coding_* 与 terminal_* 工具必须以这个工作区为准。',
      workspaceContext.kind === 'remote' && projectDataPath
        ? `- 当前是 remote workspace，不要把本地 \`${projectDataPath}/codes\` 当作代码真实来源。`
        : '- 所有文件类工具都应使用上述工作区下的绝对路径。'
    ].join('\n')
  }

  if (!projectDataPath) return ''
  return [
    '## 项目工作目录',
    `- 项目数据根目录: \`${projectDataPath}\``,
    `- 代码文件目录: \`${projectDataPath}/codes\``,
    '- 所有文件类工具都应使用上述目录下的绝对路径。'
  ].join('\n')
}

function buildCodeGraphSection(moduleType?: ModuleType, workspaceContext?: ModuleChatWorkspaceContext): string {
  if (moduleType !== 'coding' || !workspaceContext?.codeGraphContext?.trim()) {
    return ''
  }
  return workspaceContext.codeGraphContext.trim()
}

function buildToolUsageSection(): string {
  return [
    '## 工具使用规则',
    '- 如果本轮需要工具，请直接使用当前会话中可用的 OpenCode / MCP 工具。',
    '- EasyIdea 领域工具会直接作为 MCP 工具出现在当前会话里；按精确工具名直接调用，不要再走旧的 JSON 协议。',
    '- 严禁输出 `{"tool_calls":[...]}`、`{"tool":"..."}`、XML tool_call 包裹、或把工具参数/结果当作正文返回。',
    '- 如果本轮不需要工具：直接输出自然语言文本即可。',
    '',
    '当前模块可执行的具体 EasyIdea 领域工具，以会话里实际暴露的 MCP 工具列表为准；不要假设或硬编码旧的 JSON 协议。',
    '',
    '## 版本存档（重要，每轮生效）',
    '- **完成一次有意义的文件改动后（写完/改完一节、脚本写好或跑通、修复完成、生成好图表/结果），必须调用 Git 存档工具 `git_commit_checkpoint` 把改动提交为一个可回滚的版本**，提交信息写清本次改了什么；仓库不存在该工具会自动初始化。',
    '- 琐碎小改/半成品中间态不必每次提交；**拿不准这次值不值得存档时，就问用户一句"要不要存档这次修改？"**，由用户决定。',
    '- 不要只在口头说"建议存档"却不行动：要么真实调用工具完成存档，要么明确询问用户。'
  ].join('\n')
}

export function buildCrossGenerateSystemPrompt(targetModule: ModuleType, projectDataPath?: string): string {
  return [
    `你是 EasyIdea 的跨模块智能助手。当前目标模块是【${MODULE_NAMES[targetModule]}】。`,
    '你要基于真实工具与技能完成读取、分析、修改和落库，不要把业务规则堆在提示词里。',
    buildProjectDirectorySection(projectDataPath),
    BASE_DIALOGUE_RULES,
    buildToolUsageSection()
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function buildCrossGenerateUserPrompt(
  targetModule: ModuleType,
  selectedSources: CrossGenerateSelectedSource[]
): string {
  const sourceSections = selectedSources
    .filter((source) => Array.isArray(source.items) && source.items.length > 0)
    .map((source) => {
      const moduleName = MODULE_NAMES[source.moduleType]
      const itemLines = source.items.map((item) => `- ${item.name}（ID: ${item.id}）`).join('\n')
      return `### ${moduleName}\n${itemLines}`
    })

  const proactiveReadRules =
    targetModule === 'coding'
      ? [
          '## 读取来源要求',
          '- 已提供来源模块子项 ID，你必须先自行调用真实工具读取这些 ID 对应的内容，不要先要求用户粘贴。',
          '- 如果来源包含一秒灵感的 Map ID，优先读取主支路、关键节点和约束，再决定实施方案。',
          '- 如果当前会话缺少来源模块的直连工具，必须先通过共享全局能力注册表补齐所需来源工具，不要跳过这一步。',
          '- 只有在你已经尝试过真实工具且拿到具体工具错误后，才允许提问；提问时必须明确说明失败的工具名和错误。'
        ].join('\n\n')
      : ''
  const reportExecutionRules =
    targetModule === 'report'
      ? [
          '## 报告执行要求',
          '- 本轮是一秒报告执行任务，不是计划审批流；除非缺少关键来源或工具明确报错，不要只读取来源材料、只输出方案或只停在思路整理阶段。',
          '- 整套多页 PPT 生成首选 report_save_html_slide 逐页正式保存：第1页 mode="replace"，后续每页 mode="append"；不要一次提交整套大 HTML slides 数组。',
          '- 单页 HTML 画布推荐直接使用 1280px x 720px；保存失败时根据具体 error 修内容，不要在 960pt/1280px/13.333in 之间反复试单位。',
          '- 完成条件是调用报告相关工具把结果真正写回当前报告项，并在保存后继续做一轮结果校验。'
        ].join('\n\n')
      : ''

  return [
    `请基于以下来源模块内容，更新当前【${MODULE_NAMES[targetModule]}】。`,
    '本轮是一秒生成/跨模块生成，属于多步骤真实落库任务；进入读取和写入前先用 TodoWrite 建立 2-5 个短任务，后续按阶段更新。',
    '先调用工具读取来源数据和目标模块现状，再依据内置 skill 与工具返回结果执行真实修改。',
    '## 来源模块与子项',
    sourceSections.length > 0 ? sourceSections.join('\n\n') : '- 本轮未显式选择来源，请先读取目标模块现状。',
    proactiveReadRules,
    reportExecutionRules
  ].join('\n\n')
}

export function buildCrossGenerateVisiblePrompt(
  targetModule: ModuleType,
  selectedSources: CrossGenerateSelectedSource[]
): string {
  const sourceCount = selectedSources.reduce((sum, source) => sum + source.items.length, 0)
  const sourceNames = selectedSources
    .filter((source) => source.items.length > 0)
    .map((source) => MODULE_NAMES[source.moduleType])
  const sourceText = sourceNames.length > 0 ? `\n来源模块：${Array.from(new Set(sourceNames)).join('、')}` : ''
  const countText = sourceCount > 0 ? `\n已选择 ${sourceCount} 个来源` : ''

  return `请基于所选内容生成${MODULE_NAMES[targetModule]}${sourceText}${countText}`
}

export function buildCrossGeneratePromptRequest(
  targetModule: ModuleType,
  selectedSources: CrossGenerateSelectedSource[]
): CrossGeneratePromptRequest {
  return {
    visiblePrompt: buildCrossGenerateVisiblePrompt(targetModule, selectedSources),
    internalSystemPrompt: buildCrossGenerateUserPrompt(targetModule, selectedSources)
  }
}

export function getModuleChatSystemPrompt(
  moduleType: ModuleType,
  extraContext?: string,
  projectDataPath?: string,
  workspaceContext?: ModuleChatWorkspaceContext
): string {
  return [
    MODULE_CHAT_SYSTEM_PROMPTS[moduleType] || MODULE_CHAT_SYSTEM_PROMPTS.coding,
    BASE_DIALOGUE_RULES,
    buildModuleSpecificGuidance(moduleType),
    buildProjectDirectorySection(projectDataPath, moduleType, workspaceContext),
    buildCodeGraphSection(moduleType, workspaceContext),
    projectDataPath ? buildToolUsageSection() : '',
    extraContext ? `## 当前上下文\n${extraContext}` : '',
    // 存档提醒放在提示词末尾再强调一遍：弱模型对靠后的指令遵循度更高
    projectDataPath ? buildArchiveClosingReminder() : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

function buildArchiveClosingReminder(): string {
  return [
    '## ⚠️ 每轮结束前必做的存档自检（硬性要求）',
    '在给出最终回复之前，先自问：**这一轮我是否新建/修改/删除了任何文件？**',
    '- 改了，且是有意义的成果（写完或改完内容、脚本完成、修复完成、图表生成）→ **现在就调用 `git_commit_checkpoint` 工具存档**，提交信息写清本次改了什么，然后在回复里告诉用户"已存档"。',
    '- 改了，但拿不准值不值得存档 → 在回复末尾问用户一句："要不要存档这次修改？"',
    '- 没改任何文件 → 无需存档，也不要提。',
    '漏掉这一步 = 任务没有完成。绝不允许改了文件却既不存档也不询问。'
  ].join('\n')
}
