export interface PdfPreviewSelectionRect {
  left: number
  top: number
  width: number
  height: number
}
export type {
  ActiveCodingWorkspace,
  CodingWorkspaceKind,
  CodingWorkspaceProfile,
  CodingWorkspaceSelection,
  ManagedCodeServerMetadata,
  RemoteLinuxWorkspaceAuthType,
  RemoteLinuxWorkspaceConfig
} from '@shared/remoteWorkspace'
export type {
  ResearchWorkflowArtifactRef,
  ResearchWorkflowMessage,
  ResearchWorkflowRun,
  ResearchWorkflowRunStatus,
  ResearchWorkflowRuntimeSummary,
  ResearchWorkflowStageState,
  ResearchWorkflowStageStatus,
  ResearchWorkflowTriggerSource
} from '@shared/researchWorkflow'
import type { OpenCodeMemoryProjectConfig } from '@shared/openCodeMemory'

/**
 * EasyIdea project types
 * Mirrors the original EasyIdea Drizzle schema as Dexie-compatible interfaces
 */

export interface ProjectSourceReference {
  type: 'reference'
  referenceId: string
  referenceTitle: string
  pdfPath: string
}

export type ReferenceImportMode = 'simple' | 'mineru'

export type ReferenceImportStatus = 'queued' | 'preparing' | 'analyzing' | 'writing_result' | 'completed' | 'failed'

export type ReferenceImportStage = ReferenceImportStatus

/** 课题待办（首页科研工作台）；source 区分用户手动与 AI 通过 MCP 写入 */
export interface ProjectTodo {
  id: string
  text: string
  done: boolean
  /** YYYY-MM-DD */
  dueDate?: string
  createdAt: string
  doneAt?: string
  source?: ProjectWorkbenchChangeSource
}

export type ProjectWorkbenchChangeSource = 'user' | 'ai'

/** 课题状态/进度的变更记录，最近的在前，只保留有限条数 */
export interface ProjectStatusChange {
  at: string
  source: ProjectWorkbenchChangeSource
  statusId?: string
  progress?: number
  note?: string
}

/** 课题状态定义（全局，所有课题共用）；内置状态未改名时按 i18n 显示 */
export interface ProjectStatusDefinition {
  id: string
  name?: string
  color: string
  builtin?: boolean
}

export interface Project {
  id: string
  name: string
  description?: string
  major?: string
  researchDirection?: string
  template?: string
  language: string
  targetJournal?: string
  dataPath: string
  gitInitialized: boolean
  source?: ProjectSourceReference
  memoryConfig?: OpenCodeMemoryProjectConfig
  /** 课题状态（ProjectStatusDefinition.id） */
  statusId?: string
  /** 研究进度 0-100 */
  progress?: number
  todos?: ProjectTodo[]
  statusHistory?: ProjectStatusChange[]
  /** 内置示例课题（从应用资源安装），全局最多一个 */
  isSample?: boolean
  createdAt: string
  updatedAt: string
}

export interface IdeaMap {
  id: string
  projectId: string
  title: string
  nodesJson?: string
  edgesJson?: string
  mode: 'normal' | 'reproduce' | 'mindmap'
  referenceId?: string
  mainBranchNodeId?: string
  chatMessagesJson?: string
}

export interface IdeaAnnotation {
  id: string
  mapId: string
  nodeId: string
  content: string
  originalContent?: string
}

export interface IdeaSnapshot {
  id: string
  mapId: string
  snapshotJson: string
  description?: string
  createdAt: string
}

export interface WritingItem {
  id: string
  projectId: string
  itemType: 'main' | 'cover_letter' | 'response' | 'supplementary'
  templateId?: string
  filePath?: string
  pdfAnnotationsJson?: string
  pdfAiChangesJson?: string
  orderIndex: number
}

export interface WritingSnapshot {
  id: string
  itemId: string
  filesJson: string
  description?: string
  createdAt: string
}

export interface ReportItem {
  id: string
  projectId: string
  itemType: 'slides' | 'main' | 'reference_ppt'
  title?: string
  referenceId?: string
  slidesHtml?: string
  /** Slide[] JSON（由 HTML deck 同步生成，供页内编辑器使用，优先于 legacy slidesHtml） */
  slidesJson?: string
  notesJson?: string
  annotationsJson?: string
  speakerNotesJson?: string
  pptxPath?: string
  style?: string
  customStylePrompt?: string
  version?: number
  /** HTML deck 聚合入口文件路径（新一秒报告生成主源） */
  htmlFilePath?: string
  /** HTML deck manifest.updatedAt，用于判断旧编辑态 slidesJson 是否已落后于 deck 真源 */
  htmlDeckUpdatedAt?: string
  /** 锁定的模板ID */
  templateId?: string
  /** 模板来源 */
  templateSource?: 'default' | 'custom'
  /** 元素化编辑器的幻灯片模板ID（如 default, template_1 等） */
  slideTemplateId?: string
  createdAt: string
}

export interface ReportRelease {
  id: string
  itemId: string
  version: string
  slidesHtml?: string
  /** Slide[] JSON 快照 */
  slidesJson?: string
  /** HTML deck 聚合入口文件快照路径 */
  htmlFilePath?: string
  pptxPath?: string
  notes?: string
  createdAt: string
}

export interface ReportDeckManifestSlide {
  id: string
  title?: string
  fileName: string
  speakerNotes?: string
}

export interface ReportDeckManifestAsset {
  path: string
  source?: 'datahub' | 'reference' | 'file' | 'generated'
}

export interface ReportDeckManifest {
  version: 1
  itemId: string
  styleId: string
  customStylePrompt?: string
  canvas: {
    widthPt: 960
    heightPt: 540
  }
  slides: ReportDeckManifestSlide[]
  assets: ReportDeckManifestAsset[]
  updatedAt: string
  exportWarnings?: string[]
}

export interface ReportStylePreset {
  id: string
  name: string
  prompt: string
  visualRules: string[]
  editablePptxRules: string[]
  legacyTemplateId?: string
  accentColor?: string
  backgroundColor?: string
}

/** 数据Hub引用 */
export interface DatahubCitation {
  module: 'coding' | 'writing' | 'report'
  filePath: string
  lineNumber?: number
  firstLineContent?: string
  description?: string
}

export interface DatahubItem {
  id: string
  projectId: string
  type: 'chart' | 'table' | 'figure'
  name: string
  description?: string
  editorType?: 'drawio' | 'legacy_html'
  diagramXmlPath?: string
  previewSvgPath?: string
  /** 图片生成代码 HTML 文件路径 */
  sourceHtmlPath?: string
  /** 数据文件路径列表 JSON (CSV 文件路径数组) */
  dataFilePathsJson?: string
  renderedImagePath?: string
  userReplacedImagePath?: string
  /** 主图版本历史 JSON (DatahubImageVersion[]) */
  imageVersionsJson?: string
  /** 当前主图版本 id */
  currentVersionId?: string
  /** 画布最后一次与主图对齐的版本 id */
  canvasSyncedVersionId?: string
  /** 引用列表 JSON (DatahubCitation[]) */
  citationsJson?: string
  /** AI 生成配置 JSON */
  aiConfigJson?: string
  createdAt: string
  updatedAt: string
}

export type ProjectAssetSourceType = 'reference' | 'datahub' | 'file'

export type ProjectAssetVariant = 'original' | 'rendered' | 'preview' | 'editable'

export type ProjectAssetType = 'image' | 'svg' | 'xml' | 'json' | 'html' | 'csv' | 'file'

export interface ProjectAssetRef {
  assetId: string
  sourceType: ProjectAssetSourceType
  sourceId?: string
  variant: ProjectAssetVariant
  assetType: ProjectAssetType
  displayName: string
  absolutePath: string
  renderUri?: string
  mimeType?: string
  referenceId?: string
  datahubId?: string
}

export interface Reference {
  id: string
  projectId: string
  title?: string
  authorsJson?: string
  abstract?: string
  importance: number
  pdfPath?: string
  /** 提取的PDF文本（数据库中保留预览，完整文本存文件） */
  parsedText?: string
  /** 提取的PDF文本文件路径 */
  parsedTextPath?: string
  /** 提取后的文献 Markdown 文件路径 */
  parsedMarkdownPath?: string
  /** 完整提取文本的字符数（用于UI显示） */
  fullTextLength?: number
  /** 提取的PDF图片文件夹路径 */
  imagesDir?: string
  /** 提取的PDF图片数量 */
  imageCount?: number
  /** 提取的PDF图片路径列表JSON */
  imagePathsJson?: string
  sourceUrl?: string
  bibtex?: string
  aiSummary?: string
  /** 发表年份 */
  year?: string
  /** 期刊/会议名称 */
  venue?: string
  /** DOI */
  doi?: string
  /** 关键词 */
  keywords?: string[]
  importMode?: ReferenceImportMode
  importStatus?: ReferenceImportStatus
  importProgress?: number
  importStage?: ReferenceImportStage
  importError?: string
  importStartedAt?: string
  importCompletedAt?: string
  /** @deprecated 历史 MinerU 兼容字段，只读保留，不再写入。 */
  mineruOutputDir?: string
  /** @deprecated 历史 MinerU 兼容字段，只读保留，不再写入。 */
  mineruMarkdownPath?: string
  /** @deprecated 历史 MinerU 兼容字段，只读保留，不再写入。 */
  mineruAssetsDir?: string
  /** @deprecated 历史 MinerU 兼容字段，只读保留，不再写入。 */
  mineruModelSelectionJson?: string
  readerState?: 'idle' | 'generating' | 'ready' | 'error'
  readerVersion?: number
  readerArtifactsPath?: string
  readerGeneratedAt?: string
  readerSourceHash?: string
  readerError?: string
  readerJobState?: ReferenceReaderJobState
  readerJobStage?: 'idle' | 'preprocess' | 'study' | 'outline' | 'summaries' | 'translations' | 'finalize'
  readerProgress?: number
  readerUpdatedAt?: string
  readerJobId?: string
  pdfAnnotationsJson?: string
  createdAt: string
}

export type ReferenceReaderJobState = 'idle' | 'queued' | 'running' | 'partial' | 'completed' | 'failed'

export type ReferenceReaderArtifactStatus = 'idle' | 'running' | 'partial' | 'completed' | 'failed'

export interface ReferenceReaderOutlineNode {
  id: string
  title: string
  anchorId: string
  pageNumber: number
  level: number
  summary?: string
  summarySource?: 'auto' | 'manual'
  updatedAt?: string
  children?: ReferenceReaderOutlineNode[]
}

export interface ReferenceReaderParagraph {
  id: string
  anchorId: string
  blockIds: string[]
  pageNumber: number
  order: number
  label: string
  labelDisplayName: string
  text: string
  markdown: string
  rects: PdfPreviewSelectionRect[]
  summary?: string
  translation?: string
  summaryStatus?: ReferenceReaderArtifactStatus
  translationStatus?: ReferenceReaderArtifactStatus
  side: 'left' | 'right'
  sectionTitle?: string
}

export interface ReferenceReaderContextRef {
  key: string
  referenceId: string
  anchorId: string
  pageNumber: number
  label: string
  excerpt: string
  sourceType: 'outline' | 'summary' | 'paragraph'
  sourceInputPath?: string | null
  sourceLine?: number | null
  blockId?: string
  rects?: PdfPreviewSelectionRect[]
  mergedBounds?: PdfPreviewSelectionRect | null
}

export interface ReferenceReaderSectionSummary {
  anchorId: string
  title: string
  pageNumber: number
  summary: string
  summarySource?: 'auto' | 'manual'
  updatedAt?: string
}

export interface ReferenceReaderStudyKeyPoint {
  id: string
  anchorId: string
  title: string
  markdown: string
  plainText: string
  order: number
}

export interface ReferenceReaderStudySection {
  id: string
  anchorId: string
  pageNumber: number
  title: string
  order: number
  overviewMarkdown: string
  overviewPlainText: string
  flowMarkdown: string
  flowPlainText: string
  keyPoints: ReferenceReaderStudyKeyPoint[]
}

export interface ReferenceReaderOverlayCluster {
  id: string
  anchorId: string
  pageNumber: number
  order: number
  side: 'left' | 'right'
  rects: PdfPreviewSelectionRect[]
  bounds: PdfPreviewSelectionRect
}

export interface ReferenceReaderArtifacts {
  version: number
  sourceHash: string
  generatedAt: string
  outlineStatus: ReferenceReaderArtifactStatus
  summaryStatus: ReferenceReaderArtifactStatus
  translationStatus: ReferenceReaderArtifactStatus
  studyStatus?: ReferenceReaderArtifactStatus
  studyMarkdown?: string
  studySections?: ReferenceReaderStudySection[]
  blockTranslations?: Record<string, string>
  sourceOutline: ReferenceReaderOutlineNode[]
  outline: ReferenceReaderOutlineNode[]
  paragraphs: ReferenceReaderParagraph[]
}

export interface Author {
  id: string
  projectId: string
  name: string
  nameEn?: string
  /** 职称：教授、副教授、讲师、博士生、硕士生等 */
  title?: string
  titleEn?: string
  /** 研究方向 */
  researchArea?: string
  researchAreaEn?: string
  /** 院系/部门 */
  department?: string
  departmentEn?: string
  affiliation?: string
  affiliationEn?: string
  /** 国家 */
  country?: string
  countryEn?: string
  email?: string
  /** 联系电话 */
  phone?: string
  orcid?: string
  /** Web of Science ResearcherID */
  researcherId?: string
  /** Scopus Author ID */
  scopusId?: string
  isCorresponding: boolean
  isSelf: boolean
  supervisor?: string
  /** CRediT 作者贡献声明 */
  contributionRoles?: string[]
  /** 备注 */
  notes?: string
  orderIndex: number
}

/** 模块聊天会话 */
export interface ModuleChatSession {
  id: string
  projectId: string
  /** 所属模块: idea | coding | writing | report | datahub | references */
  moduleType:
    | 'idea'
    | 'coding'
    | 'writing'
    | 'report'
    | 'research'
    | 'datahub'
    | 'references'
    | 'git'
    | 'journals'
    | 'journal_submission'
    | 'skills'
  title: string
  /** 来自本项目其他模块（或其他对象作用域）的会话：被打开到当前模块里接着聊时记录来源 */
  sourceModuleType?: string
  sourceScopeKey?: string
  /** 消息列表 JSON */
  messagesJson: string
  /** 最近一次绑定的 OpenCode 对话 key */
  conversationKey?: string
  /** 最近一次绑定的 OpenCode session id */
  openCodeSessionId?: string
  scopeKey?: string
  scopeLabel?: string
  createdAt: string
  updatedAt: string
}

export type JournalSubmissionStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'waiting_user'
  | 'stopped'
  | 'completed'
  | 'failed'

export type JournalSubmissionPhase =
  | 'preflight'
  | 'searching'
  | 'navigating'
  | 'login'
  | 'submission'
  | 'handoff'
  | 'review'
  | 'completed'

export interface JournalSubmissionConsoleMessage {
  id: string
  type: 'goal' | 'step' | 'tool' | 'warning' | 'system' | 'waiting' | 'success' | 'error'
  title: string
  text: string
  detail?: string
  phase?: JournalSubmissionPhase
  createdAt: string
  toolName?: string
}

export interface JournalSubmissionArtifactRef {
  label: string
  path: string
  source: 'pdf' | 'tex' | 'directory' | 'manual'
  updatedAt?: string
}

export interface JournalSubmissionPreflight {
  checkedAt: string
  summaryText: string
  warnings: string[]
  missingFields: string[]
  missingArtifacts: string[]
  correspondingAuthorId?: string
}

export interface JournalSubmissionArtifacts {
  bootstrapUrl?: string
  bingQuery?: string
  authorInfoAuthorized?: boolean
  preflightReviewed?: boolean
  correspondingAuthor?: Partial<Author>
  mainManuscript?: JournalSubmissionArtifactRef | null
  coverLetter?: JournalSubmissionArtifactRef | null
  supplementaryFiles?: JournalSubmissionArtifactRef[]
  loopMessagesJson?: string
}

export interface JournalSubmissionAskField {
  key: string
  label: string
  type: 'text' | 'email' | 'textarea' | 'file' | 'checkbox'
  required?: boolean
  value?: string | boolean
  placeholder?: string
  helpText?: string
}

export interface JournalSubmissionPendingAskAction {
  kind: 'ask'
  id: string
  title: string
  description?: string
  fields: JournalSubmissionAskField[]
  confirmText?: string
  cancelText?: string
  allowIgnore?: boolean
}

export interface JournalSubmissionPendingWaitAction {
  kind: 'wait_user_operation'
  id: string
  title: string
  description: string
  phase: JournalSubmissionPhase
  waitReason: string
  instructions: string[]
  confirmText?: string
  floatingButtonText?: string
  confirmedAt?: string
}

export type JournalSubmissionPendingAction = JournalSubmissionPendingAskAction | JournalSubmissionPendingWaitAction

export interface JournalSubmissionSession {
  id: string
  projectId: string
  journalId: string
  journalName: string
  status: JournalSubmissionStatus
  phase: JournalSubmissionPhase
  createdAt: string
  updatedAt: string
  currentUrl?: string
  officialUrl?: string
  messagesJson: string
  preflightJson?: string
  artifactsJson?: string
  pendingActionJson?: string
  mcpServerId: string
  browserPartition: string
  userDataDir: string
}
