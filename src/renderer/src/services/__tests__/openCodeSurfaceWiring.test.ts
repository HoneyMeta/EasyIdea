import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

type SourceExpectation = {
  description: string
  file: string
  forbiddenSnippets?: string[]
  requiredSnippets: string[]
  minOccurrenceSnippets?: Array<[string, number]>
}

const projectRoot = path.resolve(__dirname, '../../../../../')

const openCodeOnlyExpectations: SourceExpectation[] = [
  {
    description: 'reference summaries go straight to the provider, not through the agent',
    file: 'src/renderer/src/pages/project/references/ReferencesPage.tsx',
    requiredSnippets: ['completeDirectly({', "callType: 'reference-summary'"],
    forbiddenSnippets: ['EasyIdeaAiService']
  },
  {
    description: 'report slide editor generation stays on EasyIdeaAiService without legacy fallback',
    file: 'src/renderer/src/pages/project/report/slideEditor/ai/aiSlideService.ts',
    requiredSnippets: ['EasyIdeaAiService.generate({', 'allowLegacyFallback: false']
  },
  {
    description: 'module chat keeps OpenCode-only message parts wiring and narrow selected context chips',
    file: 'src/renderer/src/pages/project/shared/ModuleChatPanel.tsx',
    forbiddenSnippets: [
      '交给 OpenCode 原生压缩当前会话上下文',
      '已请求 OpenCode 压缩当前上下文。',
      'OpenCode 压缩失败。',
      '需要先创建 OpenCode 会话'
    ],
    requiredSnippets: [
      'compactOpenCodeSession({',
      'handleCompactModuleChatSession',
      'ModuleCompactionStatus',
      'CONTEXT_COMPACTION_TOOLTIP',
      "import OpenCodeMessageParts from './OpenCodeMessageParts'",
      'handleOpenCodePlanDecisionHandoff({',
      'buildOpenCodeSurfaceMessageContent({',
      'internalSystemPrompt?: string',
      'const internalTaskContext = buildInternalSystemPromptSection(',
      '[options?.internalSystemPrompt, importedSessionContext].filter(Boolean)',
      'buildOpenCodeSurfaceInternalContextPrompt({',
      'formatModuleChatSessionMenuTime(s.updatedAt)',
      '<SessionMenuMeta title={fullSessionTime}>{sessionTime}</SessionMenuMeta>',
      'prependOpenCodeSessionRenameFirstPrompt(baseSystemPrompt',
      'isActiveSessionEmptyDefault()',
      'if (await isActiveSessionEmptyDefault())',
      'const baseSystemPrompt = [systemPrompt, runtime?.promptAdditions, internalTaskContext, surfaceInternalContext]',
      'systemPrompt: systemPromptForTurn',
      'supplementalFiles: options?.supplementalFiles',
      '<OpenCodeMessageParts content={sanitizedAssistantContent} parts={openCodeParts} />',
      'chipMaxWidth="min(220px, calc(100% - 72px))"'
    ]
  },
  {
    description: 'chat replies carry the session naming prompt and title to OpenCode',
    file: 'src/renderer/src/services/ApiService.ts',
    requiredSnippets: [
      'appendOpenCodeSessionNamingPrompt(',
      'isGenericOpenCodeSessionTitle(currentSessionTitle)',
      'patchDomainMcpSessionHeaders(payload.mcpServers',
      'sessionTitle: payload.sessionTitle'
    ],
    forbiddenSnippets: ['openCodeConversationBridge.ensureSession({']
  },
  {
    description: 'assistant reply streaming clears stale OpenCode surface state around new turns and errors',
    file: 'src/renderer/src/store/thunk/assistantReply.ts',
    requiredSnippets: [
      'mergeMessageOpenCodeSessionId(',
      'const clearOpenCodeSurfaceRequestState = (reason: string) => {',
      'openCodeSessionRequestsActions.sessionCleared({ sessionId: surfaceSessionKey })',
      "clearOpenCodeSurfaceRequestState('assistant-generation-start')",
      "releaseOpenCodeSurfaceRequestState('assistant-generation-complete'",
      "releaseOpenCodeSurfaceRequestState('assistant-generation-error')",
      "releaseOpenCodeSurfaceRequestState('assistant-generation-catch')"
    ]
  },
  {
    description: 'EasyIdeaAiService forces first-turn session rename through the normal OpenCode request',
    file: 'src/renderer/src/services/EasyIdeaAiService.ts',
    requiredSnippets: [
      'appendOpenCodeSessionNamingPrompt(systemPromptWithLanguage',
      'prependOpenCodeSessionRenameFirstPrompt(systemPromptWithNaming',
      'isGenericOpenCodeSessionTitle(currentSessionTitle)',
      'EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER',
      'input.messages.length <= 1'
    ]
  },
  {
    description: 'Domain MCP session rename writes the current OpenCode project directory and emits a rename event',
    file: 'src/renderer/src/services/EasyIdeaDomainMcpRendererService.ts',
    requiredSnippets: [
      'isGenericOpenCodeSessionTitle(title)',
      'ensureSessionRenameBeforeSubstantiveTool',
      'projectOpenCodeSessionMessages(rawMessages)',
      "DOCX_COMMENT_PREVIEW_INTENT_ARG = '__easyideaDocxCommentPreviewIntent'",
      'hasDocxCommentPreviewIntent(latestUserText)',
      'openCodeConversationBridge.getSession({ sessionId, workingDirectory })',
      '.listMessages({',
      'openCodeConversationBridge.updateSession({',
      'EVENT_NAMES.OPEN_CODE_SESSION_RENAMED',
      'Before calling ${toolName}, call easyidea-domain_session_rename once',
      'workingDirectory: payload.workingDirectory'
    ]
  },
  {
    description: 'main Domain MCP bridge forwards encoded OpenCode working directory context',
    file: 'src/main/services/EasyIdeaDomainMcpService.ts',
    requiredSnippets: [
      'EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER',
      'workingDirectory: this.readEncodedContextHeader(EASYIDEA_DOMAIN_WORKING_DIRECTORY_HEADER)',
      'decodeURIComponent(value)'
    ]
  },
  {
    description: 'topic titles go straight to the provider, not through the agent',
    file: 'src/renderer/src/services/ApiService.ts',
    requiredSnippets: [
      'async function generateSummaryText(input: {',
      'export async function fetchMessagesSummary({ messages, assistant }: { messages: Message[]; assistant: Assistant }) {',
      "completeDirectly({ ...input, callType: 'topic-naming' })"
    ]
  }
]

const moduleConversationExpectations: SourceExpectation[] = [
  {
    description: 'coding module chat keeps OpenCode vibe and plan conversation scopes',
    file: 'src/renderer/src/pages/project/coding/CodingPage.tsx',
    forbiddenSnippets: ["queueModuleChatSend(prompt, { mode: 'plan', includeCurrentContext: true })"],
    requiredSnippets: [
      "from '../shared/ModuleChatPanel'",
      'type ModuleChatPanelHandle',
      'useDeferredModuleChatSend({',
      'queueInternalTask: queueInternalModuleTask',
      "queueInternalModuleTask('请帮我配置项目启动项', prompt, { mode: 'plan', includeCurrentContext: true })",
      "queueInternalModuleTask(request.visiblePrompt, request.internalSystemPrompt, { mode: 'plan' })",
      '<ModuleChatPanel',
      'moduleType="coding"',
      'chatMode={chatMode}',
      'onChatModeChange={setChatMode}'
    ]
  },
  {
    description: 'report module chat keeps OpenCode vibe and plan conversation scopes',
    file: 'src/renderer/src/pages/project/report/ReportPage.tsx',
    requiredSnippets: [
      'useDeferredModuleChatSend({',
      'queueModuleChatSend(pending.visiblePrompt, {',
      'queueModuleChatSend(request.visiblePrompt, {',
      "visiblePrompt: '请根据批注修改当前报告'",
      "visiblePrompt: '请处理当前幻灯片批注'",
      "visiblePrompt: '请为当前报告生成演讲稿'",
      '<ModuleChatPanel',
      'moduleType="report"',
      'onBusyChange={setChatLoading}',
      'onAssistantTurnSettled={({ changedFiles, content, openCodeParts }) =>'
    ]
  },
  {
    description: 'idea module keeps OpenCode chat routed through the shared module chat panel',
    file: 'src/renderer/src/pages/project/idea/IdeaPage.tsx',
    requiredSnippets: [
      "from '../shared/ModuleChatPanel'",
      'type ModuleChatMessage',
      'type ModuleChatPanelHandle',
      'useDeferredModuleChatSend({',
      'queueModuleChatSend(visiblePrompt, {',
      'internalSystemPrompt: taskPrompt',
      'selectedSkills: [BUILTIN_IDEA_RESEARCH_GENERATION_SKILL]',
      '<ModuleChatPanel',
      'moduleType="idea"',
      'chatMode={chatMode}',
      'onChatModeChange={setChatMode}'
    ]
  },
  {
    description: 'writing module chat keeps OpenCode vibe and plan conversation scopes',
    file: 'src/renderer/src/pages/project/writing/WritingPage.tsx',
    forbiddenSnippets: [
      "queueModuleChatSend(userPrompt, { mode: 'plan' })",
      'queueModuleChatSend(buildTemplateSwitchPrompt(',
      'queueModuleChatSend(buildLatexRewritePrompt(',
      'queueModuleChatSend(buildPdfAnnotationApplyMessage('
    ],
    requiredSnippets: [
      "from '../shared/ModuleChatPanel'",
      'type ModuleChatPanelHandle',
      'useDeferredModuleChatSend({',
      'queueInternalTask: queueInternalModuleTask',
      "queueInternalModuleTask('请切换当前文稿模板', internalPrompt, {",
      "queueInternalModuleTask('请按选择要求改写当前 LaTeX 片段', internalPrompt, {",
      "queueInternalModuleTask('请根据 PDF 批注修改文稿', internalPrompt, {",
      'const assistantInternalSystemPrompt = request.assistantInternalSystemPrompt?.trim()',
      'internalSystemPrompt: assistantInternalSystemPrompt,',
      "queueInternalModuleTask(request.visiblePrompt, request.internalSystemPrompt, { mode: 'plan' })",
      '<ModuleChatPanel',
      'moduleType="writing"',
      'chatMode={chatMode}',
      'onChatModeChange={setChatMode}'
    ]
  },
  {
    description: 'references module auto tasks use visible prompts plus internal system prompts',
    file: 'src/renderer/src/pages/project/references/ReferencesPage.tsx',
    requiredSnippets: [
      'queueInternalTask: queueInternalModuleTask',
      "queueInternalModuleTask('请下载并解析这篇参考文献', internalPrompt, {",
      'const visiblePrompt = buildAiDiscoverVisiblePrompt(query, selectedSources || [])',
      'queueInternalModuleTask(visiblePrompt, internalPrompt, {',
      'selectedSkills: [BUILTIN_REFERENCES_WORKFLOW_SKILL]'
    ]
  },
  {
    description: 'reference viewer keeps visible PDF reading actions separate from internal task instructions',
    file: 'src/renderer/src/pages/project/references/ReferenceViewerPage.tsx',
    requiredSnippets: [
      "const visiblePrompt = String(params.userContent || params.promptContent || '').trim()",
      'await sendPromptToAssistant(visiblePrompt, {',
      'internalSystemPrompt: internalPrompt && internalPrompt !== visiblePrompt ? internalPrompt : undefined,'
    ]
  },
  {
    description: 'journals module auto tasks use visible prompts plus internal system prompts',
    file: 'src/renderer/src/pages/project/journals/JournalsPage.tsx',
    requiredSnippets: [
      'queueInternalTask: queueInternalModuleTask',
      "queueInternalModuleTask(t('journals.page.smart_match_task'), internalPrompt, {",
      'selectedSkills: [BUILTIN_JOURNALS_WORKFLOW_SKILL]'
    ]
  },
  {
    description: 'journals submission assistant hides startup and selected-element context in system prompt',
    file: 'src/renderer/src/pages/project/journals/journalSubmissionRuntime.ts',
    requiredSnippets: [
      'buildInternalTaskSystemPromptSection(',
      'runSubmissionOpenCodeTurn({',
      'const initialUserPrompt = userPrompt.trim()',
      "content: '请开始执行当前期刊投稿任务。'"
    ]
  },
  {
    description: 'datahub module chat keeps OpenCode vibe scope across all shared entry points',
    file: 'src/renderer/src/pages/project/datahub/DataHubPage.tsx',
    requiredSnippets: ['<ModuleChatPanel', 'moduleType="datahub"', 'onBusyChange={setChatLoading}'],
    forbiddenSnippets: ['runVibeToolCallLoop', 'runPlanToolCallLoop']
  },
  {
    description: 'datahub edit module keeps OpenCode edit chat routed through the shared module chat panel',
    file: 'src/renderer/src/pages/project/datahub/DataHubEditorPage.tsx',
    requiredSnippets: ['<ModuleChatPanel', 'moduleType="datahub"', 'onBusyChange={setChatLoading}'],
    forbiddenSnippets: ['runVibeToolCallLoop', 'runPlanToolCallLoop']
  },
  {
    description: 'git module chat keeps OpenCode chat routed through the shared module chat panel',
    file: 'src/renderer/src/pages/project/git/ProjectGitPage.tsx',
    requiredSnippets: ['<ModuleChatPanel', 'moduleType="git"', 'chatMode={chatMode}', 'onChatModeChange={setChatMode}'],
    forbiddenSnippets: ['runVibeToolCallLoop', 'runPlanToolCallLoop']
  },
  {
    description: 'researchclaw uses shared OpenCode message thunk with runtime module keys and merged MCP servers',
    file: 'src/renderer/src/windows/mini/home/ResearchClawMiniView.tsx',
    forbiddenSnippets: [
      '交给 OpenCode 原生压缩当前会话上下文',
      '已请求 OpenCode 压缩当前科研Claw上下文。',
      'OpenCode 压缩失败。',
      '需要先产生一个 OpenCode 会话'
    ],
    requiredSnippets: [
      'resolveLatestOpenCodeSessionIdFromMessages',
      'activeResearchClawOpenCodeSessionId',
      'compactOpenCodeSession({',
      'handleCompactResearchClawSession',
      'bottomStatus={researchClawCompacting ? <ContextCompactionStatus /> : undefined}',
      'CONTEXT_COMPACTION_TOOLTIP',
      'handleOpenCodePlanDecisionHandoff({',
      'mergeOpenCodeSurfaceMcpServers(',
      'sendMessageThunk(message, blocks, assistantForSend, workingTopic.id, {',
      'moduleKey: runtimeModuleKey',
      "surface: 'research-claw'",
      'mcpServers: mergedMcpServers,',
      'memory: openCodeMemoryConfig,',
      'const activeTopicWorkingDirectory = useMemo(',
      'workingDirectory: effectiveConversationWorkingDirectory,',
      'currentOpenCodeModelId={researchClawOpenCodeModelId}',
      'onOpenCodeContextMetricsChange={handleOpenCodeContextMetricsChange}'
    ]
  }
]

const sharedHelperExpectations: SourceExpectation[] = [
  {
    description: 'conversation preparation leaves OpenCode compaction to OpenCode only',
    file: 'src/renderer/src/services/ConversationService.ts',
    forbiddenSnippets: [
      'SessionCompactionService',
      'compactMessagesForModel',
      'Compressed earlier conversation context',
      'ResearchClaw compression snapshot'
    ],
    requiredSnippets: ['modelMessages: await convertMessagesToSdkMessages(uiMessages', "promptAdditions: ''"]
  },
  {
    description: 'OpenCode compact bridge delegates manual compaction to native session summarize',
    file: 'src/renderer/src/services/OpenCodeConversationBridge.ts',
    requiredSnippets: [
      'async compactSession(input: CompactSessionInput): Promise<boolean>',
      'window.api.openCodeConversation.compactSession(input)'
    ]
  },
  {
    description: 'OpenCode main service calls the native summarize endpoint for manual compaction',
    file: 'src/main/services/OpenCodeConversationService.ts',
    forbiddenSnippets: ['Compressed earlier conversation context'],
    requiredSnippets: [
      'compactSession = async',
      '/summarize',
      'providerID: validation.provider.id',
      'modelID: validation.modelId'
    ]
  },
  {
    description: 'manual compaction UI uses neutral context text and a transient running status',
    file: 'src/renderer/src/components/ContextCompactionStatus.tsx',
    forbiddenSnippets: [
      '交给 OpenCode 原生压缩当前会话上下文',
      '已请求 OpenCode 压缩当前上下文。',
      'OpenCode 压缩失败。',
      '需要先产生一个 OpenCode 会话',
      '需要先创建 OpenCode 会话'
    ],
    requiredSnippets: [
      "CONTEXT_COMPACTION_TOOLTIP = 'moduleChat.compaction.tooltip'",
      "CONTEXT_COMPACTION_RUNNING_TITLE = 'moduleChat.compaction.runningTitle'",
      "CONTEXT_COMPACTION_RUNNING_BODY = 'moduleChat.compaction.runningBody'",
      'role="status"',
      'aria-live="polite"'
    ]
  },
  {
    description: 'the manual compaction texts keep their neutral wording in the Chinese locale',
    file: 'src/renderer/src/i18n/locales/zh-CN.json',
    requiredSnippets: [
      '"tooltip": "压缩当前会话的上下文，整理较早内容以释放上下文空间。"',
      '"runningTitle": "正在压缩上下文"',
      '"runningBody": "正在整理较早的对话内容，以便后续回复继续保留关键信息。"'
    ]
  },
  {
    description: 'manual compaction refresh writes back only OpenCode message projection metadata',
    file: 'src/renderer/src/services/OpenCodeCompactionService.ts',
    forbiddenSnippets: ['Compressed earlier conversation context', 'ResearchClaw compression snapshot'],
    requiredSnippets: [
      'refreshLatestOpenCodeAssistantMessage',
      'openCodeConversationBridge.listMessages',
      'projectOpenCodeSessionMessages(rawMessages)',
      'mergeMessageOpenCodeParts(',
      'newMessagesActions.updateMessage('
    ]
  },
  {
    description:
      'writing workspace focus request carries visible assistant text separately from hidden internal prompt',
    file: 'src/renderer/src/services/WritingWorkspaceFocusService.ts',
    requiredSnippets: ['assistantInternalSystemPrompt?: string | null']
  },
  {
    description: 'preload writing workspace focus bridge forwards hidden internal prompt field',
    file: 'src/preload/index.ts',
    requiredSnippets: ['assistantInternalSystemPrompt?: string | null']
  },
  {
    description: 'writing PDF preview service builds a short visible assistant input and hidden internal prompt',
    file: 'src/main/services/WritingPdfPreviewWindowService.ts',
    requiredSnippets: ["assistantInput: '请基于 PDF 选区修改对应的 LaTeX 内容'", 'assistantInternalSystemPrompt,']
  },
  {
    description: 'PDF preview window forwards annotation tasks as visible text plus hidden internal prompt',
    file: 'src/renderer/src/windows/pdfPreview/PdfPreviewWindowApp.tsx',
    requiredSnippets: [
      "assistantInput: i18n.t('pdfPreview.applyAnnotationsAssistantInput')",
      'assistantInternalSystemPrompt,'
    ]
  },
  {
    description: 'cross-module generation builds visible prompt requests separate from full internal prompts',
    file: 'src/renderer/src/pages/project/cross-generate/crossGeneratePrompts.ts',
    requiredSnippets: [
      'export interface CrossGeneratePromptRequest {',
      'visiblePrompt: string',
      'internalSystemPrompt: string',
      'export function buildCrossGenerateVisiblePrompt(',
      'export function buildCrossGeneratePromptRequest('
    ]
  },
  {
    description: 'shared OpenCode surface builder handles workspace roots and contextual file parts',
    file: 'src/renderer/src/services/OpenCodeSurfaceService.ts',
    requiredSnippets: [
      'export function buildOpenCodeSurfaceMessageContent(',
      'export async function resolveOpenCodeSurfaceWorkingDirectory(',
      'export function mergeOpenCodeSurfaceMcpServers(',
      "parts.push({ type: 'image', image })"
    ]
  },
  {
    description: 'compact OpenCode timeline rows are used for non-text parts',
    file: 'src/renderer/src/pages/project/shared/opencodeParts/OpenCodeToolPart.tsx',
    requiredSnippets: ['OpenCodeCompactEventRow', 'defaultCollapsed', 'title={getToolSummary(part) || part.toolName ||']
  },
  {
    description: 'topic auto rename goes through fetchMessagesSummary helper',
    file: 'src/renderer/src/hooks/useTopic.ts',
    requiredSnippets: ['fetchMessagesSummary({ messages: named.messages, assistant })']
  }
]

describe('app OpenCode surface wiring', () => {
  it.each(openCodeOnlyExpectations)(
    '$description',
    ({ file, forbiddenSnippets, requiredSnippets, minOccurrenceSnippets }) => {
      const source = fs.readFileSync(path.join(projectRoot, file), 'utf8')

      for (const snippet of requiredSnippets) {
        expect(source).toContain(snippet)
      }

      for (const snippet of forbiddenSnippets ?? []) {
        expect(source).not.toContain(snippet)
      }

      for (const [snippet, minCount] of minOccurrenceSnippets ?? []) {
        const actualCount = source.split(snippet).length - 1
        expect(actualCount).toBeGreaterThanOrEqual(minCount)
      }
    }
  )

  it.each(moduleConversationExpectations)(
    '$description',
    ({ file, forbiddenSnippets, requiredSnippets, minOccurrenceSnippets }) => {
      const source = fs.readFileSync(path.join(projectRoot, file), 'utf8')

      for (const snippet of requiredSnippets) {
        expect(source).toContain(snippet)
      }

      for (const snippet of forbiddenSnippets ?? []) {
        expect(source).not.toContain(snippet)
      }

      for (const [snippet, minCount] of minOccurrenceSnippets ?? []) {
        const actualCount = source.split(snippet).length - 1
        expect(actualCount).toBeGreaterThanOrEqual(minCount)
      }
    }
  )

  it.each(sharedHelperExpectations)('$description', ({ file, forbiddenSnippets, requiredSnippets }) => {
    const source = fs.readFileSync(path.join(projectRoot, file), 'utf8')

    for (const snippet of requiredSnippets) {
      expect(source).toContain(snippet)
    }

    for (const snippet of forbiddenSnippets ?? []) {
      expect(source).not.toContain(snippet)
    }
  })
})
