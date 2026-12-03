/**
 * crossGenerateTools.ts - 跨模块工具定义与执行
 * 定义所有供AI Tool Calling使用的跨模块读取/修改工具
 */
import { loggerService } from '@logger'
import {
  commitPdfAnnotationChanges,
  parsePdfAiChangesJson,
  parsePdfAnnotationsJson,
  serializePdfAiChanges,
  serializePdfAnnotations
} from '@renderer/components/Preview/pdfAnnotationUtils'
import { isValidModel } from '@renderer/config/models'
import { db } from '@renderer/databases'
import { normalizeIdeaBlocks } from '@renderer/pages/project/idea/utils/ideaBlocks'
import { normalizeIdeaText } from '@renderer/pages/project/idea/utils/normalizeIdeaText'
import { AcademicSearchService } from '@renderer/services/AcademicSearchService'
import {
  createDatahubAssetReference,
  resolveProjectAssetReference,
  toFileRenderUri
} from '@renderer/services/AssetReferenceService'
import { getImageModel, getProviderByModel } from '@renderer/services/AssistantService'
import BillingService from '@renderer/services/BillingService'
import { CodingWorkspaceGateway } from '@renderer/services/CodingWorkspaceGateway'
import { CrossModuleService, type ModuleType } from '@renderer/services/CrossModuleService'
import { EasyIdeaAiService, type EasyIdeaImageOperation } from '@renderer/services/EasyIdeaAiService'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import { getExperimentRunsForTool, recordExperimentRun } from '@renderer/services/ExperimentRunLogService'
import NavigationService from '@renderer/services/NavigationService'
import {
  commitReferenceCorpusImport,
  type CorpusImportSourceType,
  exportReferenceCorpusRejectionLog,
  getReferenceCorpusImportBatch,
  previewReferenceCorpusImport
} from '@renderer/services/ReferenceCorpusImportService'
import {
  buildReferenceGroundedAnswer,
  searchReferenceLibraryPassages
} from '@renderer/services/ReferenceLibraryQaService'
import {
  buildAiDisclosureChecklist,
  getRevisionMatrix,
  saveRevisionMatrix,
  validateComplianceReport
} from '@renderer/services/ResearchComplianceArtifactService'
import {
  runCitationIntegrityCheck,
  runExportLibraryBibtex,
  runExportResearchDocument,
  runExportResponseLetter,
  runFormatCheck,
  runSplitReviewerComments
} from '@renderer/services/ResearchWritingToolService'
import {
  analyzeWritingStyleProfile,
  checkWritingQualityPatterns
} from '@renderer/services/WritingResearchQualityService'
import WritingWorkspaceFocusService from '@renderer/services/WritingWorkspaceFocusService'
import type { Model, Provider } from '@renderer/types'
import { IMAGE_GENERATION_PRICE_CNY } from '@renderer/types/billing'
import type { DatahubCitation } from '@renderer/types/easyidea'
import { formatApiHost, routeToEndpoint } from '@renderer/utils/api'
import { FILE_CREATE_APPEND_MAX_LINES } from '@renderer/utils/fileToolLimits'
import type { DocxWorkbenchNativeActionRequest } from '@shared/docxWorkbench'
import type {
  WritingDocxContentKind,
  WritingDocxEquationContext,
  WritingDocxReviewKind,
  WritingDocxReviewStatus,
  WritingDocxReviewTarget,
  WritingDocxTableContext
} from '@shared/writingDocx'
import type { PdfAnnotationCommitChange } from '@shared/writingPdfPreview'
import { v4 as uuidv4 } from 'uuid'

import {
  CANVAS_SHAPE_NAMES,
  canvasAddEdge,
  canvasAddImage,
  canvasAddShape,
  canvasAlign,
  canvasAudit,
  canvasClear,
  canvasDistribute,
  canvasInspect,
  canvasUpdateCell,
  canvasZOrder,
  withCanvasLock
} from '../datahub/datahubCanvasModel'
import { trimUniformCropBorders } from '../datahub/datahubCropTrim'
import { decodeDataUrlToBytes, renderSvgToPngBytes } from '../datahub/datahubImageExport'
import { isDatahubImmutableVersionPath } from '../datahub/datahubImageVersions'
import { buildDatahubTablePreviewSvg } from '../datahub/datahubTablePreview'
import { exportDrawioXmlAssets, isDrawioExportTimeout } from '../datahub/drawio/drawioAssetExport'
import { applyDiagramOperations, EMPTY_DRAWIO_XML, ensureMxFile } from '../datahub/drawio/drawioUtils'
import { resolveDrawioImageSource } from '../datahub/imageTextDrawio'
import { renderPlotlySpecAssets } from '../datahub/plotly/plotlyAssetRender'
import {
  applyAcademicPlotlySpecDefaults,
  buildPlotlyImageCellXml,
  DEFAULT_PLOTLY_HEIGHT,
  DEFAULT_PLOTLY_WIDTH,
  defaultPlotlyManifest,
  findPlotlyChartEntry,
  getCellGeometry,
  inferPlotlyChartType,
  normalizePlotlyManifest,
  normalizePlotlySpecInput,
  type PlotlyChartManifestEntry,
  type PlotlyChartSpec,
  pngBytesToDataUri,
  sanitizeChartId
} from '../datahub/plotly/plotlyUtils'
import {
  getJournalDetail,
  type JournalOfficialLink,
  type JournalRecommendationCandidate,
  type JournalRecord,
  resolveJournalRecommendations,
  searchJournalExternalEvidence
} from '../journals/journalDataService'
import { searchJournalOfficialSite } from '../journals/journalOfficialSiteSearch'
import { collectJournalInnovationContext } from '../journals/journalSmartMatch'
import { applyJournalsSmartMatchSync } from '../journals/journalSmartMatchSync'
import { getCachedJournalRecord, mergeJournalRecommendationFields } from '../journals/journalViewState'
import { applyReferencesDiscoverSyncState } from '../references/referenceDiscoverSyncState'
import { type HtmlDeckSlideInput, normalizeReportSpeakerNotesInput } from '../report/htmlDeckService'
import { htmlSlidesToSlides } from '../report/slideEditor/utils/htmlToSlides'
import { parseGeneratedHtml } from '../report/templateService'
import {
  attachAnnotationSections,
  buildEIPaperTextBlockRanges,
  EIPAPER_PROPOSAL_EVENT,
  type EIPaperAnnotation,
  type EIPaperAnnotationKind,
  type EIPaperAnnotationStatus,
  type EIPaperDocument,
  type EIPaperProposalSavedEventDetail,
  parseEIPaperDocument,
  serializeEIPaperDocument,
  splitEIPaperProposalTextByBlocks
} from '../writing/eipaper'
import {
  buildWritableLatexTemplateList,
  LATEX_TEMPLATES,
  type LatexTemplateOption,
  materializeCustomLatexTemplate
} from '../writing/latexTemplates'
import {
  listDocxEditorSessions,
  resolveDocxEditorSession,
  type WordDocxEditorSessionApi
} from '../writing/writingDocxSessionStore'
import { resolveDatahubImagePrompt } from './datahubImagePromptArgs'
import {
  areComparableTextsCompatible,
  getDocxSaveRevisionExplicitRange,
  getSourceTextHint,
  hasDocxSaveRevisionLocatorArgs,
  normalizeDocxSaveRevisionComparableText,
  resolveDocxSaveRevisionLocator
} from './docxSaveRevisionLocator'
import { enqueueDocxSaveRevisionForFile } from './docxSaveRevisionQueue'
import {
  buildDocxSaveRevisionBlockedByOfflineTransactionResponse,
  executeDocxWorkbenchRequest,
  findMissingDocxCitations,
  getActiveDocxOfflineTransactionForTool
} from './docxToolGuards'
import { buildEipaperListTargetsPaginationState } from './eipaperPagination'
import { normalizeReportDeckAssetsArg, normalizeReportDeckSlidesArg } from './reportDeckToolArgs'

const logger = loggerService.withContext('CrossGenerateTools')

/** Diagnostics for save_revision: goes to the app log (never next to the user's document). */
async function appendSaveRevisionDebug(filePath: string, data: Record<string, unknown>): Promise<void> {
  logger.info('writing_docx_save_revision', { filePath, ...data })
}

function getFileNameFromPath(filePath: string): string {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  const index = normalized.lastIndexOf('/')
  return index >= 0 ? normalized.slice(index + 1) : normalized
}

function getDirNameFromPath(filePath: string): string {
  const normalized = normalizePath(String(filePath || '').trim())
  const index = normalized.lastIndexOf('/')
  return index > 0 ? normalized.slice(0, index) : ''
}

function normalizeLocalPathForCompare(filePath: string): string {
  return String(filePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

function getReportDeckSlideTitleFromFile(filePath: string, fallback: string): string {
  const name = getFileNameFromPath(filePath)
    .replace(/\.html?$/i, '')
    .replace(/^[\d\s_.-]+/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
  return name || fallback
}

function compactToolText(value: unknown, maxLength = 240): string {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text
}

async function readReportDeckSlidesFromSourceDir(sourceDir: string): Promise<HtmlDeckSlideInput[]> {
  const normalizedDir = String(sourceDir || '').trim()
  if (!normalizedDir) return []
  const files = ((await window.api.file.getDirectoryStructureAll(normalizedDir).catch(() => [])) || []) as Array<{
    type?: string
    name?: string
    externalPath?: string
    path?: string
  }>
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const htmlFiles = files
    .filter(
      (file) => file.type === 'file' && /\.html?$/i.test(String(file.name || file.externalPath || file.path || ''))
    )
    .map((file) => ({
      name: String(file.name || getFileNameFromPath(file.externalPath || file.path || '')),
      path: String(file.externalPath || file.path || '')
    }))
    .filter((file) => file.path && !/^index\.html?$/i.test(file.name))
    .sort((a, b) => collator.compare(a.name, b.name))

  const slides: HtmlDeckSlideInput[] = []
  for (const [index, file] of htmlFiles.entries()) {
    const html = ((await window.api.fs.readText(file.path).catch(() => '')) || '').trim()
    if (!html) continue
    slides.push({
      id: `slide-${index + 1}`,
      title: getReportDeckSlideTitleFromFile(file.name, `Slide ${index + 1}`),
      html
    })
  }
  return slides
}

async function resolveReportDeckSlidesForSave(params: {
  slides: ReturnType<typeof normalizeReportDeckSlidesArg>
  sourceDir?: string
}): Promise<HtmlDeckSlideInput[]> {
  const resolvedSlides: HtmlDeckSlideInput[] = []
  for (const [index, slide] of params.slides.entries()) {
    let html = String(slide.html || '').trim()
    let htmlFilePath = String(slide.htmlFilePath || '').trim()
    if (!htmlFilePath && /\.html?$/i.test(html) && !/[<>\n]/.test(html)) {
      htmlFilePath = html
      html = ''
    }
    if (!html && htmlFilePath) {
      html = ((await window.api.fs.readText(htmlFilePath).catch(() => '')) || '').trim()
    }
    if (!html) continue
    resolvedSlides.push({
      id: slide.id || `slide-${index + 1}`,
      title:
        slide.title || (htmlFilePath ? getReportDeckSlideTitleFromFile(htmlFilePath, `Slide ${index + 1}`) : undefined),
      html,
      speakerNotes: slide.speakerNotes
    })
  }

  if (resolvedSlides.length > 0) return resolvedSlides
  return readReportDeckSlidesFromSourceDir(params.sourceDir || '')
}

async function resolveReportDeckSingleSlideForSave(args: Record<string, unknown>): Promise<HtmlDeckSlideInput | null> {
  const directSlide = {
    id: hasNonEmptyValue(args.id) ? String(args.id).trim() : undefined,
    title: hasNonEmptyValue(args.title) ? String(args.title).trim() : undefined,
    html: hasNonEmptyValue(args.html) ? String(args.html).trim() : '',
    htmlFilePath: hasNonEmptyValue(args.htmlFilePath) ? String(args.htmlFilePath).trim() : undefined,
    speakerNotes: hasNonEmptyValue(args.speakerNotes) ? String(args.speakerNotes).trim() : undefined
  }
  const normalizedSlides = normalizeReportDeckSlidesArg(args.slide ?? directSlide)
  const slides = await resolveReportDeckSlidesForSave({
    slides: normalizedSlides.length > 0 ? normalizedSlides.slice(0, 1) : [directSlide],
    sourceDir: undefined
  })
  return slides[0] || null
}

type ReportHtmlSlidePatchOperation = {
  type: 'set_style' | 'set_css_rule' | 'set_attribute' | 'replace_text'
  selector?: string
  property?: string
  value?: string
  name?: string
  find?: string
  replace?: string
}

function normalizeReportHtmlSlidePatchOperations(value: unknown): ReportHtmlSlidePatchOperation[] {
  if (Array.isArray(value)) return value as ReportHtmlSlidePatchOperation[]
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed)
        ? (parsed as ReportHtmlSlidePatchOperation[])
        : [parsed as ReportHtmlSlidePatchOperation]
    } catch {
      return []
    }
  }
  if (value && typeof value === 'object') return [value as ReportHtmlSlidePatchOperation]
  return []
}

function serializeReportPatchDocument(doc: Document, originalHtml: string): string {
  const prefix = /^\s*<!doctype/i.test(originalHtml) ? '<!DOCTYPE html>\n' : ''
  return `${prefix}${doc.documentElement.outerHTML}`
}

function updateCssDeclarations(cssText: string, selector: string, property: string, value: string) {
  const normalizedSelector = selector.trim()
  const normalizedProperty = property.trim()
  let updated = false
  const nextCss = cssText.replace(/([^{}]+)\{([^{}]*)\}/g, (match, selectorText: string, body: string) => {
    const selectors = String(selectorText)
      .split(',')
      .map((item) => item.trim())
    if (!selectors.includes(normalizedSelector)) return match

    const declarations = String(body)
      .split(';')
      .map((item) => item.trim())
      .filter(Boolean)
    let propertyUpdated = false
    const nextDeclarations = declarations.map((declaration) => {
      const separatorIndex = declaration.indexOf(':')
      if (separatorIndex < 0) return declaration
      const name = declaration.slice(0, separatorIndex).trim()
      if (name.toLowerCase() !== normalizedProperty.toLowerCase()) return declaration
      propertyUpdated = true
      return `${name}: ${value}`
    })
    if (!propertyUpdated) nextDeclarations.push(`${normalizedProperty}: ${value}`)
    updated = true
    return `${selectorText}{ ${nextDeclarations.join('; ')}; }`
  })
  return { cssText: nextCss, updated }
}

function applyReportHtmlSlidePatch(html: string, operations: ReportHtmlSlidePatchOperation[]) {
  let nextHtml = html
  const applied: string[] = []
  const warnings: string[] = []

  for (const [index, operation] of operations.entries()) {
    const type = String(operation.type || '').trim() as ReportHtmlSlidePatchOperation['type']
    if (type === 'replace_text') {
      const find = String(operation.find || '')
      if (!find) throw new Error(`operation ${index + 1}: find 不能为空`)
      const replacement = String(operation.replace ?? '')
      if (!nextHtml.includes(find)) throw new Error(`operation ${index + 1}: 未找到待替换文本`)
      nextHtml = nextHtml.replace(find, replacement)
      applied.push(`replace_text:${find.length}`)
      continue
    }

    const doc = new DOMParser().parseFromString(nextHtml, 'text/html')
    const selector = String(operation.selector || '').trim()
    if (!selector) throw new Error(`operation ${index + 1}: selector 不能为空`)

    if (type === 'set_style') {
      const property = String(operation.property || '').trim()
      if (!property) throw new Error(`operation ${index + 1}: property 不能为空`)
      const value = String(operation.value ?? '')
      const elements = Array.from(doc.querySelectorAll<HTMLElement>(selector))
      if (elements.length === 0) throw new Error(`operation ${index + 1}: selector 未匹配元素: ${selector}`)
      for (const element of elements) {
        element.style.setProperty(property, value)
      }
      nextHtml = serializeReportPatchDocument(doc, nextHtml)
      applied.push(`set_style:${selector}:${property}`)
      continue
    }

    if (type === 'set_attribute') {
      const name = String(operation.name || '').trim()
      if (!name) throw new Error(`operation ${index + 1}: name 不能为空`)
      const value = String(operation.value ?? '')
      const elements = Array.from(doc.querySelectorAll(selector))
      if (elements.length === 0) throw new Error(`operation ${index + 1}: selector 未匹配元素: ${selector}`)
      for (const element of elements) {
        element.setAttribute(name, value)
      }
      nextHtml = serializeReportPatchDocument(doc, nextHtml)
      applied.push(`set_attribute:${selector}:${name}`)
      continue
    }

    if (type === 'set_css_rule') {
      const property = String(operation.property || '').trim()
      if (!property) throw new Error(`operation ${index + 1}: property 不能为空`)
      const value = String(operation.value ?? '')
      let matchedRule = false
      const styleEls = Array.from(doc.querySelectorAll('style'))
      for (const styleEl of styleEls) {
        const updated = updateCssDeclarations(styleEl.textContent || '', selector, property, value)
        if (updated.updated) {
          styleEl.textContent = updated.cssText
          matchedRule = true
        }
      }
      if (!matchedRule) {
        const styleEl = doc.createElement('style')
        styleEl.textContent = `\n${selector} { ${property}: ${value}; }\n`
        doc.head.appendChild(styleEl)
        warnings.push(`未找到 ${selector} 的 CSS 规则，已追加新规则。`)
      }
      nextHtml = serializeReportPatchDocument(doc, nextHtml)
      applied.push(`set_css_rule:${selector}:${property}`)
      continue
    }

    throw new Error(`operation ${index + 1}: 不支持的 type: ${String(operation.type || '')}`)
  }

  return { html: nextHtml, applied, warnings }
}

async function autoRenderDrawioAssets(params: {
  itemId: string
  projectDataPath: string
  diagramXmlPath?: string
  previewSvgPath?: string
  renderedImagePath?: string
}) {
  const diagramXmlPath = String(params.diagramXmlPath || '').trim()
  if (!diagramXmlPath) return null

  const xmlContent = ((await window.api.fs.readText(diagramXmlPath)) || '').trim()
  if (!xmlContent) {
    throw new Error(`draw.io XML is empty or unreadable: ${diagramXmlPath}`)
  }

  const itemDir = `${params.projectDataPath}/datahub/${params.itemId}`
  const previewSvgPath = String(params.previewSvgPath || `${itemDir}/preview.svg`)
  const renderedImagePath = resolveSafeRenderTargetPath(params.renderedImagePath, itemDir)
  let exported: Awaited<ReturnType<typeof exportDrawioXmlAssets>>
  try {
    exported = await exportDrawioXmlAssets(xmlContent)
  } catch (error) {
    // 首次导出时 draw.io 还在冷启动，第二次通常很快；只对超时重试一次
    if (!isDrawioExportTimeout(error)) throw error
    logger.warn('draw.io preview export timed out, retrying once', error as Error)
    exported = await exportDrawioXmlAssets(xmlContent)
  }
  const { svgContent, pngBytes } = exported

  await window.api.file.mkdir(itemDir).catch(() => {})
  await window.api.file.write(previewSvgPath, svgContent)
  await window.api.file.write(renderedImagePath, pngBytes)
  await CrossModuleService.datahubUpdateItem(
    params.itemId,
    {
      editorType: 'drawio',
      previewSvgPath,
      renderedImagePath
    },
    { versionSource: 'canvas_render' }
  )

  return {
    previewSvgPath,
    renderedImagePath
  }
}

function normalizeDataFilePaths(dataFilePathsJson?: unknown): string[] {
  if (!hasNonEmptyValue(dataFilePathsJson)) return []

  try {
    const parsed = typeof dataFilePathsJson === 'string' ? JSON.parse(dataFilePathsJson) : dataFilePathsJson
    if (!Array.isArray(parsed)) return []
    return parsed.map((value) => String(value || '').trim()).filter((value) => value.length > 0)
  } catch {
    return []
  }
}

function resolveFirstCsvDataFilePath(dataFilePathsJson?: unknown): string {
  return normalizeDataFilePaths(dataFilePathsJson).find((filePath) => /\.csv$/i.test(filePath)) || ''
}

async function autoRenderCsvTableAssets(params: {
  itemId: string
  projectDataPath: string
  name?: string
  description?: string
  dataFilePathsJson?: unknown
  previewSvgPath?: string
  renderedImagePath?: string
}) {
  const csvPath = resolveFirstCsvDataFilePath(params.dataFilePathsJson)
  if (!csvPath) return null

  const csvText = ((await window.api.fs.readText(csvPath)) || '').trim()
  if (!csvText) {
    throw new Error(`CSV data file is empty or unreadable: ${csvPath}`)
  }

  const itemDir = `${params.projectDataPath}/datahub/${params.itemId}`
  const previewSvgPath = String(params.previewSvgPath || `${itemDir}/preview.svg`)
  const renderedImagePath = resolveSafeRenderTargetPath(params.renderedImagePath, itemDir)
  const svgContent = buildDatahubTablePreviewSvg({
    csvText,
    description: params.description,
    title: params.name
  })
  const pngBytes = await renderSvgToPngBytes(svgContent)

  await window.api.file.mkdir(itemDir).catch(() => {})
  await window.api.file.write(previewSvgPath, svgContent)
  await window.api.file.write(renderedImagePath, pngBytes)
  await CrossModuleService.datahubUpdateItem(
    params.itemId,
    {
      editorType: 'drawio',
      previewSvgPath,
      renderedImagePath
    },
    { versionSource: 'canvas_render' }
  )

  return {
    csvPath,
    previewSvgPath,
    renderedImagePath
  }
}

type DatahubImageModelRuntime = {
  model: Model
  managed: boolean
}

function normalizeImageSaveMode(value: unknown, fallback: 'draft' | 'replace_item' | 'create_item') {
  const normalized = String(value || '').trim()
  if (normalized === 'draft' || normalized === 'replace_item' || normalized === 'create_item') {
    return normalized
  }
  return fallback
}

function normalizeImageOutputFormat(value: unknown): 'png' | 'webp' {
  return String(value || '')
    .trim()
    .toLowerCase() === 'webp'
    ? 'webp'
    : 'png'
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mimeType: string } {
  const match = /^data:([^;,]+);base64,(.+)$/i.exec(dataUrl.trim())
  if (!match) {
    throw new Error('Invalid image data URL')
  }

  const binary = atob(match[2].replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }

  return {
    bytes,
    mimeType: match[1] || 'image/png'
  }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const { bytes, mimeType } = dataUrlToBytes(dataUrl)
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return new Blob([buffer], { type: mimeType })
}

async function fetchImageBytesFromUrl(url: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to download generated image: ${response.status}`)
  }

  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    mimeType: response.headers.get('content-type') || 'image/png'
  }
}

async function extractImageBytesFromEasyIdeaPayload(payload: Record<string, any>) {
  const firstImage = Array.isArray(payload.data) ? payload.data[0] : null
  const b64 = typeof firstImage?.b64_json === 'string' ? firstImage.b64_json : ''
  if (b64) {
    return dataUrlToBytes(`data:image/png;base64,${b64}`)
  }

  const dataUrl = typeof firstImage?.data === 'string' ? firstImage.data : ''
  if (dataUrl.startsWith('data:')) {
    return dataUrlToBytes(dataUrl)
  }

  const url = typeof firstImage?.url === 'string' ? firstImage.url : ''
  if (url) {
    return fetchImageBytesFromUrl(url)
  }

  throw new Error('Image generation response did not contain b64_json or url')
}

function getDatahubImageGenerationDir(projectDataPath: string, itemId: string, versionId: string) {
  return `${projectDataPath}/datahub/${itemId}/image-generations/${versionId}`
}

function getConfiguredDatahubImageModel(): DatahubImageModelRuntime {
  const model = getImageModel()
  if (!isValidModel(model) || !EasyIdeaAiService.isImageGenerationReady(model)) {
    throw new Error('当前未配置可用的默认生图模型，请先在设置中选择 EasyIdea 托管生图模型或自定义生图模型。')
  }

  return {
    model,
    managed: EasyIdeaAiService.isManagedImageModel(model)
  }
}

function getImageModelDisplayName(model: Model): string {
  return [model.name || model.id, model.provider].filter(Boolean).join(' | ')
}

function getImageModelProvider(model: Model): Provider {
  const provider = getProviderByModel(model)
  if (!provider || provider.id !== model.provider) {
    throw new Error(`生图模型 ${getImageModelDisplayName(model)} 所属服务不存在或已被删除。`)
  }

  return provider
}

function getOpenAIImageEndpoint(model: Model, provider: Provider, operation: EasyIdeaImageOperation): string {
  const apiHost = String(provider?.apiHost || '').trim()
  if (!apiHost) {
    throw new Error(`生图模型 ${getImageModelDisplayName(model)} 所属服务未配置 API 地址。`)
  }

  const routed = routeToEndpoint(apiHost)
  if (routed.endpoint.startsWith('images/')) {
    const expectedEndpoint = `images/${operation}`
    if (routed.endpoint !== expectedEndpoint) {
      throw new Error(
        `生图模型 ${getImageModelDisplayName(model)} 的 API 地址绑定到 ${routed.endpoint}，不能执行 ${expectedEndpoint}。`
      )
    }

    return `${formatApiHost(routed.baseURL).replace(/\/$/, '')}/${routed.endpoint}`
  }

  return `${formatApiHost(apiHost).replace(/\/$/, '')}/images/${operation}`
}

function getImageApiErrorMessage(payload: Record<string, any> | null, fallback: string): string {
  if (typeof payload?.message === 'string' && payload.message.trim()) {
    return payload.message
  }

  if (typeof payload?.error === 'string' && payload.error.trim()) {
    return payload.error
  }

  if (typeof payload?.error?.message === 'string' && payload.error.message.trim()) {
    return payload.error.message
  }

  return fallback
}

function buildCustomImageApiHeaders(provider: Provider, includeContentType: boolean): HeadersInit {
  const extraHeaders = { ...provider.extra_headers }
  if (!includeContentType) {
    Object.keys(extraHeaders).forEach((key) => {
      if (key.toLowerCase() === 'content-type') {
        delete extraHeaders[key]
      }
    })
  }

  return {
    Accept: 'application/json',
    Authorization: `Bearer ${String(provider.apiKey || '').trim()}`,
    ...(includeContentType ? { 'Content-Type': 'application/json' } : {}),
    ...extraHeaders
  }
}

function appendStringFormValue(formData: FormData, name: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  formData.append(name, String(value))
}

async function callCustomImageApi(
  operation: EasyIdeaImageOperation,
  model: Model,
  body: Record<string, unknown>
): Promise<Record<string, any>> {
  const provider = getImageModelProvider(model)
  const apiKey = String(provider?.apiKey || '').trim()
  if (!apiKey) {
    throw new Error(`生图模型 ${getImageModelDisplayName(model)} 所属服务未配置 API Key。`)
  }

  const requestBody =
    operation === 'edits'
      ? (() => {
          const formData = new FormData()
          const image = String(body.image || '').trim()
          if (!image) {
            throw new Error('改图请求缺少来源图片。')
          }

          appendStringFormValue(formData, 'model', model.id)
          appendStringFormValue(formData, 'prompt', body.prompt)
          appendStringFormValue(formData, 'n', 1)
          appendStringFormValue(formData, 'size', body.size)
          appendStringFormValue(formData, 'quality', body.quality)
          appendStringFormValue(formData, 'output_format', body.output_format)
          formData.append('image', dataUrlToBlob(image), 'source.png')

          const mask = String(body.mask || '').trim()
          if (mask) {
            formData.append('mask', dataUrlToBlob(mask), 'mask.png')
          }

          return formData
        })()
      : JSON.stringify({
          ...body,
          model: model.id,
          n: 1
        })

  const response = await fetch(getOpenAIImageEndpoint(model, provider, operation), {
    method: 'POST',
    headers: buildCustomImageApiHeaders(provider, operation !== 'edits'),
    body: requestBody
  })
  const payload = (await response.json().catch(() => null)) as Record<string, any> | null
  if (!response.ok) {
    throw new Error(getImageApiErrorMessage(payload, `自定义生图模型请求失败: ${response.status}`))
  }

  return payload || {}
}

async function callConfiguredImageApi(
  operation: EasyIdeaImageOperation,
  runtime: DatahubImageModelRuntime,
  body: Record<string, unknown>
): Promise<Record<string, any>> {
  if (runtime.managed) {
    return EasyIdeaAiService.callManagedImageApi(
      operation,
      {
        ...body,
        model: runtime.model.id
      },
      runtime.model
    )
  }

  return callCustomImageApi(operation, runtime.model, body)
}

async function ensureDatahubImageTargetItem(params: {
  projectId: string
  projectDataPath: string
  targetItemId?: string
  name?: string
  description?: string
  saveMode: 'draft' | 'replace_item' | 'create_item'
}) {
  const targetItemId = String(params.targetItemId || '').trim()
  if (targetItemId && params.saveMode !== 'create_item') {
    const item = await db.datahub_items.get(targetItemId)
    if (!item) {
      throw new Error(`图表条目不存在: ${targetItemId}`)
    }
    return { item, itemId: targetItemId, created: false }
  }

  const now = new Date().toISOString()
  const itemId = uuidv4()
  const item = {
    id: itemId,
    projectId: params.projectId,
    type: 'figure' as const,
    name: String(params.name || 'AI 生图').trim() || 'AI 生图',
    description: String(params.description || '').trim(),
    editorType: 'legacy_html' as const,
    dataFilePathsJson: '[]',
    citationsJson: '[]',
    createdAt: now,
    updatedAt: now
  }

  await db.datahub_items.add(item)
  await window.api.file.mkdir(`${params.projectDataPath}/datahub/${itemId}`).catch(() => {})
  return { item, itemId, created: true }
}

async function persistEasyIdeaGeneratedImage(params: {
  projectId: string
  projectDataPath: string
  targetItemId?: string
  name?: string
  description?: string
  saveMode?: 'draft' | 'replace_item' | 'create_item'
  outputFormat?: 'png' | 'webp'
  payload: Record<string, any>
  prompt: string
  promptPlan?: unknown
  operation: 'generate' | 'edit'
  model?: Model
  managedModel?: boolean
}) {
  const saveMode = normalizeImageSaveMode(params.saveMode, params.targetItemId ? 'replace_item' : 'create_item')
  const { item, itemId } = await ensureDatahubImageTargetItem({
    projectId: params.projectId,
    projectDataPath: params.projectDataPath,
    targetItemId: params.targetItemId,
    name: params.name,
    description: params.description,
    saveMode
  })
  const versionId = `img_${Date.now().toString(36)}_${uuidv4().slice(0, 8)}`
  const outputFormat = normalizeImageOutputFormat(params.outputFormat)
  const versionDir = getDatahubImageGenerationDir(params.projectDataPath, itemId, versionId)
  await window.api.file.mkdir(versionDir).catch(() => {})

  const imagePath = `${versionDir}/final.${outputFormat}`
  const promptPath = `${versionDir}/prompt.json`
  const metadataPath = `${versionDir}/metadata.json`
  const image = await extractImageBytesFromEasyIdeaPayload(params.payload)

  await window.api.file.write(imagePath, image.bytes)
  await window.api.file.write(
    promptPath,
    JSON.stringify(
      {
        prompt: params.prompt,
        promptPlan: params.promptPlan ?? null
      },
      null,
      2
    )
  )
  await window.api.file.write(
    metadataPath,
    JSON.stringify(
      {
        versionId,
        operation: params.operation,
        mimeType: image.mimeType,
        model: params.model
          ? {
              id: params.model.id,
              provider: params.model.provider,
              name: params.model.name,
              managed: params.managedModel === true
            }
          : null,
        easyidea: params.payload.easyidea ?? null,
        createdAt: new Date().toISOString()
      },
      null,
      2
    )
  )

  const shouldCommit = saveMode === 'replace_item' || saveMode === 'create_item'
  if (shouldCommit) {
    await CrossModuleService.datahubUpdateItem(
      itemId,
      {
        name: params.name || item.name,
        description: params.description || item.description,
        editorType: 'legacy_html',
        renderedImagePath: imagePath
      },
      {
        versionSource: params.operation === 'edit' ? 'ai_edit' : 'ai_generate',
        versionNote: params.prompt.slice(0, 200)
      }
    )
  }

  const renderedAsset = createDatahubAssetReference(
    { id: itemId, name: params.name || item.name },
    'rendered',
    imagePath
  )
  const displayImageUrl = renderedAsset?.renderUri || toFileRenderUri(imagePath)

  return {
    success: true,
    status: 'completed',
    completed: true,
    final: shouldCommit,
    committedToItem: shouldCommit,
    saveMode,
    itemId,
    versionId,
    imagePath,
    renderedImagePath: shouldCommit ? imagePath : undefined,
    displayImageUrl,
    displayImages: displayImageUrl ? [displayImageUrl] : [],
    displayImagePaths: imagePath ? [imagePath] : [],
    renderedAsset,
    preferredReportAsset: renderedAsset,
    promptPath,
    metadataPath,
    quotaRemaining:
      typeof params.payload.easyidea?.quotaRemaining === 'number' ? params.payload.easyidea.quotaRemaining : undefined
  }
}

function resolveSourceImagePathFromItem(item: any): string {
  return String(
    item?.userReplacedImagePath || item?.renderedImagePath || item?.previewSvgPath || item?.sourceHtmlPath || ''
  ).trim()
}

/** 渲染输出目标：禁止写进不可变版本目录（会覆写历史版本文件并让版本捕获误判为回滚）。 */
function resolveSafeRenderTargetPath(requested: unknown, itemDir: string): string {
  const value = String(requested || '').trim()
  if (!value || isDatahubImmutableVersionPath(value)) {
    return `${itemDir}/final.png`
  }
  return value
}

const CANVAS_DRAW_DEFAULT_STEP_DELAY_MS = 350
const CANVAS_DRAW_MAX_OPERATIONS = 100

/** 同一 DataHub 条目画布上的 datahub_canvas_* 调用共用一把锁（并发绘制会互相覆盖图元）。 */
function datahubCanvasLockKey(itemId: string): string {
  return `datahub-canvas:${itemId}`
}

function canvasSleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(10000, ms))))
}

function clamp01(value: number): number {
  return Math.min(Math.max(Number(value) || 0, 0), 1)
}

/** 从参考图按归一化区域裁剪出 PNG（用于混合重绘中无法矢量化的插画/照片）。 */
async function cropDatahubImageRegion(
  sourceImagePath: string,
  crop: { x: number; y: number; width: number; height: number }
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const base64 = await window.api.fs.read(sourceImagePath, 'base64')
  const lowerPath = sourceImagePath.toLowerCase()
  const mime =
    lowerPath.endsWith('.jpg') || lowerPath.endsWith('.jpeg')
      ? 'image/jpeg'
      : lowerPath.endsWith('.webp')
        ? 'image/webp'
        : 'image/png'

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image()
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error(`Failed to load source image for crop: ${sourceImagePath}`))
    element.src = `data:${mime};base64,${base64}`
  })

  const sx = Math.round(clamp01(crop.x) * image.naturalWidth)
  const sy = Math.round(clamp01(crop.y) * image.naturalHeight)
  const sw = Math.max(1, Math.round(clamp01(crop.width) * image.naturalWidth))
  const sh = Math.max(1, Math.round(clamp01(crop.height) * image.naturalHeight))
  const boundedW = Math.min(sw, image.naturalWidth - sx)
  const boundedH = Math.min(sh, image.naturalHeight - sy)
  if (boundedW <= 0 || boundedH <= 0) {
    throw new Error('裁剪区域超出参考图范围，请检查 crop 归一化坐标')
  }

  const canvas = document.createElement('canvas')
  canvas.width = boundedW
  canvas.height = boundedH
  const contextRef = canvas.getContext('2d')
  if (!contextRef) throw new Error('Canvas 2d context unavailable')
  contextRef.drawImage(image, sx, sy, boundedW, boundedH, 0, 0, boundedW, boundedH)

  let trimmed: ReturnType<typeof trimUniformCropBorders> = null
  try {
    trimmed = trimUniformCropBorders(contextRef.getImageData(0, 0, boundedW, boundedH).data, boundedW, boundedH)
  } catch {
    trimmed = null
  }
  if (trimmed) {
    const trimmedCanvas = document.createElement('canvas')
    trimmedCanvas.width = trimmed.width
    trimmedCanvas.height = trimmed.height
    const trimmedContext = trimmedCanvas.getContext('2d')
    if (trimmedContext) {
      trimmedContext.drawImage(
        canvas,
        trimmed.left,
        trimmed.top,
        trimmed.width,
        trimmed.height,
        0,
        0,
        trimmed.width,
        trimmed.height
      )
      return {
        bytes: decodeDataUrlToBytes(trimmedCanvas.toDataURL('image/png')),
        width: trimmed.width,
        height: trimmed.height
      }
    }
  }
  return { bytes: decodeDataUrlToBytes(canvas.toDataURL('image/png')), width: boundedW, height: boundedH }
}

async function readDatahubCanvasContext(itemId: string, projectDataPath: string) {
  const item = await db.datahub_items.get(itemId)
  if (!item) {
    throw new Error(`图表条目不存在: ${itemId}`)
  }
  const itemDir = `${projectDataPath}/datahub/${itemId}`
  const diagramXmlPath = item.diagramXmlPath || `${itemDir}/diagram.drawio`
  let xml = ''
  try {
    xml = (await window.api.fs.readText(diagramXmlPath)) || ''
  } catch {
    xml = ''
  }
  return { item, itemDir, diagramXmlPath, xml }
}

/** 写回画布 XML：落盘 + 推送给打开的编辑器实时刷新；必要时补齐 DB 的 diagramXmlPath。 */
async function writeDatahubCanvasXml(params: {
  itemId: string
  itemDir: string
  diagramXmlPath: string
  xml: string
  item: { diagramXmlPath?: string }
  mode?: 'merge' | 'replace'
}) {
  await window.api.file.mkdir(params.itemDir).catch(() => {})
  await window.api.file.write(params.diagramXmlPath, params.xml)
  if (!params.item.diagramXmlPath) {
    await db.datahub_items.update(params.itemId, {
      diagramXmlPath: params.diagramXmlPath,
      editorType: 'drawio' as const,
      updatedAt: new Date().toISOString()
    })
    params.item.diagramXmlPath = params.diagramXmlPath
  }
  await EventEmitter.emit(EVENT_NAMES.DATAHUB_CANVAS_XML_CHANGED, {
    itemId: params.itemId,
    xml: params.xml,
    mode: params.mode || 'merge'
  })
}

function hasNonEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string' && value.trim() === '') return false
  return true
}

function toPositiveNumber(value: unknown, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value || ''))
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback
}

function parseBooleanArg(value: unknown, fallback = true): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'boolean') return value
  const normalized = String(value).trim().toLowerCase()
  if (!normalized) return fallback
  if (['false', '0', 'no', 'off'].includes(normalized)) return false
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true
  return fallback
}

function resolveReportInsertIndex(
  slides: any[],
  slideType: string,
  insertIndexArg: unknown
): { ok: true; insertIndex: number } | { ok: false; error: string } {
  const requestedIndex =
    insertIndexArg === undefined || insertIndexArg === null || String(insertIndexArg).trim() === ''
      ? null
      : Number(insertIndexArg)

  if (requestedIndex !== null) {
    if (!Number.isInteger(requestedIndex) || requestedIndex < 0 || requestedIndex > slides.length) {
      return {
        ok: false,
        error: 'insertIndex ' + String(insertIndexArg) + ' is out of range (allowed: 0 ~ ' + String(slides.length) + ')'
      }
    }
    return { ok: true, insertIndex: requestedIndex }
  }

  const endIndex = slides.findIndex((slide) => String(slide?.type || '').trim() === 'end')
  const coverIndex = slides.findIndex((slide) => String(slide?.type || '').trim() === 'cover')

  if (slideType === 'cover') {
    return { ok: true, insertIndex: 0 }
  }
  if (slideType === 'contents') {
    return { ok: true, insertIndex: coverIndex >= 0 ? coverIndex + 1 : 0 }
  }
  if (slideType === 'end') {
    return { ok: true, insertIndex: slides.length }
  }

  return { ok: true, insertIndex: endIndex >= 0 ? endIndex : slides.length }
}

function isSlideAssetBindingChange(changes: unknown): boolean {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return false
  const record = changes as Record<string, unknown>
  return [record.asset, record.imagePath, record.renderedImagePath, record.pngPath, record.src].some(hasNonEmptyValue)
}

function getReportSlideHeadline(slide: any): string {
  const titleElement = Array.isArray(slide?.elements)
    ? slide.elements.find((el: any) => {
        const textType = String(el?.textType || el?.text?.type || '').trim()
        return el?.type === 'text' && ['title', 'subtitle'].includes(textType)
      })
    : null

  const titleContent = String(titleElement?.content || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return titleContent.slice(0, 120)
}

async function upsertReportCitation(itemId: string, slideIndex: number, datahubId: string, firstLineContent?: string) {
  const datahubItem = await db.datahub_items.get(datahubId)
  if (!datahubItem) return null

  let citations: DatahubCitation[] = []
  try {
    citations = JSON.parse(datahubItem.citationsJson || '[]')
  } catch {
    citations = []
  }

  const nextCitation: DatahubCitation = {
    module: 'report',
    filePath: `report:${itemId}:slide-${slideIndex + 1}`,
    lineNumber: slideIndex + 1,
    firstLineContent: firstLineContent || undefined,
    description: 'report_bind_slide_asset'
  }

  const index = citations.findIndex(
    (citation) =>
      citation.module === nextCitation.module &&
      citation.filePath === nextCitation.filePath &&
      Number(citation.lineNumber || 0) === Number(nextCitation.lineNumber || 0)
  )

  if (index >= 0) {
    citations[index] = { ...citations[index], ...nextCitation }
  } else {
    citations.push(nextCitation)
  }

  await CrossModuleService.datahubUpdateItem(datahubId, {
    citationsJson: JSON.stringify(citations)
  })

  return nextCitation
}

async function hydrateReportSlidesFromItem(
  reportItemId: string,
  store: { slides: any[]; theme: any; setSlides: (slides: any[], theme?: any) => void }
) {
  if (store.slides.length > 0) {
    return {
      reportItem: await db.report_items.get(reportItemId),
      slides: store.slides,
      theme: store.theme,
      hydrated: false
    }
  }

  const reportItem = await db.report_items.get(reportItemId)
  if (!reportItem) {
    return {
      reportItem,
      slides: store.slides,
      theme: store.theme,
      hydrated: false
    }
  }

  if (reportItem.slidesJson) {
    try {
      const parsed = JSON.parse(reportItem.slidesJson)
      const slides = Array.isArray(parsed?.slides) ? parsed.slides : []
      const theme = parsed?.theme
      if (slides.length > 0) {
        store.setSlides(slides, theme)
        return {
          reportItem,
          slides,
          theme: theme || store.theme,
          hydrated: true
        }
      }
    } catch {
      // ignore invalid persisted slide json and continue to HTML fallback
    }
  }

  if (reportItem.slidesHtml) {
    try {
      const { slides: parsedHtmlSlides } = parseGeneratedHtml(reportItem.slidesHtml)
      const { slides, theme } = htmlSlidesToSlides(parsedHtmlSlides)
      if (slides.length > 0) {
        store.setSlides(slides, theme)
        const serialized = JSON.stringify({ slides, theme })
        if (serialized !== reportItem.slidesJson) {
          await db.report_items.update(reportItemId, { slidesJson: serialized })
          reportItem.slidesJson = serialized
        }
        return {
          reportItem,
          slides,
          theme,
          hydrated: true
        }
      }
    } catch {
      // ignore invalid legacy html content
    }
  }

  return {
    reportItem,
    slides: store.slides,
    theme: store.theme,
    hydrated: false
  }
}

async function autoRenderPlotlyAssets(params: {
  itemId: string
  projectDataPath: string
  name?: string
  description?: string
  diagramXmlPath?: string
  previewSvgPath?: string
  renderedImagePath?: string
  plotlySpecJson?: unknown
  plotlySpec?: unknown
  plotlyChartId?: string
  plotlyTitle?: string
  plotlySummary?: string
}): Promise<{
  chartId: string
  chartType: string
  diagramXmlPath: string
  previewSvgPath: string
  renderedImagePath: string
  plotlyManifestPath: string
  specPath: string
  svgPath: string
  pngPath: string
}> {
  const rawSpec = hasNonEmptyValue(params.plotlySpecJson) ? params.plotlySpecJson : params.plotlySpec
  if (!hasNonEmptyValue(rawSpec)) {
    throw new Error('plotlySpecJson is required for Plotly-backed chart generation')
  }

  let spec: PlotlyChartSpec
  try {
    spec = applyAcademicPlotlySpecDefaults(normalizePlotlySpecInput(rawSpec))
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Invalid Plotly spec')
  }

  const itemDir = `${params.projectDataPath}/datahub/${params.itemId}`
  const plotlyDir = `${itemDir}/plotly`
  const manifestPath = `${plotlyDir}/manifest.json`
  const diagramXmlPath = String(params.diagramXmlPath || `${itemDir}/diagram.drawio`)
  const previewSvgPath = String(params.previewSvgPath || `${itemDir}/preview.svg`)
  const renderedImagePath = resolveSafeRenderTargetPath(params.renderedImagePath, itemDir)

  let manifest = defaultPlotlyManifest()
  try {
    const manifestText = (await window.api.fs.readText(manifestPath)) || ''
    if (manifestText.trim()) manifest = normalizePlotlyManifest(JSON.parse(manifestText))
  } catch {
    manifest = defaultPlotlyManifest()
  }

  const requestedChartId = String(params.plotlyChartId || '').trim()
  const existing =
    findPlotlyChartEntry(manifest.charts, { chartId: requestedChartId }) ||
    (!requestedChartId && manifest.charts.length === 1 ? manifest.charts[0] : null)

  const layoutTitle =
    typeof spec.layout?.title === 'string'
      ? spec.layout.title
      : spec.layout?.title && typeof spec.layout.title === 'object' && 'text' in spec.layout.title
        ? String((spec.layout.title as { text?: string }).text || '')
        : ''
  const title =
    String(params.plotlyTitle || '').trim() ||
    String(params.name || '').trim() ||
    existing?.title ||
    layoutTitle ||
    'Plotly Chart'
  const summary = String(params.plotlySummary || params.description || '').trim() || existing?.summary || ''
  const chartId = existing?.chartId || sanitizeChartId(requestedChartId || params.itemId || title)
  const cellId = existing?.cellId || `plotly-${chartId}`
  const chartType = inferPlotlyChartType(spec)

  let currentXml = EMPTY_DRAWIO_XML
  try {
    const content = (await window.api.fs.readText(diagramXmlPath)) || ''
    currentXml = content.trim() ? ensureMxFile(content) : EMPTY_DRAWIO_XML
  } catch {
    currentXml = EMPTY_DRAWIO_XML
  }

  const currentGeometry = getCellGeometry(currentXml, cellId)
  const geometry = {
    x: currentGeometry?.x ?? 80,
    y: currentGeometry?.y ?? 80,
    width: toPositiveNumber(currentGeometry?.width ?? spec.layout?.width, DEFAULT_PLOTLY_WIDTH),
    height: toPositiveNumber(currentGeometry?.height ?? spec.layout?.height, DEFAULT_PLOTLY_HEIGHT)
  }

  const renderResult = await renderPlotlySpecAssets(spec, { width: geometry.width, height: geometry.height })
  const cellXml = buildPlotlyImageCellXml({
    cellId,
    chartId,
    title,
    dataUri: pngBytesToDataUri(renderResult.pngBytes),
    geometry
  })

  const operation = currentXml.includes(`id="${cellId}"`) ? 'update' : 'add'
  const nextDiagram = applyDiagramOperations(currentXml, [
    {
      operation,
      cell_id: cellId,
      new_xml: cellXml
    }
  ])
  if (nextDiagram.errors.length > 0) {
    throw new Error(`Failed to write Plotly chart into draw.io canvas: ${nextDiagram.errors.join('; ')}`)
  }

  const specPath = `${plotlyDir}/${chartId}.spec.json`
  const svgPath = `${plotlyDir}/${chartId}.svg`
  const pngPath = `${plotlyDir}/${chartId}.png`
  const normalizedDiagramXml = ensureMxFile(nextDiagram.result)

  let previewSvgContent = renderResult.svgContent
  let finalPngBytes = renderResult.pngBytes
  try {
    const exportedDiagramAssets = await exportDrawioXmlAssets(normalizedDiagramXml)
    previewSvgContent = exportedDiagramAssets.svgContent
    finalPngBytes = exportedDiagramAssets.pngBytes
  } catch (error) {
    logger.warn('Export combined Plotly/draw.io assets failed, fallback to raw Plotly render', error as Error)
  }

  await window.api.file.mkdir(itemDir).catch(() => {})
  await window.api.file.mkdir(plotlyDir).catch(() => {})
  await window.api.file.write(diagramXmlPath, normalizedDiagramXml)
  await window.api.file.write(previewSvgPath, previewSvgContent)
  await window.api.file.write(renderedImagePath, finalPngBytes)
  await window.api.file.write(specPath, JSON.stringify(spec, null, 2))
  await window.api.file.write(svgPath, renderResult.svgContent)
  await window.api.file.write(pngPath, renderResult.pngBytes)

  const timestamp = new Date().toISOString()
  const nextEntry: PlotlyChartManifestEntry = {
    chartId,
    cellId,
    title,
    chartType,
    summary: summary || undefined,
    specPath,
    svgPath,
    pngPath,
    createdAt: existing?.createdAt || timestamp,
    updatedAt: timestamp
  }
  const nextCharts = existing
    ? manifest.charts.map((chart) => (chart.chartId === existing.chartId ? nextEntry : chart))
    : [...manifest.charts, nextEntry]
  await window.api.file.write(manifestPath, JSON.stringify({ version: 1, charts: nextCharts }, null, 2))

  await CrossModuleService.datahubUpdateItem(
    params.itemId,
    {
      editorType: 'drawio',
      diagramXmlPath,
      previewSvgPath,
      renderedImagePath
    },
    { versionSource: 'canvas_render' }
  )

  return {
    chartId,
    chartType,
    diagramXmlPath,
    previewSvgPath,
    renderedImagePath,
    plotlyManifestPath: manifestPath,
    specPath,
    svgPath,
    pngPath
  }
}

// ============ Types ============

export interface CrossToolCall {
  tool: string
  args: Record<string, any>
}

export interface CrossToolDef {
  name: string
  description: string
  parameters: Record<string, any>
}

type DocxAiRateSensitivity = 'high' | 'low' | 'medium'
type DocxAiRateVerdict = 'ai' | 'human' | 'suspicious'
type DocxAiRateSectionType = 'abstract' | 'body' | 'chapter_title' | 'conclusion' | 'keywords' | 'other' | 'references'

type DocxAiRateTraceFeatures = {
  connectorCount: number
  connectorDensity: number
  evidenceMarkers: string[]
  genericClaimCount: number
  mitigatingSignals: string[]
  riskSignals: string[]
  sentenceCount: number
  sentenceLengthVariance?: number
  templatePhrases: string[]
  uniformSentenceRhythm: boolean
}

type DocxAiRateChunk = {
  charCount: number
  chunkId: string
  importance: 'high' | 'low' | 'medium'
  sectionTitle?: string
  sectionType: DocxAiRateSectionType
  text: string
  traceFeatures?: DocxAiRateTraceFeatures
}

type DocxAiRateResult = {
  aigcValue: number
  chunkId: string
  recordedAt: string
  reason: string
  sensitivity: DocxAiRateSensitivity
  signals: string[]
  verdict: DocxAiRateVerdict
}

type DocxAiRateJob = {
  author?: string
  chunks: DocxAiRateChunk[]
  chunkingVersion: number
  createdAt: string
  documentTitle: string
  filePath: string
  jobId: string
  results: DocxAiRateResult[]
  totalChars: number
  updatedAt: string
}

function formatDocxAiRateReportReason(result: DocxAiRateResult): string {
  const reason = result.reason.trim()
  const signals = result.signals.map((signal) => signal.trim()).filter(Boolean)
  if (!signals.length) return reason
  return `${reason} 信号：${signals.join('、')}`
}

type DocxAiRateRecordInput = {
  aigcValue?: unknown
  chunkId?: unknown
  jobId?: unknown
  reason?: unknown
  sensitivity?: unknown
  signals?: unknown
  verdict?: unknown
}

const DOCX_AI_RATE_MAX_CHARS_PER_CHUNK = 900
const DOCX_AI_RATE_BEGIN_RETURN_LIMIT = 24
const DOCX_AI_RATE_BATCH_RETURN_LIMIT = 24
const DOCX_AI_RATE_CHUNKING_VERSION = 5
const DOCX_AI_RATE_REPORT_MIN_VALUE = 0.3
const DOCX_AI_RATE_REPORT_FRAGMENT_MAX_CHARS = 360
const DOCX_AI_RATE_REPORT_FRAGMENT_MIN_CHARS = 24
const DOCX_AI_RATE_REPORT_OFFICIAL_SITE = 'https://honeymeta.com/easyidea/'
const DOCX_OFFLINE_TEXT_BATCH_MAX_REPLACEMENTS = 20
const DOCX_COMMENT_PREVIEW_INTENT_ARG = '__easyideaDocxCommentPreviewIntent'
const DOCX_FIXED_REVIEW_LOCATOR_READ_REASON = 'fixed-review-locator-read'
const DOCX_OFFLINE_TEXT_FORMAT_KEYS = [
  'bold',
  'italic',
  'underline',
  'color',
  'fontFamily',
  'font',
  'fontSize',
  'fontSizeHalfPoints',
  'size'
]

function normalizePath(path: string): string {
  return String(path || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
}

function joinPath(...parts: string[]): string {
  const [first, ...rest] = parts.map((part) => String(part || '').trim()).filter(Boolean)
  if (!first) return ''
  return normalizePath(
    [first.replace(/[\\/]+$/g, ''), ...rest.map((part) => part.replace(/^[\\/]+|[\\/]+$/g, ''))].join('/')
  )
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function parseNumberListArg(value: unknown): number[] {
  const toNumberList = (arr: unknown[]) => arr.map((v) => Math.trunc(Number(v))).filter((n) => Number.isFinite(n))
  if (Array.isArray(value)) {
    return Array.from(new Set(toNumberList(value)))
  }
  if (typeof value === 'string') {
    const raw = value.trim()
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return Array.from(new Set(toNumberList(parsed)))
    } catch {
      // fallthrough to split parser
    }
    const pieces = raw.split(/[,\s，、]+/).filter(Boolean)
    return Array.from(new Set(toNumberList(pieces)))
  }
  return []
}

function parseStringListArg(value: unknown): string[] {
  const normalize = (arr: unknown[]) => arr.map((v) => String(v || '').trim()).filter((v) => !!v)
  if (Array.isArray(value)) {
    return Array.from(new Set(normalize(value)))
  }
  if (typeof value === 'string') {
    const raw = value.trim()
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return Array.from(new Set(normalize(parsed)))
    } catch {
      // fallthrough to split parser
    }
    return Array.from(new Set(normalize(raw.split(/[,\n，、]+/))))
  }
  return []
}

function extractJsonPayload(value: string): string {
  const trimmed = String(value || '').trim()
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const normalized = (fencedMatch?.[1] || trimmed).trim()
  if (!normalized) return ''
  if (
    (normalized.startsWith('{') && normalized.endsWith('}')) ||
    (normalized.startsWith('[') && normalized.endsWith(']'))
  ) {
    return normalized
  }
  const firstBracketIndex = normalized.indexOf('[')
  const lastBracketIndex = normalized.lastIndexOf(']')
  if (firstBracketIndex >= 0 && lastBracketIndex > firstBracketIndex && firstBracketIndex < normalized.indexOf('{')) {
    return normalized.slice(firstBracketIndex, lastBracketIndex + 1)
  }
  const firstBraceIndex = normalized.indexOf('{')
  const lastBraceIndex = normalized.lastIndexOf('}')
  if (firstBraceIndex >= 0 && lastBraceIndex > firstBraceIndex) {
    return normalized.slice(firstBraceIndex, lastBraceIndex + 1)
  }
  return normalized
}

function parseJsonPayload<T>(value: string): T | null {
  const payload = extractJsonPayload(value)
  if (!payload) return null

  const parseAttempts: string[] = [payload]
  parseAttempts.push(payload.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"))
  parseAttempts.push(payload.replace(/,\s*([}\]])/g, '$1'))

  if (payload.includes("'") && !payload.includes('"')) {
    parseAttempts.push(payload.replace(/'/g, '"'))
  }

  const visited = new Set<string>()
  for (const attempt of parseAttempts) {
    const normalizedAttempt = attempt.trim()
    if (!normalizedAttempt || visited.has(normalizedAttempt)) continue
    visited.add(normalizedAttempt)
    try {
      return JSON.parse(normalizedAttempt) as T
    } catch {
      // continue
    }
  }

  return null
}

function normalizeStringListArg(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean)
  }
  if (typeof value !== 'string') {
    return []
  }
  const parsed = parseJsonPayload<unknown[]>(value)
  if (Array.isArray(parsed)) {
    return parsed.map((item) => String(item || '').trim()).filter(Boolean)
  }
  return value
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function normalizeStructuredArrayArg<T>(value: unknown, fallbackJson?: unknown): T[] {
  if (Array.isArray(value)) {
    return value as T[]
  }
  if (typeof value === 'string') {
    return parseJsonPayload<T[]>(value) || []
  }
  if (typeof fallbackJson === 'string') {
    return parseJsonPayload<T[]>(fallbackJson) || []
  }
  return []
}

function normalizeEIPaperKind(value: unknown): EIPaperAnnotationKind | undefined {
  const normalized = String(value || '').trim()
  if (normalized === 'ai_rate' || normalized === 'plagiarism' || normalized === 'polish') {
    return normalized
  }
  return undefined
}

function normalizeEIPaperStatus(value: unknown): EIPaperAnnotationStatus | undefined {
  const normalized = String(value || '').trim()
  if (
    normalized === 'pending' ||
    normalized === 'rewriting' ||
    normalized === 'proposal' ||
    normalized === 'accepted' ||
    normalized === 'reverted' ||
    normalized === 'stale'
  ) {
    return normalized
  }
  return undefined
}

function normalizeDocxReviewKind(value: unknown): WritingDocxReviewKind | undefined {
  const normalized = String(value || '').trim()
  if (normalized === 'ai_rate' || normalized === 'plagiarism' || normalized === 'polish') {
    return normalized
  }
  return undefined
}

function normalizeDocxAiRateSensitivity(value: unknown): DocxAiRateSensitivity | undefined {
  const normalized = String(value || '').trim()
  if (normalized === 'high' || normalized === 'low' || normalized === 'medium') {
    return normalized
  }
  return undefined
}

function normalizeDocxAiRateVerdict(value: unknown): DocxAiRateVerdict | undefined {
  const normalized = String(value || '').trim()
  if (normalized === 'ai' || normalized === 'human' || normalized === 'suspicious') {
    return normalized
  }
  return undefined
}

function normalizeDocxWorkflowKind(value: unknown): 'direct_edit' | 'review_candidate' | undefined {
  const normalized = String(value || '').trim()
  if (normalized === 'direct_edit' || normalized === 'direct') return 'direct_edit'
  if (normalized === 'review_candidate' || normalized === 'candidate' || normalized === 'review') {
    return 'review_candidate'
  }
  return undefined
}

function getDocxOfflineTextBatchItems(args: Record<string, unknown>): Record<string, unknown>[] {
  const raw = args.replacements ?? args.items ?? args.changes
  return Array.isArray(raw)
    ? raw.filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)
      )
    : []
}

function hasDocxOfflineTextFormatArgs(args: Record<string, unknown>): boolean {
  const nestedFormat =
    args.format && typeof args.format === 'object' && !Array.isArray(args.format)
      ? (args.format as Record<string, unknown>)
      : {}
  return DOCX_OFFLINE_TEXT_FORMAT_KEYS.some((key) => args[key] !== undefined || nestedFormat[key] !== undefined)
}

function hasDocxOfflineTextBatchFormatArgs(args: Record<string, unknown>): boolean {
  const batchArgs = { ...args }
  delete batchArgs.replacements
  delete batchArgs.items
  delete batchArgs.changes
  return (
    hasDocxOfflineTextFormatArgs(batchArgs) || getDocxOfflineTextBatchItems(args).some(hasDocxOfflineTextFormatArgs)
  )
}

function normalizeDocxReviewStatus(value: unknown): WritingDocxReviewStatus | undefined {
  const normalized = String(value || '').trim()
  if (normalized === 'rejected') {
    return 'reverted'
  }
  if (
    normalized === 'pending' ||
    normalized === 'rewriting' ||
    normalized === 'proposal' ||
    normalized === 'accepted' ||
    normalized === 'reverted' ||
    normalized === 'stale' ||
    normalized === 'active' ||
    normalized === 'resolved'
  ) {
    return normalized
  }
  return undefined
}

function normalizeDocxBatchId(value: unknown): string | undefined {
  const normalized = String(value || '').trim()
  return normalized || undefined
}

function normalizeDocxComparableText(value: unknown): string {
  return String(value || '')
    .replace(/(?:\s|\u00a0|\u200b|\u200c|\u200d|\u2060|\u2063)+/g, '')
    .trim()
}

function areDocxComparableTextsCompatible(primary: unknown, secondary: unknown): boolean {
  const first = normalizeDocxComparableText(primary)
  const second = normalizeDocxComparableText(secondary)
  if (!first || !second) return false
  if (first === second) return true
  const shorter = first.length <= second.length ? first : second
  const longer = first.length > second.length ? first : second
  if (shorter.length < 12) return false
  return longer.includes(shorter)
}

function buildDeprecatedEIPaperToolResult(): string {
  return JSON.stringify({
    success: false,
    deprecated: true,
    error: 'EIPaper 已迁移为 DOCX，请先转换文件并使用 writing_docx_* 工具。'
  })
}

function requireDocxSession(
  filePathArg: unknown
): { filePath: string; match: string; session: WordDocxEditorSessionApi } | string {
  const filePath = String(filePathArg || '').trim()
  if (!filePath) {
    return JSON.stringify({ success: false, error: 'filePath 不能为空' })
  }

  const resolved = resolveDocxEditorSession(filePath)
  if (!resolved) {
    const openSessions = listDocxEditorSessions().map((session) => session.filePath)
    return JSON.stringify({
      success: false,
      code: 'live_docx_session_not_found',
      requestedFilePath: filePath,
      openSessions,
      error: openSessions.length
        ? '当前 DOCX live session 路径未匹配。请确认要修改的是当前打开的 .docx，或使用 openSessions 中的完整路径重试。'
        : '当前 DOCX 未在编辑器中打开，请先打开该 .docx 文件后再使用 writing_docx_* 工具。'
    })
  }

  return { filePath: resolved.filePath, match: resolved.match, session: resolved.session }
}

async function resolveDocxWorkbenchActionSession(filePathArg: unknown): Promise<{
  filePath: string
  session: WordDocxEditorSessionApi | null
}> {
  const filePath = String(filePathArg || '').trim()
  if (!filePath) return { filePath: '', session: null }
  const resolved = resolveDocxEditorSession(filePath)
  return {
    filePath: resolved?.filePath || filePath,
    session: resolved?.session || null
  }
}

function getDocxPathArg(args: Record<string, any>, keys: string[]): string {
  for (const key of keys) {
    const value = String(args[key] || '').trim()
    if (value) return value
  }
  return ''
}

function rejectLiveDocxSourceMutation(filePath: string, toolName: string): string | null {
  const normalizedPath = String(filePath || '').trim()
  if (!normalizedPath || !/\.docx$/i.test(normalizedPath)) return null
  const resolved = resolveDocxEditorSession(normalizedPath)
  if (!resolved) return null
  return JSON.stringify({
    success: false,
    blocked: true,
    code: 'live_docx_source_mutation_blocked',
    toolName,
    filePath: resolved.filePath,
    requestedFilePath: normalizedPath,
    error:
      '当前 DOCX 正在 EasyIdea DOCX Workbench 中打开，禁止使用通用文件/Office 工具直接修改源文件。请改用 writing_docx_get_context、writing_docx_save_revision、writing_docx_import_report、writing_docx_accept_target 或 writing_docx_reject_target。'
  })
}

function rejectLiveDocxSourceMutationForArgs(
  args: Record<string, any>,
  keys: string[],
  toolName: string
): string | null {
  for (const key of keys) {
    const liveBlock = rejectLiveDocxSourceMutation(String(args[key] || '').trim(), toolName)
    if (liveBlock) return liveBlock
  }
  return null
}

async function listAllDocxTargets(session: WordDocxEditorSessionApi): Promise<WritingDocxReviewTarget[]> {
  return session.listAllReviewTargets()
}

/**
 * 内容匹配（resolveDocxSaveRevisionLocator）按 sourceText 在 live plainText 里定位失败时的兜底：
 * 在现有审阅目标里找一个「文本可比兼容 + 带 live 锚点(runtimeSelectionId)」的目标。目标锚点跟随编辑、
 * 不漂移、也不依赖逐字文本匹配，能绕过引用标记（如 [15–17] 的 en-dash vs hyphen）造成的字符级差异，
 * 直接按锚点写回，而不是整段保存失败。
 */
async function recoverDocxSaveRevisionTargetByAnchor(
  session: WordDocxEditorSessionApi,
  sourceText: string,
  reviewKind?: WritingDocxReviewKind
): Promise<WritingDocxReviewTarget | undefined> {
  if (normalizeDocxSaveRevisionComparableText(sourceText).length < 8) return undefined
  const targets = await listAllDocxTargets(session)
  return targets.find(
    (item) =>
      (!reviewKind || item.kind === reviewKind) &&
      Boolean(getDocxTargetRuntimeSelectionId(item)) &&
      areComparableTextsCompatible(item.text || item.sourceExcerpt || '', sourceText)
  )
}

const DOCX_FINALIZED_TARGET_STATUSES = ['accepted', 'reverted', 'resolved']

/** 该目标是否已生成候选批注（即本轮已处理），用于避免重复选中/重复改写同一目标。 */
function docxTargetHasCandidate(target: WritingDocxReviewTarget): boolean {
  const revisionState = String(target.revisionState || 'none')
  const previewState = String(target.previewState || 'none')
  return (
    revisionState === 'pending' ||
    revisionState === 'accepted' ||
    revisionState === 'rejected' ||
    previewState === 'pending'
  )
}

/** 仍需处理（未定稿且尚无候选批注）的目标。 */
function isDocxTargetUnprocessed(target: WritingDocxReviewTarget): boolean {
  if (DOCX_FINALIZED_TARGET_STATUSES.includes(target.status)) return false
  return !docxTargetHasCandidate(target)
}

/** 汇总 DOCX 审阅目标处理进度，给模型提供收敛信号（total/remaining/done），避免反复重选同一目标导致死循环。 */
function summarizeDocxTargetProgress(
  targets: WritingDocxReviewTarget[],
  preferredKinds?: WritingDocxReviewKind[]
): { total: number; remaining: number; processed: number; candidatesPending: number; done: boolean } {
  const scoped =
    preferredKinds && preferredKinds.length ? targets.filter((target) => preferredKinds.includes(target.kind)) : targets
  const total = scoped.length
  const remaining = scoped.filter(isDocxTargetUnprocessed).length
  const candidatesPending = scoped.filter((target) => String(target.revisionState || 'none') === 'pending').length
  return { total, remaining, processed: total - remaining, candidatesPending, done: total > 0 && remaining === 0 }
}

async function findDocxTarget(
  session: WordDocxEditorSessionApi,
  targetId: unknown
): Promise<WritingDocxReviewTarget | undefined> {
  const normalizedTargetId = String(targetId || '').trim()
  if (!normalizedTargetId) return undefined
  return (await listAllDocxTargets(session)).find((target) => target.id === normalizedTargetId)
}

function getDocxAiRateJobDir(projectDataPath: string, jobId?: string): string {
  const root = joinPath(projectDataPath, 'writing', 'docx-ai-rate-detection')
  return jobId ? joinPath(root, jobId) : root
}

function getDocxAiRateJobPath(projectDataPath: string, jobId: string): string {
  return joinPath(getDocxAiRateJobDir(projectDataPath, jobId), 'job.json')
}

function getDocxAiRateVisibleReportDir(projectDataPath: string, filePath: string): string {
  const docxDir = getDirNameFromPath(filePath)
  if (docxDir && normalizeLocalPathForCompare(docxDir).startsWith(normalizeLocalPathForCompare(projectDataPath))) {
    return docxDir
  }
  return joinPath(projectDataPath, 'papers', 'main')
}

function formatDocxAiRateReportTimestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('')
}

function countChineseAwareChars(text: string): number {
  return String(text || '').replace(/\s+/g, '').length
}

function normalizeDocxAiRateParagraphs(text: string): string[] {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n{1,}/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

const DOCX_AI_RATE_TEMPLATE_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: '首先其次最后模板', pattern: /首先[\s\S]{0,120}其次[\s\S]{0,120}(?:最后|最终)/ },
  { label: '此外同时另外堆叠', pattern: /此外[\s\S]{0,120}同时[\s\S]{0,120}另外/ },
  { label: '一方面另一方面对称句', pattern: /一方面[\s\S]{0,120}另一方面/ },
  { label: '不仅而且对称句', pattern: /不仅[\s\S]{0,120}而且/ },
  { label: '综上所述', pattern: /综上所述/ },
  { label: '由此可见', pattern: /由此可见/ },
  { label: '值得注意的是', pattern: /值得注意的是/ },
  { label: '不可否认', pattern: /不可否认/ },
  { label: '毋庸置疑', pattern: /毋庸置疑/ },
  { label: '显而易见', pattern: /显而易见/ },
  { label: '众所周知', pattern: /众所周知/ },
  { label: '不言而喻', pattern: /不言而喻/ }
]

const DOCX_AI_RATE_CONNECTORS = [
  '因此',
  '然而',
  '同时',
  '此外',
  '另外',
  '由此可见',
  '综上',
  '进一步',
  '相较之下',
  '具体而言',
  '首先',
  '其次',
  '最后',
  '一方面',
  '另一方面'
]

const DOCX_AI_RATE_GENERIC_CLAIM_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: '重要意义套话', pattern: /(?:具有|具备).{0,12}(?:重要|重大).{0,12}(?:意义|价值)/g },
  { label: '广阔前景套话', pattern: /(?:广阔|良好).{0,8}(?:应用)?前景/g },
  { label: '理论实践价值套话', pattern: /理论价值.{0,12}现实意义|现实意义.{0,12}理论价值/g },
  { label: '高效可靠可信泛化目标', pattern: /(?:高效|可靠|可信|智能化|实用化).{0,18}(?:系统|框架|方案)/g },
  { label: '深入全面研究', pattern: /(?:深入|全面).{0,8}研究/g },
  { label: '一系列问题挑战', pattern: /一系列.{0,8}(?:问题|挑战)/g }
]

const DOCX_AI_RATE_EVIDENCE_MARKER_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: '引用编号', pattern: /\[\d+(?:[-,，、]\d+)*\]/g },
  { label: '实验指标', pattern: /\d+(?:\.\d+)?\s*(?:%|G\s*FLOPs?|FLOPs?|MB|GB|ms|s|Hz|kHz|MHz|dB|mAP|AUC|F1)/gi },
  {
    label: '模型或方法名',
    pattern: /\b(?:CNN|RNN|LSTM|GRU|Transformer|BSCQT|DCAM|DCAMNet|AB-CQT|DFAM|DFAMNet|Grad-CAM|XGBoost|CQT)\b/g
  },
  { label: '实验结果表述', pattern: /实验结果(?:表明|显示|验证)|准确率|计算复杂度|消融|对比实验|数据集/g },
  {
    label: '限定或取舍',
    pattern: /在.{0,18}(?:条件|场景|约束|限制)下|针对.{0,24}(?:问题|场景|任务)|本文(?:聚焦|采用|选取|限定)/g
  }
]

function uniqueLimitedStrings(values: string[], limit = 8): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).slice(0, limit)
}

function splitDocxAiRateSentences(text: string): string[] {
  return String(text || '')
    .split(/(?<=[。！？!?；;])\s*/)
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => countChineseAwareChars(sentence) > 5)
}

function countDocxAiRatePatternMatches(text: string, pattern: RegExp): number {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const re = new RegExp(pattern.source, flags)
  return Array.from(text.matchAll(re)).length
}

function scanDocxAiRateTraceFeatures(text: string): DocxAiRateTraceFeatures {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  const sentences = splitDocxAiRateSentences(normalized)
  const sentenceLengths = sentences.map((sentence) => countChineseAwareChars(sentence))
  const averageSentenceLength = sentenceLengths.length
    ? sentenceLengths.reduce((sum, length) => sum + length, 0) / sentenceLengths.length
    : 0
  const sentenceLengthVariance = sentenceLengths.length
    ? sentenceLengths.reduce((sum, length) => sum + (length - averageSentenceLength) ** 2, 0) / sentenceLengths.length
    : undefined
  const uniformSentenceRhythm =
    sentences.length >= 4 && typeof sentenceLengthVariance === 'number' && sentenceLengthVariance < 120
  const templatePhrases = uniqueLimitedStrings(
    DOCX_AI_RATE_TEMPLATE_PATTERNS.filter((item) => item.pattern.test(normalized)).map((item) => item.label)
  )
  const connectorCount = DOCX_AI_RATE_CONNECTORS.reduce((sum, connector) => {
    const escaped = connector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return sum + countDocxAiRatePatternMatches(normalized, new RegExp(escaped, 'g'))
  }, 0)
  const connectorDensity = sentences.length ? Math.round((connectorCount / sentences.length) * 1000) / 1000 : 0
  const genericClaimLabels: string[] = []
  let genericClaimCount = 0
  for (const item of DOCX_AI_RATE_GENERIC_CLAIM_PATTERNS) {
    const count = countDocxAiRatePatternMatches(normalized, item.pattern)
    if (!count) continue
    genericClaimCount += count
    genericClaimLabels.push(item.label)
  }
  const evidenceMarkers = uniqueLimitedStrings(
    DOCX_AI_RATE_EVIDENCE_MARKER_PATTERNS.flatMap((item) =>
      countDocxAiRatePatternMatches(normalized, item.pattern) > 0 ? [item.label] : []
    )
  )

  const riskSignals = [
    ...templatePhrases.map((label) => `模板表达:${label}`),
    uniformSentenceRhythm ? '句式节奏过于均匀' : '',
    connectorDensity >= 0.45 && connectorCount >= 3 ? '连接词密集' : '',
    genericClaimCount > 0 ? `泛化套话:${uniqueLimitedStrings(genericClaimLabels, 3).join('/')}` : '',
    /主要研究工作如下|具体研究内容如下|本文(?:提出|构建|设计).{0,80}(?:方法|框架).{0,80}(?:实验结果|结果表明)/.test(
      normalized
    )
      ? '贡献罗列结构'
      : '',
    /(?:旨在|力求|致力于).{0,40}(?:高效|可靠|可信|智能化|实用化)/.test(normalized) ? '目标表述泛化' : ''
  ].filter(Boolean)

  const mitigatingSignals = [
    ...evidenceMarkers.map((label) => `具体证据:${label}`),
    /\b(?:BSCQT|DCAM|DCAMNet|AB-CQT|DFAM|DFAMNet|Grad-CAM|XGBoost)\b/.test(normalized) ? '领域方法细节' : '',
    /\d+(?:\.\d+)?\s*%/.test(normalized) && /(?:准确率|提升|降低|复杂度|FLOPs?)/i.test(normalized)
      ? '定量结果支撑'
      : '',
    /(?:但|然而|不过).{0,40}(?:限制|不足|难以|约束|挑战)/.test(normalized) ? '限制条件说明' : ''
  ].filter(Boolean)

  return {
    connectorCount,
    connectorDensity,
    evidenceMarkers,
    genericClaimCount,
    mitigatingSignals: uniqueLimitedStrings(mitigatingSignals),
    riskSignals: uniqueLimitedStrings(riskSignals),
    sentenceCount: sentences.length,
    sentenceLengthVariance:
      typeof sentenceLengthVariance === 'number' ? Math.round(sentenceLengthVariance * 1000) / 1000 : undefined,
    templatePhrases,
    uniformSentenceRhythm
  }
}

function withDocxAiRateTraceFeatures(chunk: DocxAiRateChunk): DocxAiRateChunk {
  return {
    ...chunk,
    traceFeatures: chunk.traceFeatures || scanDocxAiRateTraceFeatures(chunk.text)
  }
}

function inferDocxAiRateSectionType(text: string): DocxAiRateSectionType {
  const normalized = text.replace(/\s+/g, '')
  if (/^(目录|目次|TableofContents)$/i.test(normalized)) return 'other'
  if (/^(摘要|中文摘要|Abstract)([:：].*)?$/i.test(normalized)) return 'abstract'
  if (/^(关键词|关键字|Keywords?)[:：]?/i.test(normalized)) return 'keywords'
  if (/^(结论|总结|结束语|展望|Conclusion)([:：].*)?$/i.test(normalized)) return 'conclusion'
  if (/^(参考文献|References)$/i.test(normalized)) return 'references'
  if (/^(第[一二三四五六七八九十百千万\d]+[章节部分篇]|[0-9]+(?:\.[0-9]+){0,4}\s*[\u4e00-\u9fa5A-Za-z])/.test(text)) {
    return 'chapter_title'
  }
  return 'body'
}

function isStandaloneDocxAiRateSectionHeading(text: string, type: DocxAiRateSectionType): boolean {
  const normalized = text.replace(/\s+/g, '')
  if (type === 'abstract') return /^(摘要|中文摘要|Abstract)$/i.test(normalized)
  if (type === 'keywords') return /^(关键词|关键字|Keywords?)[:：]?$/i.test(normalized)
  if (type === 'conclusion') return /^(结论|总结|结束语|展望|Conclusion)$/i.test(normalized)
  if (type === 'references') return /^(参考文献|References)$/i.test(normalized)
  return false
}

function importanceForDocxAiRateSection(type: DocxAiRateSectionType): 'high' | 'low' | 'medium' {
  if (type === 'abstract' || type === 'conclusion') return 'high'
  if (type === 'references' || type === 'keywords' || type === 'chapter_title') return 'low'
  return 'medium'
}

function isDocxAiRateDetectableSectionType(type: DocxAiRateSectionType): boolean {
  return type === 'abstract' || type === 'body' || type === 'conclusion'
}

function isLikelyDocxAiRateTocEntry(text: string): boolean {
  const compact = String(text || '').replace(/\s+/g, '')
  if (!compact) return false
  if (/^(目录|目次|TableofContents)$/i.test(compact)) return true
  if (
    /^(目录|目次)/.test(compact) &&
    /(?:摘要|Abstract|第[一二三四五六七八九十百千万\d]+章|[0-9]+(?:\.[0-9]+){1,4})/i.test(compact)
  ) {
    return true
  }
  return /^(摘要|Abstract|ABSTRACT|第[一二三四五六七八九十百千万\d]+章|[0-9]+(?:\.[0-9]+){1,4}).{0,80}(?:[ivxlcdm]+|\d+)$/i.test(
    compact
  )
}

function isLikelyDocxAiRateCoverOrMetadata(text: string): boolean {
  const compact = String(text || '').replace(/\s+/g, '')
  if (!compact || compact.length <= 2) return true
  if (
    /(?:原创性声明|授权声明|使用授权|版权|学位论文|毕业论文|学校代码|分类号|密级|学号|作者签名|导师签名|指导教师|学院|专业|研究方向|答辩委员会|论文题目|英文题目)/.test(
      compact
    )
  ) {
    return true
  }
  if (compact.length <= 260 && !/[。！？!?；;]/.test(text)) return true
  return /^(?:摘要|中文摘要|Abstract|关键词|关键字|Keywords?|目录|目次|参考文献|References)$/i.test(compact)
}

function stripDocxAiRateSectionLabel(text: string, sectionType: DocxAiRateSectionType): string {
  const normalized = String(text || '').trim()
  if (sectionType === 'abstract') {
    return normalized.replace(/^(?:摘\s*要|中文摘要|Abstract)\s*[:：]?\s*/i, '').trim() || normalized
  }
  if (sectionType === 'conclusion') {
    return normalized.replace(/^(?:结论|总结|结束语|展望|Conclusion)\s*[:：]?\s*/i, '').trim() || normalized
  }
  return normalized
}

function isLikelyDocxAiRateNonContentText(text: string, sectionType?: DocxAiRateSectionType): boolean {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  const compact = normalized.replace(/\s+/g, '')
  if (!compact) return true
  if (sectionType && !isDocxAiRateDetectableSectionType(sectionType)) return true
  if (isLikelyDocxAiRateTocEntry(normalized)) return true
  if (/^(?:关键词|关键字|Keywords?)[:：]?/i.test(compact)) return true
  if (/^(?:参考文献|References)$/i.test(compact)) return true
  if (/^(?:第[一二三四五六七八九十百千万\d]+[章节部分篇]|[0-9]+(?:\.[0-9]+){0,4})/.test(compact)) {
    return true
  }
  if (
    countChineseAwareChars(normalized) <= 60 &&
    /^(?:\([一二三四五六七八九十\d]+\)|（[一二三四五六七八九十\d]+）|[一二三四五六七八九十\d]+[、.．])/.test(
      normalized
    ) &&
    !/[。！？!?；;，,：:]/.test(normalized)
  ) {
    return true
  }
  if (/^(?:图|表)\s*\d+(?:[.-]\d+)*\s*/.test(normalized)) return true
  return false
}

function splitDocxAiRateParagraph(paragraph: string, maxChars = 900): string[] {
  const normalized = paragraph.trim()
  if (countChineseAwareChars(normalized) <= maxChars) return [normalized]
  const sentences = normalized.split(/(?<=[。！？!?；;])\s*/)
  const chunks: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (!sentence.trim()) continue
    if (current && countChineseAwareChars(current + sentence) > maxChars) {
      chunks.push(current.trim())
      current = sentence
      continue
    }
    current += sentence
  }
  if (current.trim()) chunks.push(current.trim())
  return chunks.length ? chunks : [normalized.slice(0, maxChars)]
}

function compactDocxAiRateChunks(
  chunks: DocxAiRateChunk[],
  maxChars = DOCX_AI_RATE_MAX_CHARS_PER_CHUNK
): DocxAiRateChunk[] {
  const compacted: DocxAiRateChunk[] = []
  let pending: Omit<DocxAiRateChunk, 'chunkId'> | null = null

  const flushPending = () => {
    if (!pending) return
    compacted.push({
      ...pending,
      chunkId: `chunk-${String(compacted.length + 1).padStart(4, '0')}`,
      traceFeatures: scanDocxAiRateTraceFeatures(pending.text)
    })
    pending = null
  }

  for (const chunk of chunks) {
    if (!isDocxAiRateDetectableSectionType(chunk.sectionType)) {
      flushPending()
      continue
    }

    if (
      pending &&
      pending.sectionType === chunk.sectionType &&
      pending.importance === chunk.importance &&
      (pending.sectionTitle || '') === (chunk.sectionTitle || '') &&
      pending.charCount + chunk.charCount <= maxChars
    ) {
      const current = pending
      pending = {
        ...current,
        charCount: current.charCount + chunk.charCount,
        text: `${current.text}\n${chunk.text}`
      }
      continue
    }

    flushPending()
    pending = {
      charCount: chunk.charCount,
      importance: chunk.importance,
      sectionTitle: chunk.sectionTitle,
      sectionType: chunk.sectionType,
      text: chunk.text
    }
  }

  flushPending()
  return compacted
}

function buildDocxAiRateChunks(text: string): DocxAiRateChunk[] {
  const paragraphs = normalizeDocxAiRateParagraphs(text)
  const chunks: DocxAiRateChunk[] = []
  let currentSectionTitle = ''
  let currentSectionType: DocxAiRateSectionType = 'body'
  let expectKeywordPayload = false
  let beforeMainContent = true
  let inTableOfContents = false
  for (const paragraph of paragraphs) {
    const inferredType = inferDocxAiRateSectionType(paragraph)
    if (/^(目录|目次|TableofContents)$/i.test(paragraph.replace(/\s+/g, ''))) {
      inTableOfContents = true
      expectKeywordPayload = false
      currentSectionType = 'other'
      continue
    }

    if (inferredType === 'chapter_title') {
      if (inTableOfContents && isLikelyDocxAiRateTocEntry(paragraph)) {
        continue
      }
      inTableOfContents = false
      beforeMainContent = false
      currentSectionTitle = paragraph.slice(0, 120)
      currentSectionType = /结论|总结|展望|Conclusion/i.test(paragraph) ? 'conclusion' : 'body'
      expectKeywordPayload = false
      continue
    }

    const isStandaloneHeading = isStandaloneDocxAiRateSectionHeading(paragraph, inferredType)
    const sectionType =
      inferredType === 'body' ? (expectKeywordPayload ? 'keywords' : currentSectionType) : inferredType
    if (
      isStandaloneHeading &&
      (inferredType === 'abstract' ||
        inferredType === 'keywords' ||
        inferredType === 'conclusion' ||
        inferredType === 'references')
    ) {
      currentSectionTitle = paragraph.slice(0, 120)
      expectKeywordPayload = inferredType === 'keywords'
      currentSectionType = inferredType === 'keywords' ? 'body' : inferredType
      if (inferredType === 'abstract' || inferredType === 'conclusion') {
        inTableOfContents = false
        beforeMainContent = false
      }
      if (inferredType === 'references') {
        inTableOfContents = false
      }
      continue
    } else if (inferredType !== 'keywords' || !isStandaloneHeading) {
      expectKeywordPayload = false
    }

    if (inTableOfContents && (isLikelyDocxAiRateTocEntry(paragraph) || countChineseAwareChars(paragraph) < 80)) {
      continue
    }
    if (!isDocxAiRateDetectableSectionType(sectionType)) {
      continue
    }
    if (beforeMainContent && isLikelyDocxAiRateCoverOrMetadata(paragraph)) {
      continue
    }

    const strippedParagraph = stripDocxAiRateSectionLabel(paragraph, sectionType)
    if (isLikelyDocxAiRateNonContentText(strippedParagraph, sectionType)) continue
    beforeMainContent = false

    for (const piece of splitDocxAiRateParagraph(strippedParagraph)) {
      const charCount = countChineseAwareChars(piece)
      if (charCount < DOCX_AI_RATE_REPORT_FRAGMENT_MIN_CHARS) continue
      chunks.push({
        charCount,
        chunkId: `chunk-${String(chunks.length + 1).padStart(4, '0')}`,
        importance: importanceForDocxAiRateSection(sectionType),
        sectionTitle: currentSectionTitle || undefined,
        sectionType,
        text: piece,
        traceFeatures: scanDocxAiRateTraceFeatures(piece)
      })
    }
  }
  return compactDocxAiRateChunks(chunks)
}

function summarizeDocxTitleFromText(filePath: string, text: string, explicitTitle?: unknown): string {
  const provided = String(explicitTitle || '').trim()
  if (provided) return provided.slice(0, 120)
  const firstMeaningful = normalizeDocxAiRateParagraphs(text).find((line) => countChineseAwareChars(line) >= 4)
  if (firstMeaningful && countChineseAwareChars(firstMeaningful) <= 80) return firstMeaningful.slice(0, 120)
  return getFileNameFromPath(filePath).replace(/\.docx$/i, '') || '未命名文档'
}

async function saveDocxAiRateJob(projectDataPath: string, job: DocxAiRateJob): Promise<void> {
  const jobDir = getDocxAiRateJobDir(projectDataPath, job.jobId)
  await window.api.file.mkdir(jobDir).catch(() => undefined)
  const jobPath = getDocxAiRateJobPath(projectDataPath, job.jobId)
  const tempPath = `${jobPath}.tmp-${Date.now()}-${uuidv4().slice(0, 8)}`
  await window.api.file.write(tempPath, JSON.stringify(job, null, 2))
  await window.api.file.move(tempPath, jobPath)
}

async function readDocxAiRateJob(projectDataPath: string, jobId: unknown): Promise<DocxAiRateJob | null> {
  const normalizedJobId = String(jobId || '').trim()
  if (!normalizedJobId) return null
  const parsed = await readJsonTextRecord(getDocxAiRateJobPath(projectDataPath, normalizedJobId))
  if (!parsed) return null
  const job = parsed as DocxAiRateJob
  return {
    ...job,
    chunks: Array.isArray(job.chunks) ? job.chunks.map(withDocxAiRateTraceFeatures) : []
  }
}

async function findReusableDocxAiRateJob(projectDataPath: string, filePath: string): Promise<DocxAiRateJob | null> {
  const root = getDocxAiRateJobDir(projectDataPath)
  const entries = await window.api.file
    .listDirectory(root, {
      includeDirectories: true,
      includeFiles: false,
      includeHidden: true,
      maxDepth: 1,
      maxEntries: 200,
      recursive: false
    })
    .catch(() => [] as string[])
  const normalizedFilePath = normalizeLocalPathForCompare(filePath)
  const candidates: DocxAiRateJob[] = []
  for (const entry of entries || []) {
    const job = await readDocxAiRateJob(projectDataPath, getFileNameFromPath(entry)).catch(() => null)
    if (!job) continue
    if (job.chunkingVersion !== DOCX_AI_RATE_CHUNKING_VERSION) continue
    if (normalizeLocalPathForCompare(job.filePath) !== normalizedFilePath) continue
    if (job.results.length >= job.chunks.length) continue
    candidates.push(job)
  }
  return candidates.sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)))[0] || null
}

function calculateDocxAiRateAverage(job: DocxAiRateJob): number {
  const resultByChunkId = new Map(job.results.map((result) => [result.chunkId, result]))
  let weightedScore = 0
  let totalChars = 0
  for (const chunk of job.chunks) {
    const result = resultByChunkId.get(chunk.chunkId)
    if (!result) continue
    const weight = Math.max(1, chunk.charCount)
    weightedScore += result.aigcValue * weight
    totalChars += weight
  }
  return totalChars > 0 ? weightedScore / totalChars : 0
}

function calculateDocxAiRateReportAverage(job: DocxAiRateJob): number {
  const rows = getDocxAiRateReportRows(job)
  const totalChars = Math.max(1, job.totalChars || job.chunks.reduce((sum, chunk) => sum + chunk.charCount, 0))
  const weightedScore = rows.reduce(
    (sum, row) => sum + row.result.aigcValue * Math.max(1, countChineseAwareChars(row.text)),
    0
  )
  return weightedScore / totalChars
}

function suggestDocxAiRateSensitivity(job: DocxAiRateJob): DocxAiRateSensitivity {
  const ordered = job.chunks
    .map((chunk) => job.results.find((result) => result.chunkId === chunk.chunkId))
    .filter((result): result is DocxAiRateResult => Boolean(result))
  const last = ordered[ordered.length - 1]
  const current = last?.sensitivity || 'medium'
  const lastTwo = ordered.slice(-2)
  const lastThree = ordered.slice(-3)
  const raise = lastTwo.length === 2 && lastTwo.every((result) => result.verdict === 'ai' || result.aigcValue >= 0.75)
  const lower =
    lastThree.length === 3 && lastThree.every((result) => result.verdict === 'human' || result.aigcValue <= 0.35)
  if (raise) return current === 'low' ? 'medium' : 'high'
  if (lower) return current === 'high' ? 'medium' : 'low'
  const chunk = last ? job.chunks.find((item) => item.chunkId === last.chunkId) : undefined
  if (chunk && (chunk.sectionType === 'abstract' || chunk.sectionType === 'conclusion') && last.aigcValue >= 0.65) {
    return 'high'
  }
  return current
}

function getDocxAiRatePendingChunks(job: DocxAiRateJob, limit = DOCX_AI_RATE_BATCH_RETURN_LIMIT): DocxAiRateChunk[] {
  const recordedChunkIds = new Set(job.results.map((result) => result.chunkId))
  return job.chunks.filter((chunk) => !recordedChunkIds.has(chunk.chunkId)).slice(0, limit)
}

function countDocxAiRateCompletedChunks(job: DocxAiRateJob): number {
  const chunkIds = new Set(job.chunks.map((chunk) => chunk.chunkId))
  return new Set(job.results.map((result) => result.chunkId).filter((chunkId) => chunkIds.has(chunkId))).size
}

function getDocxAiRateJobIdFromRecordInput(value: Record<string, any>): string {
  const directJobId = String(value.jobId || '').trim()
  if (directJobId) return directJobId
  const rawResults = Array.isArray(value.results) ? value.results : Array.isArray(value.records) ? value.records : []
  const nestedJobId = rawResults
    .map((record) => (record && typeof record === 'object' ? String(record.jobId || '').trim() : ''))
    .find(Boolean)
  return nestedJobId || ''
}

function normalizeDocxAiRateRecordInput(value: Record<string, any>): DocxAiRateRecordInput[] {
  const rawResults = Array.isArray(value.results) ? value.results : Array.isArray(value.records) ? value.records : null
  if (rawResults) {
    return rawResults.map((record) => (record && typeof record === 'object' ? record : {}))
  }
  return [value]
}

function formatDocxAiRatePercent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 1000) / 10}%`
}

function getDocxAiRateReportRows(job: DocxAiRateJob): Array<{
  chunk: DocxAiRateChunk
  result: DocxAiRateResult
  text: string
}> {
  const resultByChunkId = new Map(job.results.map((result) => [result.chunkId, result]))
  const rows: Array<{ chunk: DocxAiRateChunk; result: DocxAiRateResult; text: string }> = []
  const seen = new Set<string>()

  for (const chunk of job.chunks) {
    const result = resultByChunkId.get(chunk.chunkId)
    if (!result || result.aigcValue < DOCX_AI_RATE_REPORT_MIN_VALUE) continue
    if (!isDocxAiRateDetectableSectionType(chunk.sectionType)) continue
    for (const text of buildDocxAiRateReportFragments(chunk.text)) {
      const normalized = normalizeDocxComparableText(text)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      rows.push({ chunk, result, text })
    }
  }

  return rows
}

function buildDocxAiRateReportFragments(text: string): string[] {
  const paragraphs = normalizeDocxAiRateParagraphs(text)
  const fragments: string[] = []

  for (const paragraph of paragraphs) {
    if (isLikelyDocxAiRateNonContentText(paragraph)) continue
    let current = ''
    const sentences = paragraph.split(/(?<=[。！？!?；;])\s*/)
    for (const sentence of sentences) {
      const normalized = sentence.trim()
      if (!normalized) continue
      const next = current ? `${current}${normalized}` : normalized
      if (current && countChineseAwareChars(next) > DOCX_AI_RATE_REPORT_FRAGMENT_MAX_CHARS) {
        fragments.push(current)
        current = normalized
        continue
      }
      current = next
    }
    if (current) fragments.push(current)
  }

  const fallback = paragraphs.filter((paragraph) => !isLikelyDocxAiRateNonContentText(paragraph))
  return (fragments.length ? fragments : fallback)
    .flatMap((fragment) => splitLongDocxAiRateReportFragment(fragment))
    .filter((fragment) => countChineseAwareChars(fragment) >= DOCX_AI_RATE_REPORT_FRAGMENT_MIN_CHARS)
}

function splitLongDocxAiRateReportFragment(fragment: string): string[] {
  const normalized = String(fragment || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized) return []
  if (countChineseAwareChars(normalized) <= DOCX_AI_RATE_REPORT_FRAGMENT_MAX_CHARS) return [normalized]

  const parts: string[] = []
  let rest = normalized
  while (countChineseAwareChars(rest) > DOCX_AI_RATE_REPORT_FRAGMENT_MAX_CHARS) {
    const hardLimit = Math.min(rest.length, DOCX_AI_RATE_REPORT_FRAGMENT_MAX_CHARS)
    const windowText = rest.slice(0, hardLimit)
    const minBoundary = Math.max(48, Math.floor(hardLimit * 0.55))
    let splitAt = -1
    for (const token of ['。', '！', '？', '；', ';', '，', ',', '、', ' ']) {
      const index = windowText.lastIndexOf(token)
      if (index >= minBoundary) splitAt = Math.max(splitAt, index + token.length)
    }
    if (splitAt <= 0) splitAt = hardLimit
    const part = rest.slice(0, splitAt).trim()
    if (part) parts.push(part)
    rest = rest.slice(splitAt).trim()
    if (!rest) break
  }
  if (rest) parts.push(rest)
  return parts
}

function buildDocxAiRateReportHtml(job: DocxAiRateJob): string {
  const reportRows = getDocxAiRateReportRows(job)
  const aiRate = calculateDocxAiRateReportAverage(job)
  const suspiciousChars = reportRows.reduce((sum, row) => sum + countChineseAwareChars(row.text), 0)
  const suspiciousAiRate = job.totalChars > 0 ? suspiciousChars / job.totalChars : 0
  const humanRate = Math.max(0, 1 - aiRate)
  const detectionTime = new Date().toLocaleString('zh-CN', {
    hour12: false,
    timeZone: 'Asia/Shanghai'
  })
  const rows = reportRows
    .map((row) => {
      const value = Math.max(0, Math.min(1, row.result.aigcValue))
      const reason = formatDocxAiRateReportReason(row.result)
      return `<tr>
        <td class="original">
          <div class="original-text">${escapeHtml(row.text)}</div>
          ${reason ? `<div class="reason">检测原因：${escapeHtml(reason)}</div>` : ''}
        </td>
        <td class="score">AIGC值：${value.toFixed(3)}</td>
      </tr>`
    })
    .join('\n')
  const distribution = reportRows
    .map((row) => {
      const value = Math.max(0, Math.min(1, row.result.aigcValue))
      const className = value >= 0.75 ? 'high' : value >= 0.45 ? 'medium' : 'low'
      return `<span class="dist ${className}" style="height:${Math.max(8, Math.round(12 + value * 42))}px"></span>`
    })
    .join('')

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>EasyIdea论文AI率检测报告</title>
  <style>
    @page { size: A4; margin: 18mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #202124; font-family: "Microsoft YaHei", "SimSun", "PingFang SC", "Hiragino Sans GB", "Songti SC", "Heiti SC", "Noto Sans CJK SC", Arial, sans-serif; font-size: 12px; line-height: 1.65; }
    .page-title { text-align: center; font-size: 22px; font-weight: 700; letter-spacing: 0; margin: 2mm 0 8mm; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm 8mm; border: 1px solid #d9d9d9; padding: 4mm 5mm; margin-bottom: 6mm; }
    .section-title { background: #f2f4f7; border-left: 4px solid #4b89dc; font-size: 15px; font-weight: 700; padding: 2mm 3mm; margin: 5mm 0 3mm; }
    .metrics { display: grid; grid-template-columns: repeat(5, 1fr); gap: 3mm; margin-bottom: 5mm; }
    .metric { border: 1px solid #dadce0; min-height: 20mm; padding: 3mm; text-align: center; }
    .metric strong { display: block; color: #d93025; font-size: 20px; line-height: 1.2; }
    .metric span { color: #5f6368; }
    .distribution { height: 22mm; border: 1px solid #dadce0; display: flex; align-items: flex-end; gap: 1px; padding: 2mm; margin-bottom: 5mm; }
    .dist { display: inline-block; width: 5px; min-width: 3px; background: #34a853; }
    .dist.medium { background: #fbbc04; }
    .dist.high { background: #ea4335; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th { background: #f7f7f7; font-weight: 700; }
    th, td { border: 1px solid #d9d9d9; vertical-align: top; padding: 2.2mm 2.4mm; }
    td.original { width: 76%; word-break: break-all; }
    .original-text { color: #202124; }
    .reason { margin-top: 1.6mm; color: #6b7280; font-size: 10.5px; line-height: 1.45; }
    td.score { width: 24%; color: #d93025; white-space: nowrap; font-weight: 700; }
    .notes { margin-top: 7mm; color: #4b5563; }
    .notes p { margin: 1.5mm 0; }
    .site-link { color: #1a73e8; text-decoration: underline; }
  </style>
</head>
<body>
  <h1 class="page-title">EasyIdea论文AI率检测报告</h1>
  <section class="meta">
    <div>检测时间：${escapeHtml(detectionTime)}</div>
    <div>检测文献：${escapeHtml(job.documentTitle)}</div>
    <div>作者：${escapeHtml(job.author || '未知')}</div>
    <div>检测类型：AIGC 写作检测</div>
    <div>官网：<a class="site-link" href="${escapeHtml(DOCX_AI_RATE_REPORT_OFFICIAL_SITE)}">${escapeHtml(DOCX_AI_RATE_REPORT_OFFICIAL_SITE)}</a></div>
    <div style="grid-column:1 / -1">检测范围：ChatGPT 讯飞星火 Gemini Kimi Claude 文心一言 通义千问 智谱AI 百川智能 360智脑 豆包 Deepseek (包括但不限于)</div>
  </section>
  <div class="section-title">检测结果</div>
  <section class="metrics">
    <div class="metric"><strong>${formatDocxAiRatePercent(aiRate)}</strong><span>AI率</span></div>
    <div class="metric"><strong>${formatDocxAiRatePercent(suspiciousAiRate)}</strong><span>疑似AI率</span></div>
    <div class="metric"><strong>${formatDocxAiRatePercent(humanRate)}</strong><span>人写作率</span></div>
    <div class="metric"><strong>[${suspiciousChars}]</strong><span>疑似AI写作字数</span></div>
    <div class="metric"><strong>[${job.totalChars}]</strong><span>总字数</span></div>
  </section>
  <div class="section-title">疑似片段分布图</div>
  <section class="distribution">${distribution}</section>
  <table>
    <thead>
      <tr><th style="width:76%">原文内容</th><th style="width:24%">疑似AI写作率</th></tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <section class="notes">
    <p>说明：</p>
    <p>本报告为AIGC率检测系统算法自动生成，AIGC值与文章质量无关，仅供参考;</p>
    <p>当前版本仅支持中文英文内容检测;</p>
    <p>疑似AI生成段落中“片段”为检测自动划分，与原文“自然段”不同。</p>
    <p>EasyIdea官网：<a class="site-link" href="${escapeHtml(DOCX_AI_RATE_REPORT_OFFICIAL_SITE)}">${escapeHtml(DOCX_AI_RATE_REPORT_OFFICIAL_SITE)}</a></p>
  </section>
</body>
</html>`
}

function trimDocxRangeWhitespace(text: string, range: { end: number; start: number }): { end: number; start: number } {
  let start = Math.max(0, Math.min(text.length, Math.floor(range.start)))
  let end = Math.max(start, Math.min(text.length, Math.floor(range.end)))
  while (start < end && /\s/.test(text[start] || '')) start += 1
  while (end > start && /\s/.test(text[end - 1] || '')) end -= 1
  return { start, end }
}

const DOCX_SENTENCE_PUNCTUATION = new Set(['.', '!', '?', '。', '！', '？'])
const DOCX_REWRITE_SCOPE_VERSION = 'sentence-line-v3'

function isDocxSentenceBoundary(text: string, index: number): boolean {
  const char = text[index] || ''
  if (!DOCX_SENTENCE_PUNCTUATION.has(char)) return false
  if (char === '.' && /\d/.test(text[index - 1] || '') && /\d/.test(text[index + 1] || '')) return false
  return true
}

function findDocxLineStart(text: string, index: number): number {
  const previous = text.lastIndexOf('\n', Math.max(0, index - 1))
  return previous < 0 ? 0 : previous + 1
}

function findDocxLineEnd(text: string, index: number): number {
  const next = text.indexOf('\n', Math.max(0, index))
  return next < 0 ? text.length : next
}

function findDocxSentenceStart(text: string, paragraphStart: number, index: number): number {
  for (let cursor = Math.max(paragraphStart, index - 1); cursor >= paragraphStart; cursor -= 1) {
    if (isDocxSentenceBoundary(text, cursor)) return cursor + 1
  }
  return paragraphStart
}

function findDocxSentenceEnd(text: string, paragraphEnd: number, index: number): number {
  for (let cursor = Math.max(0, index); cursor < paragraphEnd; cursor += 1) {
    if (isDocxSentenceBoundary(text, cursor)) return cursor + 1
  }
  return paragraphEnd
}

function findDocxWideSentenceStart(text: string, index: number): number {
  return findDocxSentenceStart(text, findDocxLineStart(text, index), index)
}

function findDocxWideSentenceEnd(text: string, index: number): number {
  return findDocxSentenceEnd(text, findDocxLineEnd(text, index), index)
}

function shouldExpandDocxTargetScope(target?: WritingDocxReviewTarget): boolean {
  return Boolean(
    target && target.metadata?.origin === 'report' && (target.kind === 'ai_rate' || target.kind === 'plagiarism')
  )
}

function expandDocxRewriteScope(
  plainText: string,
  range: { end: number; start: number },
  expand: boolean
): {
  detectedRange: { end: number; start: number }
  detectedText: string
  range: { end: number; start: number }
  text: string
  unit: 'paragraph' | 'selection' | 'sentence'
} {
  const detectedRange = trimDocxRangeWhitespace(plainText, range)
  if (!expand || !plainText) {
    return {
      detectedRange,
      detectedText: plainText.slice(detectedRange.start, detectedRange.end),
      range: detectedRange,
      text: plainText.slice(detectedRange.start, detectedRange.end),
      unit: 'selection'
    }
  }

  const sentenceRange = trimDocxRangeWhitespace(plainText, {
    start: findDocxWideSentenceStart(plainText, detectedRange.start),
    end: findDocxWideSentenceEnd(plainText, detectedRange.end)
  })
  const sentenceLength = sentenceRange.end - sentenceRange.start
  if (sentenceLength > 0 && sentenceLength <= 1800) {
    return {
      detectedRange,
      detectedText: plainText.slice(detectedRange.start, detectedRange.end),
      range: sentenceRange,
      text: plainText.slice(sentenceRange.start, sentenceRange.end),
      unit: 'sentence'
    }
  }

  const lineRange = trimDocxRangeWhitespace(plainText, {
    start: findDocxLineStart(plainText, detectedRange.start),
    end: findDocxLineEnd(plainText, detectedRange.end)
  })
  return {
    detectedRange,
    detectedText: plainText.slice(detectedRange.start, detectedRange.end),
    range: lineRange,
    text: plainText.slice(lineRange.start, lineRange.end),
    unit: 'sentence'
  }
}

const DOCX_COMPLEX_CONTENT_KINDS = new Set<WritingDocxContentKind>([
  'equation',
  'equationInTable',
  'field',
  'headerFooter',
  'image',
  'tableCell',
  'tableRange',
  'toc',
  'unknownComplex'
])

type DocxStructureGuardSource = {
  contentKind?: WritingDocxContentKind
  equationContext?: WritingDocxEquationContext
  forbiddenActions?: string[]
  recommendedAction?: string
  structureWarnings?: string[]
  tableContext?: WritingDocxTableContext
}

type DocxActionPlanContext = {
  filePath?: string
  runtimeSelectionId?: string | null
  source?: DocxStructureGuardSource | null
  targetId?: string | null
  text?: string
}

function normalizeDocxContentKind(value: unknown): WritingDocxContentKind | undefined {
  const normalized = String(value || '').trim()
  return normalized &&
    (normalized === 'plainText' || DOCX_COMPLEX_CONTENT_KINDS.has(normalized as WritingDocxContentKind))
    ? (normalized as WritingDocxContentKind)
    : undefined
}

function isDocxComplexContentKind(value: unknown): boolean {
  const contentKind = normalizeDocxContentKind(value)
  return Boolean(contentKind && contentKind !== 'plainText')
}

function getDocxStructureFields(source?: DocxStructureGuardSource | null): Record<string, unknown> {
  const contentKind = normalizeDocxContentKind(source?.contentKind)
  return {
    contentKind: contentKind || 'plainText',
    equationContext: source?.equationContext || null,
    forbiddenActions: Array.isArray(source?.forbiddenActions) ? source.forbiddenActions : [],
    recommendedAction: source?.recommendedAction || null,
    structureWarnings: Array.isArray(source?.structureWarnings) ? source.structureWarnings : [],
    tableContext: source?.tableContext || null
  }
}

function getDocxStructureGuardSource(
  ...sources: Array<DocxStructureGuardSource | null | undefined>
): DocxStructureGuardSource | null {
  for (const source of sources) {
    const contentKind = normalizeDocxContentKind(source?.contentKind)
    if (contentKind) {
      return {
        contentKind,
        equationContext: source?.equationContext,
        forbiddenActions: source?.forbiddenActions,
        recommendedAction: source?.recommendedAction,
        structureWarnings: source?.structureWarnings,
        tableContext: source?.tableContext
      }
    }
  }
  return null
}

function getDocxRecommendedActionForContentKind(source?: DocxStructureGuardSource | null): string {
  const contentKind = normalizeDocxContentKind(source?.contentKind)
  if (contentKind === 'equationInTable' || contentKind === 'equation') return 'writing_docx_begin_offline_transaction'
  if (contentKind === 'tableCell' || contentKind === 'tableRange') return 'writing_docx_begin_offline_transaction'
  if (source?.recommendedAction) return source.recommendedAction
  if (contentKind === 'image') return 'word.image.replace'
  if (contentKind === 'headerFooter') return 'word.header.set 或 word.footer.set'
  return 'writing_docx_execute_action'
}

function buildDocxEquationLocator(source?: DocxStructureGuardSource | null): Record<string, unknown> {
  const locator: Record<string, unknown> = {}
  const equationNumberText = String(source?.equationContext?.equationNumberText || '').trim()
  if (equationNumberText) locator.equationNumberText = equationNumberText

  const tableContext = source?.tableContext
  if (typeof tableContext?.tableIndex === 'number') locator.tableIndex = tableContext.tableIndex
  if (typeof tableContext?.rowIndex === 'number') locator.rowIndex = tableContext.rowIndex
  if (typeof tableContext?.columnIndex === 'number') {
    locator.columnIndex = tableContext.columnIndex
    locator.equationColumnIndex = tableContext.columnIndex
  }
  return locator
}

function buildDocxStructuredActionPlan(params: DocxActionPlanContext): Record<string, unknown> | null {
  const source = params.source
  const contentKind = normalizeDocxContentKind(source?.contentKind) || 'plainText'
  if (contentKind === 'plainText') return null

  const runtimeSelectionId = normalizeDocxTextRuntimeSelectionId(params.runtimeSelectionId)
  const sourceText = String(params.text || source?.equationContext?.equationTextPreview || '').trim()
  if (contentKind === 'equationInTable' || contentKind === 'equation') {
    const locator = buildDocxEquationLocator(source)
    const hasLocator = Object.keys(locator).length > 0
    const action = 'docx.offline.equation.replaceByLocator'
    const writeArgs: Record<string, unknown> = {
      preserveEquationNumber: true,
      runtimeSelectionId: runtimeSelectionId || undefined,
      selectionAnchorId: runtimeSelectionId || undefined,
      sourceText: sourceText || undefined,
      verify: true
    }
    if (hasLocator) {
      Object.assign(writeArgs, locator)
      writeArgs.locator = locator
    }

    return {
      executeTool:
        'writing_docx_begin_offline_transaction → writing_docx_offline_get_structure → writing_docx_offline_execute_action → writing_docx_commit_offline_transaction',
      readFirstAction: 'docx.offline.getStructure',
      readFirstArgs: {
        limit: 30,
        query:
          String(
            source?.equationContext?.equationNumberText || source?.equationContext?.equationTextPreview || ''
          ).trim() || undefined,
        runtimeSelectionId: runtimeSelectionId || undefined,
        selectionAnchorId: runtimeSelectionId || undefined,
        sourceText: sourceText || undefined
      },
      writeAction: action,
      writeArgs,
      nextStep:
        '先调用 writing_docx_begin_offline_transaction 建立检查点事务，再用 writing_docx_offline_get_structure 读取公式 locator，最后用 writing_docx_offline_execute_action 的 docx.offline.equation.replaceByLocator 写入并 commit；不要要求用户移动光标。'
    }
  }

  if (contentKind === 'tableCell' || contentKind === 'tableRange') {
    const tableContext = source?.tableContext
    const writeArgs: Record<string, unknown> = {
      columnIndex: tableContext?.columnIndex,
      rowIndex: tableContext?.rowIndex,
      tableIndex: tableContext?.tableIndex,
      verify: true
    }
    return {
      executeTool:
        'writing_docx_begin_offline_transaction → writing_docx_offline_get_structure → writing_docx_offline_execute_action → writing_docx_commit_offline_transaction',
      readFirstAction: 'docx.offline.getStructure',
      readFirstArgs: {
        runtimeSelectionId: runtimeSelectionId || undefined,
        selectionAnchorId: runtimeSelectionId || undefined
      },
      writeAction: contentKind === 'tableCell' ? 'docx.offline.table.cell.set' : 'docx.offline.table.range.replace',
      writeArgs,
      nextStep:
        '先调用 writing_docx_begin_offline_transaction 建立检查点事务，再用 writing_docx_offline_get_structure 读取表格坐标，最后用 offline table action 写入并 commit；不要要求用户重新框选单元格，除非坐标无法验证。'
    }
  }

  return {
    executeTool: 'writing_docx_execute_action 或 recommendedAction 对应工具',
    readFirstAction: getDocxRecommendedActionForContentKind(source),
    writeAction: getDocxRecommendedActionForContentKind(source),
    writeArgs: {
      runtimeSelectionId: runtimeSelectionId || undefined,
      selectionAnchorId: runtimeSelectionId || undefined,
      verify: true
    },
    nextStep:
      '当前目标是复杂 DOCX 结构。公式/表格必须走离线事务；其他结构按 recommendedAction 使用结构化 native action 写回；不要退回普通文本替换，除非用户明确确认 unsafe fallback。'
  }
}

function buildDocxContextActionFields(params: DocxActionPlanContext): Record<string, unknown> {
  const runtimeSelectionId = normalizeDocxTextRuntimeSelectionId(params.runtimeSelectionId)
  const actionPlan = buildDocxStructuredActionPlan({
    ...params,
    runtimeSelectionId
  })
  return {
    runtimeSelectionId: runtimeSelectionId || null,
    selectionAnchorId: runtimeSelectionId || null,
    actionPlan,
    nextStep: actionPlan
      ? actionPlan.nextStep
      : '如果是润色、降重复率、降 AI 率或报告标注处理，请基于 text/rewriteText 生成 replacementText 后调用 writing_docx_save_revision 生成候选批注；其它普通 Word 文本替换请走 writing_docx_begin_offline_transaction(workflowKind:"direct_edit") + docx.offline.text.replaceByLocator 直接写入；斜体/加粗/颜色/字体等格式修改请用 docx.offline.text.formatByLocator。'
  }
}

function buildDocxStructureInstruction(source?: DocxStructureGuardSource | null, cached = false): string {
  const contentKind = normalizeDocxContentKind(source?.contentKind) || 'plainText'
  if (contentKind === 'plainText') {
    return cached
      ? '这是加入聊天/右键动作保存的历史选区快照。固定审阅技能请基于 text/rewriteText 生成 replacementText，并带 targetId 调用 writing_docx_save_revision；普通 Word 文本替换请用 workflowKind:"direct_edit" 的离线事务和 docx.offline.text.replaceByLocator；格式修改请用 docx.offline.text.formatByLocator；不要调用 writing_docx_select_target 或重新读取当前选区。'
      : '请改写 text/rewriteText 对应的完整句子范围；detectedText/sourceExcerpt 只是检测命中的片段，不能只替换片段。固定审阅候选保存时使用本结果的 range.start/range.end；普通 Word 修改请用离线 direct replace。'
  }
  const recommendedAction = getDocxRecommendedActionForContentKind(source)
  const equationLocatorHint =
    contentKind === 'equationInTable' || contentKind === 'equation'
      ? ' 先开始 offline transaction，再调用 writing_docx_offline_get_structure 读取 equationNumberText/tableIndex/rowIndex/equationColumnIndex，使用 docx.offline.equation.replaceByLocator 或 insertAfterLocator；只有离线结构定位仍歧义时才让用户重新选择。'
      : ''
  return `当前选区是 ${contentKind} 复杂 DOCX 结构。禁止调用 writing_docx_save_revision 或 docx.text.rewritePreview 做普通文本替换；公式/表格必须走 ${recommendedAction} 开启检查点事务，再执行 writing_docx_offline_execute_action 并检查 verified/locationVerified/mathObjectVerified/numberPreserved/cellVerified 等校验字段。${equationLocatorHint}`
}

function buildDocxStructuredRevisionBlockResponse(params: {
  allowPlainTextFallback: boolean
  filePath: string
  range?: { end: number; start: number } | null
  runtimeSelectionId?: string | null
  source?: DocxStructureGuardSource | null
  targetId?: string | null
}): Record<string, unknown> {
  const structure = getDocxStructureFields(params.source)
  const recommendedAction = getDocxRecommendedActionForContentKind(params.source)
  const actionFields = buildDocxContextActionFields({
    filePath: params.filePath,
    runtimeSelectionId: params.runtimeSelectionId,
    source: params.source,
    targetId: params.targetId
  })
  return {
    success: false,
    blockedByStructure: true,
    unsafeFallback: params.allowPlainTextFallback ? true : undefined,
    filePath: params.filePath,
    targetId: params.targetId || null,
    range: params.range || null,
    ...structure,
    ...actionFields,
    recommendedAction,
    error: `当前 DOCX 选区是 ${structure.contentKind} 复杂结构，不能用 writing_docx_save_revision 普通文本候选写入。`,
    nextStep:
      typeof actionFields.nextStep === 'string'
        ? actionFields.nextStep
        : '先调用 writing_docx_get_context 或对应结构读取工具；公式/表格走离线事务，其他结构按 recommendedAction 写入；只有校验字段都未返回 false 才能声称完成。'
  }
}

const DOCX_AI_BLOCKED_NATIVE_ACTIONS = new Set([
  'docx.text.rewritePreview',
  'word.findReplace',
  'word.revision.accept',
  'word.revision.acceptAll',
  'word.revision.reject',
  'word.revision.rejectAll'
])

function buildDocxBlockedNativeActionResponse(action: string, filePath: string): Record<string, unknown> {
  const reviewAction = action.startsWith('word.revision.')
  return {
    success: false,
    blockedByWorkflow: true,
    filePath: filePath || null,
    action,
    recommendedAction: reviewAction
      ? 'writing_docx_accept_target / writing_docx_reject_target'
      : 'writing_docx_save_revision',
    recommendedOfflineAction: reviewAction ? undefined : 'docx.offline.text.replaceByLocator',
    error: reviewAction
      ? `${action} 是 DOCX Workbench 内部审阅动作，AI 不能通过 writing_docx_execute_action 直接调用。`
      : `${action} 会绕过 EasyIdea DOCX 写回路由，AI 不能通过 writing_docx_execute_action 直接调用。`,
    nextStep: reviewAction
      ? '只有用户明确要求采纳/放弃某个 target 时，才调用 writing_docx_accept_target 或 writing_docx_reject_target。不要用底层 revision action 作为改写失败后的兜底。'
      : '固定审阅任务请先用 writing_docx_get_context 读取完整 text/rewriteText，再调用 writing_docx_save_revision 生成 live 候选批注预览；普通 Word 文本替换请开启 workflowKind:"direct_edit" 的离线事务并使用 docx.offline.text.replaceByLocator；格式修改请使用 docx.offline.text.formatByLocator。'
  }
}

function buildDocxSaveRevisionBlockedForDirectEditResponse(
  filePath: string,
  targetId?: string | null
): Record<string, unknown> {
  return {
    success: false,
    blockedByWorkflow: true,
    candidateCreated: false,
    filePath,
    targetId: targetId || null,
    workflowKind: 'direct_edit',
    recommendedAction: 'writing_docx_begin_offline_transaction',
    recommendedOfflineAction: 'docx.offline.text.replaceByLocator',
    error:
      'writing_docx_save_revision 只用于润色、降重复率、降 AI 率等固定审阅技能生成 live 候选批注；普通 Word 文本替换必须走离线事务直接替换正文；格式修改必须走 docx.offline.text.formatByLocator。',
    nextStep:
      '请调用 writing_docx_begin_offline_transaction({ workflowKind:"direct_edit", contentKind:"plainText" })，读取结构后用 writing_docx_offline_execute_action 的 docx.offline.text.replaceByLocator 写入文本，或用 docx.offline.text.formatByLocator 写入格式，最后 commit_offline_transaction。'
  }
}

function hasDocxCommentPreviewIntentArg(args: Record<string, unknown>): boolean {
  return parseBooleanArg(args[DOCX_COMMENT_PREVIEW_INTENT_ARG], false)
}

function buildDocxOfflineBlockedByCommentPreviewResponse(input: {
  action?: string
  filePath?: string
  reason?: string
  transactionId?: string
  workflowKind?: string
}): Record<string, unknown> {
  return {
    success: false,
    status: 'blocked',
    blockedByCommentPreviewWorkflow: true,
    filePath: input.filePath || null,
    transactionId: input.transactionId || null,
    workflowKind: input.workflowKind || null,
    reason: input.reason || null,
    action: input.action || null,
    allowedOfflineTransactionReason: DOCX_FIXED_REVIEW_LOCATOR_READ_REASON,
    batchLimit: DOCX_OFFLINE_TEXT_BATCH_MAX_REPLACEMENTS,
    recommendedAction: 'writing_docx_save_revision',
    error: '用户明确要求用批注/生成批注形式处理改写润色，不能开启或继续离线直改正文事务。',
    nextStep:
      '全文/每段批注预览：先用 writing_docx_list_targets({ filePath, kind:"polish", status:"rewriting", limit:5, offset:0 }) 分页处理工作台预建的段落目标，逐个调用 writing_docx_save_revision；没有目标时用 writing_docx_offline_get_structure({ filePath }) 只读读取 paragraphs[].locator（无需开事务），再带 locator + sourceText 逐段调用 writing_docx_save_revision。每批最多 20 个候选批注；OpenCode 生成 replacementText，MCP 只定位、写入和验证。'
  }
}

function buildDocxPlainTextContext(params: {
  filePath: string
  kind?: WritingDocxReviewKind
  plainText: string
  range: { end: number; start: number }
  target?: WritingDocxReviewTarget
}): Record<string, unknown> {
  const target = params.target
  const scope = expandDocxRewriteScope(params.plainText, params.range, shouldExpandDocxTargetScope(target))
  const start = scope.range.start
  const end = scope.range.end
  const detectedText = target?.sourceExcerpt || scope.detectedText || target?.text || ''
  const structureSource = getDocxStructureGuardSource(target?.selectionSnapshot)
  return {
    success: true,
    filePath: params.filePath,
    targetId: target?.id || null,
    kind: target?.kind || params.kind || null,
    range: { start, end },
    rewriteRange: { start, end },
    targetRange: scope.detectedRange,
    replacementRange: { start, end },
    text: scope.text || target?.text || params.plainText.slice(start, end),
    rewriteText: scope.text || target?.text || params.plainText.slice(start, end),
    rewriteUnit: scope.unit,
    detectedText,
    before: params.plainText.slice(Math.max(0, start - 900), start),
    after: params.plainText.slice(end, Math.min(params.plainText.length, end + 900)),
    comment: target?.comment || null,
    revisionState: target?.revisionState || 'none',
    score: target?.score ?? null,
    sourceExcerpt: detectedText,
    ...getDocxStructureFields(structureSource),
    ...buildDocxContextActionFields({
      filePath: params.filePath,
      runtimeSelectionId: getDocxTargetRuntimeSelectionId(target),
      source: structureSource,
      targetId: target?.id || null,
      text: scope.text || target?.text || params.plainText.slice(start, end)
    }),
    instruction: buildDocxStructureInstruction(structureSource)
  }
}

function buildCachedDocxTargetContext(params: {
  filePath: string
  kind?: WritingDocxReviewKind
  target: WritingDocxReviewTarget
}): Record<string, unknown> | null {
  const target = params.target
  const snapshot = target.selectionSnapshot
  const canUseSnapshot = isDocxSelectionSnapshotCompatibleWithTarget(snapshot, target)
  const range = (canUseSnapshot ? snapshot?.range : undefined) || target.range
  const snapshotText = String(snapshot?.text || '')
  const targetText = String(target.text || '')
  const text =
    canUseSnapshot && snapshotText && areDocxComparableTextsCompatible(snapshotText, targetText || target.sourceExcerpt)
      ? snapshotText
      : targetText || snapshotText
  if (!text.trim() || !range) return null
  if (
    shouldExpandDocxTargetScope(target) &&
    (target.metadata?.rewriteScopeReady !== true || target.metadata?.rewriteScopeVersion !== DOCX_REWRITE_SCOPE_VERSION)
  ) {
    return null
  }
  const start = Math.max(0, Math.floor(range.start))
  const end = Math.max(start, Math.floor(range.end))
  const detectedText = String(target.sourceExcerpt || target.text || '')
  const metadata = target.metadata || {}
  const structureSource = getDocxStructureGuardSource(snapshot)
  return {
    success: true,
    filePath: params.filePath,
    targetId: target.id,
    kind: target.kind || params.kind || null,
    range: { start, end },
    rewriteRange: { start, end },
    targetRange:
      metadata.detectedRange && typeof metadata.detectedRange === 'object' ? metadata.detectedRange : { start, end },
    replacementRange: { start, end },
    text,
    rewriteText: text,
    rewriteUnit: metadata.rewriteUnit || (shouldExpandDocxTargetScope(target) ? 'sentence' : 'selection'),
    detectedText,
    before: String(snapshot?.before || target.before || ''),
    after: String(snapshot?.after || target.after || ''),
    comment: target.comment || null,
    revisionState: target.revisionState || 'none',
    score: target.score ?? null,
    sourceExcerpt: detectedText,
    cached: true,
    ...getDocxStructureFields(structureSource),
    ...buildDocxContextActionFields({
      filePath: params.filePath,
      runtimeSelectionId: getDocxTargetRuntimeSelectionId(target),
      source: structureSource,
      targetId: target.id,
      text
    }),
    instruction: buildDocxStructureInstruction(structureSource, true)
  }
}

function getDocxTargetRuntimeSelectionId(target?: WritingDocxReviewTarget): string {
  const candidates = [
    target?.anchor?.runtimeSelectionId,
    target?.selectionSnapshot?.anchor?.runtimeSelectionId,
    target?.metadata?.runtimeSelectionId,
    target?.metadata?.selectionAnchorId
  ]
  return candidates.map((item) => String(item || '').trim()).find(Boolean) || ''
}

function isDocxSelectionSnapshotCompatibleWithTarget(
  snapshot: WritingDocxReviewTarget['selectionSnapshot'] | undefined,
  target: WritingDocxReviewTarget | undefined
): boolean {
  if (!snapshot?.text?.trim()) return false
  if (!target) return true
  const targetText = String(target.text || '').trim()
  const sourceExcerpt = String(target.sourceExcerpt || '').trim()
  const rewriteText = typeof target.metadata?.rewriteText === 'string' ? target.metadata.rewriteText.trim() : ''
  if (!targetText && !sourceExcerpt && !rewriteText) return true
  return (
    areDocxComparableTextsCompatible(snapshot.text, targetText) ||
    areDocxComparableTextsCompatible(snapshot.text, sourceExcerpt) ||
    areDocxComparableTextsCompatible(snapshot.text, rewriteText)
  )
}

function normalizeDocxTextRuntimeSelectionId(value: unknown): string {
  const normalized = String(value || '').trim()
  return /^rsel-[a-z0-9-]+$/i.test(normalized) ? normalized : ''
}

function normalizeDocxInsertSearchText(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[，。！？；：,.!?;:、"'“”‘’()[\]{}<>《》【】_-]+/g, '')
    .trim()
}

function escapeDocxRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function getDocxLineRanges(plainText: string): Array<{ end: number; start: number; text: string }> {
  const lines: Array<{ end: number; start: number; text: string }> = []
  const pattern = /[^\r\n]+/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(plainText))) {
    lines.push({ start: match.index, end: match.index + match[0].length, text: match[0] })
  }
  return lines
}

function getPreviousNonEmptyDocxLine(
  lines: Array<{ end: number; start: number; text: string }>,
  lineIndex: number
): { end: number; start: number; text: string } | null {
  for (let index = lineIndex - 1; index >= 0; index -= 1) {
    const line = lines[index]
    if (line?.text.trim()) return line
  }
  return null
}

function trimDocxLineRange(line: { end: number; start: number; text: string }): {
  end: number
  start: number
  text: string
} {
  const leftTrimmed = line.text.match(/^\s*/)?.[0].length || 0
  const rightTrimmed = line.text.match(/\s*$/)?.[0].length || 0
  const start = line.start + leftTrimmed
  const end = Math.max(start, line.end - rightTrimmed)
  return { start, end, text: line.text.slice(leftTrimmed, line.text.length - rightTrimmed).trim() }
}

function parseDocxFigureNumber(value: unknown): string {
  const text = String(value || '')
  const match = text.match(/(?:图|figure|fig\.?)\s*([0-9]+(?:[.-][0-9]+)*)/i)
  return String(match?.[1] || '')
    .replace(/-/g, '.')
    .trim()
}

function parseDocxFigureLabel(value: unknown): string {
  const text = String(value || '').trim()
  const match = text.match(
    /(?:图\s*[0-9]+(?:[.-][0-9]+)*|figure\s*[0-9]+(?:[.-][0-9]+)*|fig\.?\s*[0-9]+(?:[.-][0-9]+)*)/i
  )
  return String(match?.[0] || '')
    .replace(/-/g, '.')
    .replace(/\s+/g, '')
    .trim()
}

function compactDocxStringList(values: unknown[]): string[] {
  return values.map((value) => String(value || '').trim()).filter((value) => Boolean(value))
}

function buildDocxFigureLabelVariants(labelOrNumber: string): string[] {
  const figureNumber =
    parseDocxFigureNumber(labelOrNumber) || String(labelOrNumber || '').replace(/^(图|figure|fig\.?)/i, '')
  const normalizedNumber = figureNumber.replace(/-/g, '.').trim()
  if (!normalizedNumber) return []
  return Array.from(
    new Set([
      `图${normalizedNumber}`,
      `图 ${normalizedNumber}`,
      `Figure ${normalizedNumber}`,
      `Fig. ${normalizedNumber}`,
      `Fig ${normalizedNumber}`
    ])
  )
}

function parseDocxImageInsertHints(args: Record<string, any>): {
  figureLabel: string
  figureNumber: string
  nearText: string
  previousFigureLabel: string
  query: string
  section: string
  title: string
} {
  const query = [
    args.query,
    args.prompt,
    args.userRequest,
    args.description,
    args.itemName,
    args.itemDescription,
    args.paperSlot,
    args.paper_slot,
    args.figureTitle,
    args.caption,
    args.title,
    args.figureLabel,
    args.insertAfter,
    args.afterFigureLabel,
    args.previousFigureLabel,
    args.insertBefore,
    args.beforeFigureLabel,
    args.nextFigureLabel,
    args.nearText,
    args.section
  ]
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .join('\n')
  const figureLabel =
    parseDocxFigureLabel(args.figureLabel) || parseDocxFigureLabel(args.caption) || parseDocxFigureLabel(query)
  const figureNumber = parseDocxFigureNumber(figureLabel) || parseDocxFigureNumber(query)
  const title = String(args.title || args.figureTitle || args.caption || args.itemName || args.description || '')
    .replace(figureLabel ? new RegExp(escapeDocxRegExp(figureLabel), 'i') : /$a/, '')
    .replace(/^(图|figure|fig\.?)\s*[0-9]+(?:[.-][0-9]+)*/i, '')
    .trim()
  return {
    figureLabel,
    figureNumber,
    nearText: String(args.nearText || args.anchorText || '').trim(),
    previousFigureLabel: parseDocxFigureLabel(args.previousFigureLabel || args.afterFigureLabel || args.insertAfter),
    query,
    section: String(args.section || args.chapter || args.paperSection || '').trim(),
    title
  }
}

type DocxImageInsertPositionCandidate = {
  confidence: number
  insertPlacement: 'after' | 'before'
  matchReason: string
  range: { end: number; start: number }
  text: string
}

function addDocxImageInsertCandidate(
  candidates: DocxImageInsertPositionCandidate[],
  candidate: DocxImageInsertPositionCandidate
): void {
  if (!candidate.text.trim() || candidate.range.end <= candidate.range.start) return
  const key = `${candidate.range.start}:${candidate.range.end}`
  if (candidates.some((item) => `${item.range.start}:${item.range.end}` === key)) return
  candidates.push(candidate)
}

function buildDocxImageInsertCandidateFromLine(
  lines: Array<{ end: number; start: number; text: string }>,
  lineIndex: number,
  confidence: number,
  matchReason: string,
  options?: { preferBeforeMatchedLine?: boolean }
): DocxImageInsertPositionCandidate | null {
  const matchedLine = lines[lineIndex]
  if (!matchedLine) return null
  const anchorLine = options?.preferBeforeMatchedLine
    ? getPreviousNonEmptyDocxLine(lines, lineIndex) || matchedLine
    : matchedLine
  const trimmed = trimDocxLineRange(anchorLine)
  if (!trimmed.text) return null
  return {
    confidence,
    insertPlacement: anchorLine === matchedLine && options?.preferBeforeMatchedLine ? 'before' : 'after',
    matchReason,
    range: { start: trimmed.start, end: trimmed.end },
    text: trimmed.text
  }
}

function parseDocxRelativeFigureLabels(value: unknown): {
  afterLabels: string[]
  beforeLabels: string[]
} {
  const text = String(value || '')
  const afterLabels: string[] = []
  const beforeLabels: string[] = []
  const pushLabel = (labels: string[], rawLabel: string) => {
    const normalized = parseDocxFigureLabel(rawLabel)
    if (normalized && !labels.includes(normalized)) labels.push(normalized)
  }

  for (const match of text.matchAll(
    /(?:在|于)\s*((?:图|figure|fig\.?)\s*[0-9]+(?:[.-][0-9]+)*)\s*(?:之后|以后|后面|后|下方|下面)/gi
  )) {
    pushLabel(afterLabels, match[1])
  }
  for (const match of text.matchAll(/(?:after|following)\s*((?:figure|fig\.?|图)\s*[0-9]+(?:[.-][0-9]+)*)/gi)) {
    pushLabel(afterLabels, match[1])
  }
  for (const match of text.matchAll(
    /((?:图|figure|fig\.?)\s*[0-9]+(?:[.-][0-9]+)*)\s*(?:之后|以后|后面|后|下方|下面)/gi
  )) {
    pushLabel(afterLabels, match[1])
  }

  for (const match of text.matchAll(
    /(?:在|于)\s*((?:图|figure|fig\.?)\s*[0-9]+(?:[.-][0-9]+)*)\s*(?:之前|以前|前面|前|上方|上面)/gi
  )) {
    pushLabel(beforeLabels, match[1])
  }
  for (const match of text.matchAll(/(?:before|above)\s*((?:figure|fig\.?|图)\s*[0-9]+(?:[.-][0-9]+)*)/gi)) {
    pushLabel(beforeLabels, match[1])
  }
  for (const match of text.matchAll(
    /((?:图|figure|fig\.?)\s*[0-9]+(?:[.-][0-9]+)*)\s*(?:之前|以前|前面|前|上方|上面)/gi
  )) {
    pushLabel(beforeLabels, match[1])
  }

  return { afterLabels, beforeLabels }
}

function addDocxImageInsertCandidatesForLabels(params: {
  candidates: DocxImageInsertPositionCandidate[]
  confidence: number
  insertPlacement: 'after' | 'before'
  labels: string[]
  lines: Array<{ end: number; start: number; text: string }>
  matchReason: string
}): void {
  const normalizedLabels = Array.from(
    new Set(
      params.labels
        .flatMap((label) => buildDocxFigureLabelVariants(label))
        .map(normalizeDocxInsertSearchText)
        .filter(Boolean)
    )
  )
  if (!normalizedLabels.length) return
  params.lines.forEach((line, index) => {
    const normalizedLine = normalizeDocxInsertSearchText(line.text)
    if (!normalizedLabels.some((label) => normalizedLine.includes(label))) return
    const startsWithLabel = normalizedLabels.some((label) => normalizedLine.startsWith(label))
    const candidate = buildDocxImageInsertCandidateFromLine(
      params.lines,
      index,
      Math.max(0.55, params.confidence - (startsWithLabel ? 0 : 0.06)),
      params.matchReason,
      { preferBeforeMatchedLine: params.insertPlacement === 'before' }
    )
    if (candidate) addDocxImageInsertCandidate(params.candidates, candidate)
  })
}

function buildDocxImageInsertPositionCandidates(
  plainText: string,
  args: Record<string, any>
): DocxImageInsertPositionCandidate[] {
  const hints = parseDocxImageInsertHints(args)
  const candidates: DocxImageInsertPositionCandidate[] = []
  const lines = getDocxLineRanges(plainText)
  const normalizedTitle = normalizeDocxInsertSearchText(hints.title)
  const normalizedNearText = normalizeDocxInsertSearchText(hints.nearText)
  const normalizedSection = normalizeDocxInsertSearchText(hints.section)
  const labelVariants = buildDocxFigureLabelVariants(hints.figureLabel || hints.figureNumber)
  const normalizedLabels = labelVariants.map(normalizeDocxInsertSearchText).filter(Boolean)
  const relativeLabels = parseDocxRelativeFigureLabels(hints.query)

  addDocxImageInsertCandidatesForLabels({
    candidates,
    confidence: 0.93,
    insertPlacement: 'after',
    labels: compactDocxStringList([
      ...relativeLabels.afterLabels,
      parseDocxFigureLabel(args.insertAfter),
      parseDocxFigureLabel(args.afterFigureLabel),
      hints.previousFigureLabel
    ]),
    lines,
    matchReason: 'explicit after-figure match'
  })
  addDocxImageInsertCandidatesForLabels({
    candidates,
    confidence: 0.91,
    insertPlacement: 'before',
    labels: compactDocxStringList([
      ...relativeLabels.beforeLabels,
      parseDocxFigureLabel(args.insertBefore),
      parseDocxFigureLabel(args.beforeFigureLabel),
      parseDocxFigureLabel(args.nextFigureLabel)
    ]),
    lines,
    matchReason: 'explicit before-figure match'
  })

  if (normalizedNearText) {
    lines.forEach((line, index) => {
      const normalizedLine = normalizeDocxInsertSearchText(line.text)
      if (!normalizedLine.includes(normalizedNearText)) return
      const candidate = buildDocxImageInsertCandidateFromLine(lines, index, 0.96, 'nearText exact match')
      if (candidate) addDocxImageInsertCandidate(candidates, candidate)
    })
  }

  lines.forEach((line, index) => {
    const normalizedLine = normalizeDocxInsertSearchText(line.text)
    if (!normalizedLine) return
    const hasLabel = normalizedLabels.some((label) => normalizedLine.includes(label))
    const hasTitle = normalizedTitle && normalizedLine.includes(normalizedTitle)
    if (hasLabel && hasTitle) {
      const candidate = buildDocxImageInsertCandidateFromLine(lines, index, 0.95, 'figure label and title match')
      if (candidate) addDocxImageInsertCandidate(candidates, candidate)
    } else if (hasLabel) {
      const candidate = buildDocxImageInsertCandidateFromLine(lines, index, 0.9, 'figure label match')
      if (candidate) addDocxImageInsertCandidate(candidates, candidate)
    } else if (hasTitle && normalizedTitle.length >= 4) {
      const candidate = buildDocxImageInsertCandidateFromLine(lines, index, 0.76, 'title match')
      if (candidate) addDocxImageInsertCandidate(candidates, candidate)
    } else if (normalizedSection && normalizedLine.includes(normalizedSection)) {
      const candidate = buildDocxImageInsertCandidateFromLine(lines, index, 0.58, 'section match')
      if (candidate) addDocxImageInsertCandidate(candidates, candidate)
    }
  })

  if (hints.figureNumber && !candidates.some((candidate) => candidate.confidence >= 0.8)) {
    const parts = hints.figureNumber.split('.').map((part) => Number(part))
    if (parts.length >= 2 && parts.every(Number.isFinite)) {
      const last = parts[parts.length - 1]
      const previousNumber = [...parts.slice(0, -1), last - 1].join('.')
      const nextNumber = [...parts.slice(0, -1), last + 1].join('.')
      const previousLabels = buildDocxFigureLabelVariants(previousNumber).map(normalizeDocxInsertSearchText)
      const nextLabels = buildDocxFigureLabelVariants(nextNumber).map(normalizeDocxInsertSearchText)
      lines.forEach((line, index) => {
        const normalizedLine = normalizeDocxInsertSearchText(line.text)
        if (previousLabels.some((label) => normalizedLine.includes(label))) {
          const startsWithPreviousLabel = previousLabels.some((label) => normalizedLine.startsWith(label))
          const candidate = buildDocxImageInsertCandidateFromLine(
            lines,
            index,
            startsWithPreviousLabel ? 0.84 : 0.76,
            'previous figure label match'
          )
          if (candidate) addDocxImageInsertCandidate(candidates, candidate)
        }
        if (nextLabels.some((label) => normalizedLine.includes(label))) {
          const startsWithNextLabel = nextLabels.some((label) => normalizedLine.startsWith(label))
          const candidate = buildDocxImageInsertCandidateFromLine(
            lines,
            index,
            startsWithNextLabel ? 0.82 : 0.74,
            'next figure label match',
            {
              preferBeforeMatchedLine: true
            }
          )
          if (candidate) addDocxImageInsertCandidate(candidates, candidate)
        }
      })
    }
  }

  const queryTerms = parseStringListArg(
    hints.query
      .replace(/(?:图|figure|fig\.?)\s*[0-9]+(?:[.-][0-9]+)*/gi, ' ')
      .split(/[\s,，。；;：:、]+/)
      .filter((item) => normalizeDocxInsertSearchText(item).length >= 2)
  )
  if (queryTerms.length >= 2 && !candidates.some((candidate) => candidate.confidence >= 0.75)) {
    lines.forEach((line, index) => {
      const normalizedLine = normalizeDocxInsertSearchText(line.text)
      const hitCount = queryTerms.filter((term) => normalizedLine.includes(normalizeDocxInsertSearchText(term))).length
      if (hitCount >= Math.min(3, queryTerms.length)) {
        const candidate = buildDocxImageInsertCandidateFromLine(
          lines,
          index,
          Math.min(0.72, 0.48 + hitCount * 0.08),
          'query terms match'
        )
        if (candidate) addDocxImageInsertCandidate(candidates, candidate)
      }
    })
  }

  return candidates.sort((left, right) => right.confidence - left.confidence || left.range.start - right.range.start)
}

type DocxStructureCaption = {
  kind: 'figure' | 'table'
  label: string
  lineIndex: number
  range: { end: number; start: number }
  text: string
  title: string
}

type DocxStructureHeading = {
  level: number
  lineIndex: number
  marker: string
  range: { end: number; start: number }
  text: string
}

function detectDocxStructureCaption(
  line: { end: number; start: number; text: string },
  lineIndex: number
): DocxStructureCaption | null {
  const text = line.text.trim()
  if (!text || text.length > 260) return null
  const match =
    text.match(/^(图|表)\s*([0-9]+(?:[.-][0-9]+)*)(?:[\s:：．.、-]+)?([\s\S]{0,180})$/i) ||
    text.match(/^(Figure|Fig\.?|Table)\s*([0-9]+(?:[.-][0-9]+)*)(?:[\s:：．.、-]+)?([\s\S]{0,180})$/i)
  if (!match) return null
  const prefix = String(match[1] || '')
  const number = String(match[2] || '').replace(/-/g, '.')
  const title = String(match[3] || '').trim()
  const kind = /^(表|table)$/i.test(prefix) ? 'table' : 'figure'
  const label = /^[\u4e00-\u9fff]+$/.test(prefix)
    ? `${prefix}${number}`
    : `${kind === 'table' ? 'Table' : /^fig/i.test(prefix) ? 'Fig.' : 'Figure'} ${number}`
  const trimmed = trimDocxLineRange(line)
  return {
    kind,
    label,
    lineIndex,
    range: { start: trimmed.start, end: trimmed.end },
    text: compactToolText(trimmed.text, 240),
    title: compactToolText(title, 180)
  }
}

function detectDocxStructureHeading(
  line: { end: number; start: number; text: string },
  lineIndex: number
): DocxStructureHeading | null {
  const text = line.text.trim()
  if (!text || text.length > 180 || detectDocxStructureCaption(line, lineIndex)) return null
  const headingMatch =
    text.match(/^(第[一二三四五六七八九十百千万0-9]+[章节篇])\s*([\s\S]{0,140})$/) ||
    text.match(/^([0-9]+(?:\.[0-9]+){0,4})[.．、]?\s+([\s\S]{1,140})$/) ||
    text.match(/^([一二三四五六七八九十]+[、.．])\s*([\s\S]{1,140})$/)
  if (!headingMatch) return null
  if (text.length > 60 && /[。！？.!?]\s*$/.test(text)) return null
  const marker = String(headingMatch[1] || '').trim()
  const markerNumber = marker.match(/[0-9]+(?:\.[0-9]+)*/)
  const level = marker.startsWith('第')
    ? marker.includes('章')
      ? 1
      : 2
    : markerNumber
      ? Math.min(6, markerNumber[0].split('.').length)
      : 2
  const trimmed = trimDocxLineRange(line)
  return {
    level,
    lineIndex,
    marker,
    range: { start: trimmed.start, end: trimmed.end },
    text: compactToolText(trimmed.text, 180)
  }
}

function findDocxLineIndexForRange(
  lines: Array<{ end: number; start: number; text: string }>,
  range: { end: number; start: number }
): number {
  return lines.findIndex((line) => range.start >= line.start && range.start <= line.end)
}

function buildDocxStructureSnippets(params: {
  candidates: DocxImageInsertPositionCandidate[]
  lines: Array<{ end: number; start: number; text: string }>
  query: string
}): Array<{ lineIndex: number; range: { end: number; start: number }; text: string }> {
  const lineIndexes = new Set<number>()
  for (const candidate of params.candidates.slice(0, 8)) {
    const lineIndex = findDocxLineIndexForRange(params.lines, candidate.range)
    if (lineIndex >= 0) {
      for (let offset = -1; offset <= 1; offset += 1) {
        const nextIndex = lineIndex + offset
        if (nextIndex >= 0 && nextIndex < params.lines.length) lineIndexes.add(nextIndex)
      }
    }
  }

  const queryTerms = parseStringListArg(
    params.query
      .replace(/(?:图|表|figure|fig\.?|table)\s*[0-9]+(?:[.-][0-9]+)*/gi, ' ')
      .split(/[\s,，。；;：:、]+/)
      .filter((item) => normalizeDocxInsertSearchText(item).length >= 3)
  )
  if (queryTerms.length) {
    params.lines.forEach((line, index) => {
      if (lineIndexes.size >= 30) return
      const normalizedLine = normalizeDocxInsertSearchText(line.text)
      const hit = queryTerms.some((term) => normalizedLine.includes(normalizeDocxInsertSearchText(term)))
      if (hit) lineIndexes.add(index)
    })
  }

  return Array.from(lineIndexes)
    .sort((left, right) => left - right)
    .slice(0, 30)
    .map((lineIndex) => {
      const line = params.lines[lineIndex]
      const trimmed = trimDocxLineRange(line)
      return {
        lineIndex,
        range: { start: trimmed.start, end: trimmed.end },
        text: compactToolText(trimmed.text, 260)
      }
    })
    .filter((item) => item.text)
}

function buildDocxStructureSummary(
  plainText: string,
  args: Record<string, any>
): {
  candidates: DocxImageInsertPositionCandidate[]
  figures: DocxStructureCaption[]
  headings: DocxStructureHeading[]
  lineCount: number
  plainTextLength: number
  snippets: Array<{ lineIndex: number; range: { end: number; start: number }; text: string }>
  tables: DocxStructureCaption[]
} {
  const lines = getDocxLineRanges(plainText)
  const headings: DocxStructureHeading[] = []
  const figures: DocxStructureCaption[] = []
  const tables: DocxStructureCaption[] = []
  lines.forEach((line, lineIndex) => {
    const caption = detectDocxStructureCaption(line, lineIndex)
    if (caption?.kind === 'figure') figures.push(caption)
    if (caption?.kind === 'table') tables.push(caption)
    const heading = detectDocxStructureHeading(line, lineIndex)
    if (heading) headings.push(heading)
  })
  const candidates = buildDocxImageInsertPositionCandidates(plainText, args)
  return {
    candidates,
    figures,
    headings,
    lineCount: lines.length,
    plainTextLength: plainText.length,
    snippets: buildDocxStructureSnippets({ candidates, lines, query: parseDocxImageInsertHints(args).query }),
    tables
  }
}

function collectDocxImageHintStrings(value: unknown, output: string[], depth = 0): void {
  if (output.length >= 48 || depth > 4 || value === undefined || value === null) return
  if (typeof value === 'string') {
    const text = value.trim()
    if (text && !/^data:image\//i.test(text) && !/^[A-Za-z0-9+/=]{500,}$/.test(text)) {
      output.push(text.slice(0, 1600))
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 12)) collectDocxImageHintStrings(item, output, depth + 1)
    return
  }
  if (typeof value !== 'object') return
  const record = value as Record<string, unknown>
  const preferredKeys = [
    'paper_slot',
    'paperSlot',
    'figureLabel',
    'figure_label',
    'figureTitle',
    'title',
    'caption',
    'name',
    'description',
    'prompt',
    'finalPrompt',
    'compiledPrompt',
    'imagePrompt',
    'promptText',
    'figure_thesis',
    'finalFigureBrief',
    'promptPlan'
  ]
  for (const key of preferredKeys) {
    if (key in record) collectDocxImageHintStrings(record[key], output, depth + 1)
  }
}

function getDatahubImageGenerationPaths(imagePath: string): {
  itemId: string
  metadataPath: string
  promptPath: string
} | null {
  const normalized = String(imagePath || '')
    .trim()
    .replace(/\\/g, '/')
  const match = normalized.match(/^(.*\/datahub\/([^/]+)\/image-generations\/[^/]+)\/[^/]+$/i)
  if (!match) return null
  const versionDir = match[1]
  const itemId = match[2]
  return {
    itemId,
    metadataPath: `${versionDir}/metadata.json`,
    promptPath: `${versionDir}/prompt.json`
  }
}

function parseDocxImageHintJson(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function readJsonTextRecord(filePath: string): Promise<Record<string, unknown> | null> {
  if (!filePath) return null
  const text = await window.api.fs.readText(filePath).catch(() => '')
  if (!text.trim()) return null
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function buildDocxImageInsertArgsWithAssetHints(args: Record<string, any>): Promise<Record<string, any>> {
  const imagePath = String(args.imagePath || args.path || '').trim()
  if (!imagePath) return args
  const paths = getDatahubImageGenerationPaths(imagePath)
  if (!paths) return args

  const hintStrings: string[] = []
  const item = await db.datahub_items.get(paths.itemId).catch(() => null)
  if (item) {
    collectDocxImageHintStrings(
      {
        name: item.name,
        description: item.description,
        aiConfigJson: parseDocxImageHintJson(item.aiConfigJson)
      },
      hintStrings
    )
  }
  collectDocxImageHintStrings(await readJsonTextRecord(paths.promptPath), hintStrings)
  collectDocxImageHintStrings(await readJsonTextRecord(paths.metadataPath), hintStrings)

  const assetHintText = Array.from(new Set(hintStrings.map((item) => item.trim()).filter(Boolean))).join('\n')
  if (!assetHintText) return args
  return {
    ...args,
    itemDescription: args.itemDescription || item?.description || undefined,
    itemName: args.itemName || item?.name || undefined,
    query: [args.query, args.userRequest, args.prompt, assetHintText]
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .join('\n')
  }
}

async function resolveDocxImageInsertPosition(params: {
  args: Record<string, any>
  filePath: string
  session: WordDocxEditorSessionApi
}): Promise<{
  candidate?: DocxImageInsertPositionCandidate
  candidates: DocxImageInsertPositionCandidate[]
  target?: WritingDocxReviewTarget | null
}> {
  const plainText = await params.session.getPlainText()
  const candidates = buildDocxImageInsertPositionCandidates(plainText, params.args)
  const candidate = candidates.find((item) => item.confidence >= 0.55)
  if (!candidate) return { candidates }
  const target = await params.session.createTargetFromRange('polish', candidate.range, {
    comment: '插图位置',
    insertPlacement: candidate.insertPlacement,
    matchReason: candidate.matchReason,
    origin: 'image-insert-position-resolver',
    source: 'image-insert-position-resolver'
  })
  return { candidate, candidates, target }
}

function isLikelyFakeRuntimeSelectionId(value: string): boolean {
  return /^rsel-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function normalizeDocxProposalReplacement(replacementText: string, sourceText?: string): string {
  const replacement = replacementText.trim()
  const source = String(sourceText || '').trim()
  if (!replacement || !source) return replacement
  if (replacement === source) return replacement

  const sourceIndex = replacement.indexOf(source)
  if (sourceIndex > 0) {
    const beforeSource = replacement.slice(0, sourceIndex).trim()
    const afterSource = replacement.slice(sourceIndex + source.length).trim()
    if (beforeSource.length >= Math.max(12, source.length * 0.25) && afterSource.length <= 2) {
      return beforeSource
    }
  }

  const normalizedSource = source.replace(/\s+/g, '')
  const normalizedReplacement = replacement.replace(/\s+/g, '')
  if (normalizedReplacement.endsWith(normalizedSource)) {
    const approximateTailStart = Math.max(0, replacement.length - source.length - 20)
    const sourceTailIndex = replacement.indexOf(source.slice(0, Math.min(24, source.length)), approximateTailStart)
    if (sourceTailIndex > 0) {
      const beforeSource = replacement.slice(0, sourceTailIndex).trim()
      if (beforeSource.length >= Math.max(12, source.length * 0.25)) return beforeSource
    }
  }

  return replacement
}

async function chooseCurrentDocxTarget(
  session: WordDocxEditorSessionApi,
  preferredKinds: WritingDocxReviewKind[]
): Promise<WritingDocxReviewTarget | undefined> {
  const targets = await listAllDocxTargets(session)
  // 排除已生成候选批注（pending）或已定稿的目标，避免同一目标被反复重选 → 重复改写 → 工具拒绝 → 重读的死循环。
  const openTargets = targets.filter(isDocxTargetUnprocessed)
  const preferredOpenTargets = preferredKinds.length
    ? openTargets.filter((target) => preferredKinds.includes(target.kind))
    : openTargets
  return preferredOpenTargets[0] || openTargets[0]
}

function buildDocxTargetToolSummary(target: WritingDocxReviewTarget): Record<string, unknown> {
  return {
    id: target.id,
    kind: target.kind,
    status: target.status,
    range: target.range || null,
    score: target.score ?? null,
    riskLevel: target.riskLevel || null,
    revisionState: target.revisionState || 'none',
    previewState: target.previewState || 'none',
    text: compactToolText(target.text || target.sourceExcerpt || '', 260),
    ...getDocxStructureFields(getDocxStructureGuardSource(target.selectionSnapshot)),
    ...buildDocxContextActionFields({
      filePath: target.filePath,
      runtimeSelectionId: getDocxTargetRuntimeSelectionId(target),
      source: getDocxStructureGuardSource(target.selectionSnapshot),
      targetId: target.id,
      text: target.selectionSnapshot?.text || target.text || target.sourceExcerpt || ''
    })
  }
}

async function readEIPaperDocumentForTool(
  filePathArg: unknown
): Promise<{ document: EIPaperDocument; filePath: string }> {
  const filePath = String(filePathArg || '').trim()
  if (!filePath) {
    throw new Error('filePath 不能为空')
  }
  const content = await window.api.file.readExternal(filePath, true)
  return {
    document: parseEIPaperDocument(content, filePath),
    filePath
  }
}

const eipaperToolWriteChains = new Map<string, Promise<void>>()

async function writeEIPaperDocumentForTool(filePath: string, document: EIPaperDocument, targetId?: string) {
  await window.api.file.write(filePath, serializeEIPaperDocument(document))
  if (targetId) {
    const detail: EIPaperProposalSavedEventDetail = {
      document,
      filePath,
      targetId
    }
    window.dispatchEvent(new CustomEvent(EIPAPER_PROPOSAL_EVENT, { detail }))
  }
}

async function mutateEIPaperDocumentForTool<T>(
  filePathArg: unknown,
  mutator: (
    document: EIPaperDocument,
    filePath: string
  ) => Promise<{
    document: EIPaperDocument
    result: T
    targetId?: string
  }>
): Promise<T> {
  const queueKey = String(filePathArg || '').trim()
  if (!queueKey) {
    throw new Error('filePath 不能为空')
  }

  const previous = eipaperToolWriteChains.get(queueKey) || Promise.resolve()
  let result: T | undefined

  const run = previous
    .catch(() => undefined)
    .then(async () => {
      const { document, filePath } = await readEIPaperDocumentForTool(queueKey)
      const mutation = await mutator(document, filePath)
      await writeEIPaperDocumentForTool(filePath, mutation.document, mutation.targetId)
      result = mutation.result
    })
  const chain = run.then(
    () => undefined,
    () => undefined
  )
  eipaperToolWriteChains.set(queueKey, chain)
  void chain.finally(() => {
    if (eipaperToolWriteChains.get(queueKey) === chain) {
      eipaperToolWriteChains.delete(queueKey)
    }
  })

  await run
  return result as T
}

function normalizeJournalRecommendationEvidence(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const normalized = value.map((item) => String(item || '').trim()).filter(Boolean)
    return normalized.length > 0 ? normalized : undefined
  }

  if (typeof value === 'string') {
    const normalized = value.trim()
    return normalized ? [normalized] : undefined
  }

  return undefined
}

function normalizeJournalRecommendationFitScore(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }

  return null
}

function normalizeJournalOfficialLinkUrl(value: unknown): string | null {
  const url = String(value || '').trim()
  if (!url) {
    return null
  }

  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
  } catch {
    return null
  }

  return url
}

function normalizeJournalOfficialLinks(value: unknown): JournalOfficialLink[] | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  const source = value as Record<string, unknown>
  const links: JournalOfficialLink[] = []
  const seen = new Set<string>()
  const addLink = (label: string, rawUrl: unknown) => {
    const url = normalizeJournalOfficialLinkUrl(rawUrl)
    if (!url) {
      return
    }

    const key = url.toLowerCase()
    if (seen.has(key)) {
      return
    }

    seen.add(key)
    links.push({ label, url })
  }

  if (Array.isArray(source.officialLinks)) {
    source.officialLinks.forEach((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return
      }
      const link = item as Record<string, unknown>
      const label =
        typeof link.label === 'string' && link.label.trim() ? link.label.trim() : index === 0 ? '官网' : '官网候选'
      addLink(label, link.url)
    })
  }

  addLink('官网', source.officialUrl)
  addLink('官网', source.website)
  addLink('官网', source.homepage)
  addLink('投稿入口', source.submissionUrl)
  addLink('作者指南', source.authorGuidelinesUrl)

  return links.length > 0 ? links : undefined
}

function normalizeJournalSmartMatchItems(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => normalizeJournalSmartMatchItems(item))
  }

  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      return []
    }

    const parsed = parseJsonPayload<unknown>(trimmed)
    if (parsed && (typeof parsed === 'object' || Array.isArray(parsed))) {
      return normalizeJournalSmartMatchItems(parsed)
    }

    return [trimmed]
  }

  if (value && typeof value === 'object') {
    return [value]
  }

  return []
}

function isJournalRecordLike(value: unknown): value is JournalRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    record.id.trim().length > 0 &&
    typeof record.journalId === 'string' &&
    record.journalId.trim().length > 0 &&
    typeof record.journal === 'string' &&
    record.journal.trim().length > 0
  )
}

function getJournalSmartMatchRecordId(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || null
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  const record = value as Record<string, unknown>
  const journalId = String(record.journalId || record.id || '').trim()
  return journalId || null
}

function mergeJournalRecordsById(records: JournalRecord[]): JournalRecord[] {
  const byKey = new Map<string, JournalRecord>()

  for (const record of records) {
    const key = String(record.journalId || record.id || record.journal || '')
      .trim()
      .toLowerCase()
    if (!key) {
      continue
    }

    byKey.set(key, record)
  }

  return [...byKey.values()]
}

function formatJournalOfficialLinksMarkdown(records: JournalRecord[]): string {
  const lines = records
    .map((record) => {
      const links = Array.isArray(record.officialLinks) ? record.officialLinks : []
      const markdownLinks = links.filter((link) => link.url).map((link) => `[${link.label || '官网'}](${link.url})`)
      return markdownLinks.length > 0 ? `- ${record.journal}: ${markdownLinks.join(' / ')}` : ''
    })
    .filter(Boolean)

  return lines.join('\n')
}

function normalizeJournalRecommendationCandidateInput(value: unknown): JournalRecommendationCandidate | null {
  if (typeof value === 'string') {
    const journal = value.trim()
    return journal ? { journal } : null
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  const record = value as Record<string, unknown>
  const journal = String(record.journal || record.title || record.name || '').trim()
  if (!journal) {
    return null
  }

  const reason =
    typeof record.reason === 'string'
      ? record.reason.trim()
      : typeof record.recommendationReason === 'string'
        ? record.recommendationReason.trim()
        : undefined
  const difficulty =
    typeof record.difficulty === 'string'
      ? record.difficulty.trim()
      : typeof record.recommendationDifficulty === 'string'
        ? record.recommendationDifficulty.trim()
        : undefined

  return {
    journal,
    reason: reason || undefined,
    difficulty: difficulty || undefined,
    fitScore: normalizeJournalRecommendationFitScore(record.fitScore ?? record.score ?? record.recommendationScore),
    evidence: normalizeJournalRecommendationEvidence(record.evidence ?? record.recommendationEvidence),
    officialLinks: normalizeJournalOfficialLinks(record),
    officialUrl: typeof record.officialUrl === 'string' ? record.officialUrl.trim() || undefined : undefined,
    website: typeof record.website === 'string' ? record.website.trim() || undefined : undefined,
    homepage: typeof record.homepage === 'string' ? record.homepage.trim() || undefined : undefined,
    submissionUrl: typeof record.submissionUrl === 'string' ? record.submissionUrl.trim() || undefined : undefined,
    authorGuidelinesUrl:
      typeof record.authorGuidelinesUrl === 'string' ? record.authorGuidelinesUrl.trim() || undefined : undefined
  }
}

function applyJournalRecommendationFields(record: JournalRecord, value: unknown): JournalRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return record
  }

  const source = value as Record<string, unknown>
  const reason =
    typeof source.recommendationReason === 'string'
      ? source.recommendationReason.trim()
      : typeof source.reason === 'string'
        ? source.reason.trim()
        : undefined
  const difficulty =
    typeof source.recommendationDifficulty === 'string'
      ? source.recommendationDifficulty.trim()
      : typeof source.difficulty === 'string'
        ? source.difficulty.trim()
        : undefined
  const fitScore = normalizeJournalRecommendationFitScore(source.recommendationScore ?? source.fitScore ?? source.score)
  const evidence = normalizeJournalRecommendationEvidence(source.recommendationEvidence ?? source.evidence)
  const officialLinks = normalizeJournalOfficialLinks(source)

  return {
    ...record,
    recommendationReason: reason || record.recommendationReason,
    recommendationDifficulty: difficulty || record.recommendationDifficulty,
    recommendationScore: fitScore ?? record.recommendationScore,
    recommendationEvidence: evidence || record.recommendationEvidence,
    officialLinks: officialLinks || record.officialLinks
  }
}

function normalizeReferenceDiscoverSyncEntry(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    const title = value.trim()
    return title ? { title } : null
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }

  return null
}

function normalizeReferenceDiscoverSyncInput(value: unknown): {
  query?: string
  results: Record<string, unknown>[]
} {
  const payload =
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

  if (Array.isArray(value)) {
    return {
      results: value
        .map(normalizeReferenceDiscoverSyncEntry)
        .filter((item): item is Record<string, unknown> => Boolean(item))
    }
  }

  if (payload) {
    const nestedResults = Array.isArray(payload.results)
      ? payload.results
      : Array.isArray(payload.items)
        ? payload.items
        : Array.isArray(payload.candidates)
          ? payload.candidates
          : Array.isArray(payload.papers)
            ? payload.papers
            : typeof payload.title === 'string' || typeof payload.name === 'string'
              ? [payload]
              : []

    return {
      query:
        typeof payload.query === 'string'
          ? payload.query
          : typeof payload.searchQuery === 'string'
            ? payload.searchQuery
            : undefined,
      results: nestedResults
        .map(normalizeReferenceDiscoverSyncEntry)
        .filter((item): item is Record<string, unknown> => Boolean(item))
    }
  }

  return { results: [] }
}

function unwrapMarkdownCodeFence(value?: string | null) {
  const trimmed = String(value || '').trim()
  const match = trimmed.match(/^```(?:[\w.+-]+)?\s*([\s\S]*?)```$/)
  return (match?.[1] || trimmed).trim()
}

function sanitizeGeneratedFileName(value?: string) {
  const normalized = (value || 'baseline_experiment.py').trim().replace(/[\\/:*?"<>|]/g, '_')
  if (!normalized) return 'baseline_experiment.py'
  return /\.[a-z0-9]+$/i.test(normalized) ? normalized : `${normalized}.py`
}

function isLikelyLatexDraft(value?: string | null) {
  const normalized = unwrapMarkdownCodeFence(value)
  if (!normalized) return false
  return /\\documentclass|\\begin\{document\}|\\maketitle|\\begin\{abstract\}|\\section\{/.test(normalized)
}

export function extractLikelyLatexDraft(value?: string | null) {
  const normalized = unwrapMarkdownCodeFence(value)
  if (isLikelyLatexDraft(normalized)) {
    return normalized
  }

  const raw = String(value || '')
  if (!raw.trim()) return ''

  const fencedMatches = raw.matchAll(/```(?:latex|tex)?\s*([\s\S]*?)```/gi)
  for (const match of fencedMatches) {
    const candidate = String(match[1] || '').trim()
    if (isLikelyLatexDraft(candidate)) {
      return candidate
    }
  }

  const documentClassIndex = raw.indexOf('\\documentclass')
  if (documentClassIndex >= 0) {
    const documentEndIndex = raw.lastIndexOf('\\end{document}')
    const candidate =
      documentEndIndex > documentClassIndex
        ? raw.slice(documentClassIndex, documentEndIndex + '\\end{document}'.length)
        : raw.slice(documentClassIndex)
    if (isLikelyLatexDraft(candidate)) {
      return candidate.trim()
    }
  }

  return ''
}

function isLikelySourceCode(value?: string | null) {
  const normalized = unwrapMarkdownCodeFence(value)
  if (!normalized) return false
  return /```|^\s*(import |from |def |class |function |const |let |var |#include|public class|if __name__ == ['"]__main__['"])/m.test(
    normalized
  )
}

function shouldAttemptProgramRun(fileName: string, request: string) {
  const normalized = fileName.toLowerCase()
  if (!/\.(py|js)$/i.test(normalized)) return false
  return /运行|run|执行|测试|test|报错|error|修复|debug/i.test(request)
}

function parseTerminalExitCode(output: string): number | null {
  const match = String(output || '').match(/\[exit_code:\s*(-?\d+)\]/i)
  if (!match) return null
  const code = Number.parseInt(match[1], 10)
  return Number.isFinite(code) ? code : null
}

type CodingVerificationOutcome = {
  verification?: Record<string, any>
  passed: boolean | null
}

async function runCodingVerification(
  fileName: string,
  request: string,
  context: { projectId: string; projectDataPath: string }
): Promise<CodingVerificationOutcome> {
  try {
    const lowerFileName = fileName.toLowerCase()

    if (lowerFileName.endsWith('.py')) {
      const syntaxCheck = await executeCrossTool(
        'terminal_exec',
        { command: `python -m py_compile "${fileName}"` },
        context
      )
      const verification: Record<string, any> = { syntaxCheck }
      let passed = parseTerminalExitCode(syntaxCheck) === 0

      if (shouldAttemptProgramRun(fileName, request)) {
        const runResult = await executeCrossTool('terminal_exec', { command: `python "${fileName}"` }, context)
        verification.runResult = runResult
        passed = passed && parseTerminalExitCode(runResult) === 0
      }

      return { verification, passed }
    }

    if (lowerFileName.endsWith('.js')) {
      const syntaxCheck = await executeCrossTool('terminal_exec', { command: `node --check "${fileName}"` }, context)
      const verification: Record<string, any> = { syntaxCheck }
      let passed = parseTerminalExitCode(syntaxCheck) === 0

      if (shouldAttemptProgramRun(fileName, request)) {
        const runResult = await executeCrossTool('terminal_exec', { command: `node "${fileName}"` }, context)
        verification.runResult = runResult
        passed = passed && parseTerminalExitCode(runResult) === 0
      }

      return { verification, passed }
    }

    return { passed: null }
  } catch (error) {
    return {
      verification: { error: error instanceof Error ? error.message : String(error) },
      passed: false
    }
  }
}

const throwIfCrossToolAborted = (abortSignal?: AbortSignal) => {
  if (abortSignal?.aborted) {
    throw new DOMException('Operation aborted', 'AbortError')
  }
}

export function createStarterWritingDraft(projectName: string, instruction?: string) {
  return `\\documentclass[12pt]{article}
\\usepackage[UTF8]{ctex}
\\usepackage{amsmath,amssymb,graphicx,booktabs}

\\title{${projectName.replace(/([#$%&_{}])/g, '\\$1')}}
\\author{EasyIdea}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
本文围绕“${projectName.replace(/([#$%&_{}])/g, '\\$1')}”建立第一版研究草稿。${instruction?.trim() ? `当前重点：${instruction.trim().replace(/([#$%&_{}])/g, '\\$1')}。` : ''}
\\end{abstract}

\\section{Introduction}
介绍研究背景、问题定义与研究意义。

\\section{Related Work}
整理相关工作与当前研究现状。

\\section{Method}
描述核心方法、模型设计与创新点。

\\section{Experiments}
说明数据集、评价指标、对比方法与实验设置。

\\section{Conclusion}
总结当前方案，并说明下一步工作。

\\end{document}
`
}

// ============ 工具Schema（供系统提示词使用） ============

/** 读取工具 - 所有模块通用 */
const READ_TOOLS: CrossToolDef[] = [
  // 一秒灵感
  {
    name: 'idea_get_maps',
    description:
      '获取项目中所有灵感导图列表（id, title, mode）。如果返回为空而用户明确要求创建导图，应继续调用 idea_create_map，而不是声称缺少工具。',
    parameters: {}
  },
  {
    name: 'idea_get_all_nodes',
    description:
      '获取灵感导图的所有节点概要。返回中会显式包含 totalNodes、hasRootNode、rootOnly、rootNodeId、nodes。注意：只有根节点(rootOnly=true)不等于空图。必须先调用 idea_get_maps，并把返回结果中的 id 原样作为 mapId 传入；不要把项目ID、项目名、节点标题当成 mapId。',
    parameters: { mapId: 'string - 导图ID，必须来自 idea_get_maps 返回结果的 id 字段' }
  },
  {
    name: 'idea_get_main_branch',
    description:
      '⭐获取灵感导图的主支路节点链和全图节点状态。返回中会显式包含 totalNodes、nonRootNodeCount、hasMainBranch、rootOnly、mainBranchState(set/unset/stale)、staleMainBranchNodeId、rootNodeId、branchNodes、availableNodes、message。注意：rootOnly 由全图节点数判断；如果 mainBranchState=stale 或 unset 但 nonRootNodeCount>0，说明导图有真实节点，只是未设置/失效主支路，必须用 availableNodes 或 idea_get_all_nodes 查看节点，不要回答“没有节点”。调用前必须先调用 idea_get_maps，并把返回结果中的 id 原样作为 mapId 传入。',
    parameters: { mapId: 'string - 导图ID，必须来自 idea_get_maps 返回结果的 id 字段' }
  },
  {
    name: 'idea_get_subtree',
    description: '获取灵感导图指定节点的子树',
    parameters: {
      mapId: 'string - 导图ID，必须来自 idea_get_maps 返回结果的 id 字段',
      nodeId: 'string - 节点ID',
      maxDepth: 'number - 最大深度(默认3)'
    }
  },
  {
    name: 'idea_get_node_detail',
    description: '获取灵感导图单个节点的详细信息，包含节点内部 blocks 复合块结构',
    parameters: { mapId: 'string - 导图ID', nodeId: 'string - 节点ID' }
  },
  {
    name: 'idea_get_block_detail',
    description: '获取灵感导图中某个节点内部块的详情和块路径。只读取结构化数据，不生成内容。',
    parameters: { mapId: 'string - 导图ID', nodeId: 'string - 节点ID', blockId: 'string - 节点内部块ID' }
  },
  {
    name: 'idea_get_annotations',
    description:
      '获取灵感导图中所有有批注的节点。用于“一键修改批注”时，AI 必须通过本工具自行读取批注，不要要求用户把批注列表粘到提示词里。',
    parameters: { mapId: 'string - 导图ID' }
  },
  // 一秒编程
  {
    name: 'coding_get_file_tree',
    description: '获取编程模块的文件树结构',
    parameters: {}
  },
  {
    name: 'coding_read_file',
    description: '读取编程模块中的指定文件内容；大文件或精确定位时可传 startLine/endLine 分段读取',
    parameters: {
      filePath: 'string - 文件完整绝对路径，remote workspace 下也必须传绝对路径',
      startLine: 'number(可选) - 起始行号（从1开始）',
      endLine: 'number(可选) - 结束行号'
    }
  },
  {
    name: 'coding_get_summary',
    description: '获取编程模块的项目代码概要；有代码图谱时优先返回确定性图谱摘要，不调用 AI',
    parameters: {}
  },
  {
    name: 'coding_get_experiment_runs',
    description:
      '读取编程模块的实验记录（.easyidea/runs.jsonl）：每次运行的命令、参数、提交号、是否有未提交改动、退出码、耗时、从结果文件读到的指标和生成的图片。写论文/报告/周报引用实验数字时先调用，只用 metrics 里的原值并按 citeAs 注明来源（如 “accuracy 0.983（run #3, commit 40bda8d）”）；记录里没有的数字不得编造。',
    parameters: {
      runs: 'array(可选) - 运行编号（如 3 或 "#3"）或记录 id；不传则返回最近的记录',
      limit: 'number(可选) - 不指定 runs 时返回最近多少条，默认20'
    }
  },
  {
    name: 'coding_graph_status',
    description: '读取一秒编程代码知识图谱状态。不调用 AI，只做确定性状态读取。',
    parameters: {}
  },
  {
    name: 'coding_graph_search',
    description: '搜索一秒编程代码知识图谱节点。不调用 AI，只做确定性 fuzzy/结构搜索。',
    parameters: {
      query: 'string - 搜索关键词，可为空；为空时返回重要节点',
      nodeTypes: 'string[](可选) - 限定节点类型，如 file/function/class/config/test/document',
      limit: 'number(可选) - 返回数量，默认20，最大100'
    }
  },
  {
    name: 'coding_graph_get_node',
    description: '读取代码知识图谱单个节点详情和相邻关系。不调用 AI，只返回确定性图谱证据。',
    parameters: {
      nodeId: 'string - 图谱节点ID，例如 file:src/index.ts 或 function:src/index.ts#main@12',
      includeNeighbors: 'boolean(可选) - 是否返回相邻节点，默认 true'
    }
  },
  {
    name: 'coding_graph_impact',
    description:
      '根据 changedFiles 或 diffText 计算图谱影响关系。不调用 AI，只做确定性 changed file -> graph node -> 上下游关系计算。',
    parameters: {
      changedFiles: 'string[](可选) - 变更文件路径列表；可传绝对路径或 workspace 相对路径',
      diffText: 'string(可选) - Git diff 文本；提供后工具从 diff 中提取文件',
      maxDepth: 'number(可选) - 图谱影响深度，默认2，最大3'
    }
  },
  // 一秒写作
  {
    name: 'writing_get_items',
    description: '获取写作模块的所有子项列表（返回 id / itemType / templateId / filePath / mainTexPath）',
    parameters: {}
  },
  {
    name: 'writing_get_content',
    description:
      '获取写作模块指定子项的LaTeX内容预览（返回前8000字符；完整文稿请先用 writing_get_items 获取 mainTexPath，再用 file_read_lines）',
    parameters: { itemId: 'string - 写作子项ID' }
  },
  {
    name: 'writing_docx_get_live_sessions',
    description:
      '列出当前 EasyIdea DOCX Workbench 中已打开的 live DOCX session，并可检查指定 filePath 是否已打开；只读 session 注册表，不读取 DOCX 文件，不调用 AI。用于决定当前 DOCX 应走 live writing_docx_* 工具还是通用 Office DOCX Skill。',
    parameters: {
      filePath: 'string(可选) - 要检查的 .docx 文件完整绝对路径'
    }
  },
  {
    name: 'writing_docx_get_capabilities',
    description:
      '获取当前 EasyIdea DOCX Workbench 支持的原生动作能力，返回动作列表、是否会修改文档、live/offline 支持和 runtimeReady；只读，不解析源 DOCX，不调用 AI。',
    parameters: {
      filePath: 'string(可选) - 要检查的 .docx 文件完整绝对路径',
      includeRuntimeProbe: 'boolean(可选) - 是否要求 live runtime 做方法探测'
    }
  },
  {
    name: 'writing_docx_ai_rate_begin_detection',
    description:
      '开始当前 live DOCX 的 AI率检测任务：读取 plain text、切分章节/片段、创建检测 job 留档，并为每个 chunk 附带确定性 traceFeatures 风险/缓和信号；不判断 AI 率、不调用 AI。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      title: 'string(可选) - 报告文献标题；未传则从正文/文件名推断',
      author: 'string(可选) - 报告作者；未传为未知'
    }
  },
  {
    name: 'writing_docx_ai_rate_record_result',
    description: '记录 OpenCode 对单个或一批 DOCX chunk 的 AI率判断结果。工具只校验和留档，不做模型判断、不调用 AI。',
    parameters: {
      jobId: 'string - begin_detection 返回的 jobId',
      chunkId: 'string - begin_detection 返回的 chunkId',
      sensitivity: 'string - low / medium / high',
      aigcValue: 'number - 0..1 的疑似 AIGC 值，由 OpenCode 判断',
      verdict: 'string - human / suspicious / ai',
      reason: 'string - 简短判断理由',
      signals: 'string[] | string(可选) - 2-5 个短标签，可传数组或逗号分隔字符串',
      results:
        'Array(可选) - 批量记录；每项包含 chunkId/sensitivity/aigcValue/verdict/reason/signals。传 results 时可省略顶层 chunk 字段'
    }
  },
  {
    name: 'writing_docx_ai_rate_export_report',
    description:
      '汇总 AI率检测 job，生成与 AIGC 写作报告结构兼容的 selectable-text PDF；不调用 AI。生成后应继续调用 writing_docx_import_report(kind:"ai_rate") 自动导入。',
    parameters: {
      jobId: 'string - begin_detection 返回的 jobId'
    }
  },
  {
    name: 'writing_docx_begin_offline_transaction',
    description:
      '为 DOCX 直接修改开启检查点事务（checkpoint）：文件已在 EasyIdea Word 编辑器打开时，在编辑器内建立检查点并临时锁定用户输入（AI 写入会立即显示、每步可撤销），未打开时在内存中打开该文件副本；同时把右键“加入聊天”的 runtimeSelectionId 解析为段落 locator（recommendedLocator）。只做确定性生命周期控制，不调用 AI，不解包、不重载。除润色/降重复率/降 AI 率/导入报告标注这类固定审阅候选外，普通 Word 修改即使是 plainText 也应使用 workflowKind:"direct_edit" 开启本工具，然后用 docx.offline.text.replaceByLocator 直接写正文，或用 docx.offline.text.formatByLocator 修改格式；公式、编号公式、表格 cell/range 修改也必须先调用本工具，而不是要求用户移动光标。固定审阅的全文/每段候选预览不需要开事务：先用 writing_docx_list_targets 分页处理预建目标；没有目标时直接用 writing_docx_offline_get_structure({ filePath }) 只读读取段落 locator。事务 30 分钟未提交会自动回滚，本轮对话结束时未提交的事务也会被回滚。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径；打开 live session 时会先 flush/export 最新内容',
      workflowKind:
        'string(可选) - direct_edit / review_candidate；普通 Word 修改传 direct_edit，润色/降重/降 AI/report 候选不应开启 direct offline',
      runtimeSelectionId: 'string(可选) - 来自加入聊天/选区的 rsel-* 锚点，用于恢复选区并解析 selectedEquation',
      targetId: 'string(可选) - DOCX target id，用于记录事务上下文',
      sourceText: 'string(可选) - 选中文本/公式预览；runtimeSelectionId 不可用时用于离线结构匹配',
      contentKind: 'string(可选) - 选区结构类型，如 equationInTable/tableCell',
      equationContext: 'object(可选) - get_context 或加入聊天锚点中的公式结构上下文',
      tableContext: 'object(可选) - get_context 或加入聊天锚点中的表格结构上下文',
      reason: 'string(可选) - 本次事务原因'
    }
  },
  {
    name: 'writing_docx_offline_get_structure',
    description:
      '读取 DOCX 结构索引（只读，不调用 AI）：传 transactionId 读取事务中的最新内容，或只传 filePath 直接只读读取（无需开事务；文件已打开时读取编辑器中的最新内容，含未保存修改）。paragraphs[] 带 paraId、paragraphIndex、text 与 locator={paraId, paragraphIndex, range:{start,end}（段内偏移）, text, hash}，可直接用于逐段处理；用 paragraphOffset + paragraphLimit（≤200）分页，结果带 hasMore/nextParagraphOffset；tables[] 用 tableLimit 限制数量；equations[] 含 equationIndex、equationNumberText、tableIndex、rowIndex、equationColumnIndex、numberColumnIndex、locator，按 query/sourceText 优先排序。不要在活动事务中写 live 候选批注。',
    parameters: {
      transactionId: 'string(可选) - begin_offline_transaction 返回的事务 ID',
      filePath: 'string(可选) - 未开启事务时读取关闭 DOCX 的结构；live 修改优先传 transactionId',
      sourceText: 'string(可选) - 选中文本/公式预览，用于解析 selectedEquation',
      query: 'string(可选) - 公式编号、公式片段或附近文本，用于解析 selectedEquation',
      limit: 'number(可选) - 返回公式候选数量，默认 30；selectedEquation 总是优先返回',
      includeAll: 'boolean(可选) - 一次返回最多 200 段（默认每页 80 段）',
      paragraphOffset: 'number(可选) - 段落分页起点，默认 0；用上一页返回的 nextParagraphOffset 翻页',
      paragraphLimit: 'number(可选) - 每页段落数，默认 80，最多 200',
      tableLimit: 'number(可选) - 返回表格数量上限，默认 20',
      equationLimit: 'number(可选) - 返回公式数量上限，默认 30'
    }
  },
  {
    name: 'writing_docx_offline_execute_action',
    description:
      '在 DOCX 检查点事务中执行确定性文档 action（文件已打开时直接作用于编辑器，每个 action 是一个可撤销步骤）。支持 docx.offline.text.replaceByLocator、docx.offline.text.replaceManyByLocator（单次最多 20 条）、docx.offline.text.formatByLocator、docx.offline.text.appendParagraphs / insertParagraphs、docx.offline.header.set、docx.offline.footer.set、docx.offline.equation.replaceByLocator、docx.offline.equation.insertAfterLocator、docx.offline.table.cell.set、docx.offline.table.range.replace、docx.offline.validate。locator 为段落相对定位 {paraId 或 paragraphIndex, range:{start,end}（段内偏移）}，并建议同时传 sourceText（先精确、再宽松匹配空白/破折号/全角括号）；locator.hash 可用于检测段落是否已变。输入必须是 OpenCode 已生成好的文本、latex/mathml/omml 或结构化表格内容；工具不调用 AI，不会把公式写成普通文本。润色、降重复率、降 AI 率、导入报告标注处理等固定审阅候选不得使用 replaceByLocator 或 replaceManyByLocator，必须改用 writing_docx_save_revision 生成候选（修订 + 候选预览批注）；普通文本修改不得使用 rewrite/propose 候选动作。替换范围内的域（如引用编号域）、公式、图片、脚注引用会被原位保留并在 preservedAtoms 中列出；若 replacementText 又写了这些内容会造成重复，需复查。新增整段/整节正文用 docx.offline.text.appendParagraphs 或 insertParagraphs（args.text 多行分段；# / ## / ### 为 1-3 级标题，@title/@authors/@abstract/@keywords/@caption/@ref 行标记，单独一行 $$latex$$ (编号) 为公式，Markdown 表格转为 Word 表格；可传 locator/afterParaId 指定插入位置，缺省追加到正文末尾），不要用 save_revision 灌大段、也不要手改 XML。格式修改必须用 formatByLocator，不得把格式参数塞进 replace。页眉/页脚：精确修改单个 section 用 sectionIndex:4，多个用 sectionIndexes:[4,7]，不传则全部 section；禁止 sectionScope:"section:4"。按页号修改页眉页脚时，必须先用 writing_docx_execute_action 的 word.page.resolve（仅在编辑器打开时可用）得到 sectionIndexes；严禁根据标题、目录或文本片段猜 section。结果必须检查校验字段：直接文本替换需 candidateCreated:false、commentCreated:false、replacementVerified:true、originalTextRemoved:true、exactRangeVerified:true、locationVerified:true；格式需 formatVerified、selectionTextPreserved、allTargetRunsFormatted 为 true；公式需 mathObjectVerified、numberPreserved 不为 false；表格需 cellVerified；页眉页脚需 exactSectionTargetVerified 且 requestedSectionIndexes 与 appliedSectionIndexes 一致。changed:false 不算成功。',
    parameters: {
      transactionId: 'string - begin_offline_transaction 返回的事务 ID',
      action:
        'string - docx.offline.text.replaceByLocator / docx.offline.text.replaceManyByLocator / docx.offline.text.appendParagraphs / docx.offline.text.formatByLocator / docx.offline.header.set / docx.offline.footer.set / docx.offline.equation.replaceByLocator / docx.offline.equation.insertAfterLocator / docx.offline.table.cell.set / docx.offline.table.range.replace / docx.offline.validate',
      args: 'object|string(可选) - action 参数；直接文本示例 {"workflowKind":"direct_edit","rewriteText":"原完整句","replacementText":"新完整句","targetId":"..."}；批量文本示例 {"workflowKind":"direct_edit","replacements":[{"replacementText":"段1新文","range":{"start":0,"end":10}},{"replacementText":"段2新文","locator":{"paragraphIndex":1,"range":{"start":11,"end":21}}}]}，单次最多 20 条；页眉示例 {"sectionIndex":4,"variants":"all","text":"第3章 标题","paragraph":{"alignment":"center"},"fontFamily":"宋体","fontSize":"小五","preserveExistingFormat":true,"verify":true}；公式示例 {"locator":{"equationNumberText":"(2-7)","tableIndex":0,"rowIndex":3,"equationColumnIndex":1},"latex":"X=...","preserveEquationNumber":true}；表格示例 {"tableIndex":0,"rowIndex":1,"columnIndex":2,"text":"新内容"}'
    }
  },
  {
    name: 'writing_docx_commit_offline_transaction',
    description:
      '提交 DOCX 检查点事务：文件已打开时通过编辑器自身的保存写盘（用户未保存的修改一并保留），未打开时校验后原子写盘（旧版本自动备份到应用数据目录）。失败时事务保持打开，可重试提交或取消；不调用 AI。',
    parameters: {
      transactionId: 'string - begin_offline_transaction 返回的事务 ID'
    }
  },
  {
    name: 'writing_docx_abort_offline_transaction',
    description:
      '放弃 DOCX 检查点事务：把文档回滚到 begin 时的检查点并解除编辑器锁定（检查点之前用户未保存的修改会保留）；不写盘，不调用 AI。支持 transactionId；若只知道 filePath，也可用于恢复锁定。',
    parameters: {
      transactionId: 'string(可选) - begin_offline_transaction 返回的事务 ID',
      filePath: 'string(可选) - 当前打开的 DOCX 完整路径；transactionId 缺失时用于查找活动事务',
      sessionId: 'string(可选) - DOCX workbench sessionId；transactionId 缺失时用于查找活动事务',
      reason: 'string(可选) - 放弃原因'
    }
  },
  {
    name: 'writing_docx_unlock_offline_edit',
    description:
      '强制结束 DOCX 检查点事务：回滚到检查点并解除编辑器锁定。AI 开启事务后如果决定不修改、执行失败、最终回复前仍有事务，必须调用本工具或 abort 工具；编辑器锁定遮罩上的“取消并解除锁定”按钮走同一路径。不会调用 AI。',
    parameters: {
      transactionId: 'string(可选) - 活动事务 ID',
      filePath: 'string(可选) - 当前打开的 DOCX 完整路径',
      sessionId: 'string(可选) - DOCX workbench sessionId',
      reason: 'string(可选) - 解锁原因'
    }
  },
  {
    name: 'writing_docx_get_offline_transaction',
    description:
      '检查当前 DOCX 是否存在活动离线事务锁。最终回复用户前若刚使用过 begin_offline_transaction，可用它确认 transactionOpen:false；writing_docx_save_revision 或其它 live 候选/批注写入前也必须确认没有活动事务；不调用 AI。',
    parameters: {
      transactionId: 'string(可选) - 活动事务 ID',
      filePath: 'string(可选) - 当前打开的 DOCX 完整路径',
      sessionId: 'string(可选) - DOCX workbench sessionId'
    }
  },
  {
    name: 'writing_docx_execute_action',
    description:
      '通过 DOCX Native Action Bus 执行确定性 Word live 动作，主要用于页眉页脚、图片、批注、审阅显示、页面设置、只读结构读取和兼容探测；不得让工具内部调用 AI。AI 改写流程禁止用本工具调用 docx.text.rewritePreview、word.findReplace 或 word.revision.*；这些动作会绕过 DOCX 写回路由。固定审阅任务必须改用 writing_docx_save_revision；普通 Word 文本替换必须改用离线 direct transaction 和 docx.offline.text.replaceByLocator；格式修改必须改用 docx.offline.text.formatByLocator。公式/表格的写入首选不是本工具的 live mutation，而是 writing_docx_begin_offline_transaction → writing_docx_offline_get_structure → writing_docx_offline_execute_action → writing_docx_commit_offline_transaction；只有兼容探测或明确非复杂结构时才可调用 word.equation.* / word.table.* live action，且 verifiedSupport:false 或任一校验字段为 false 时必须视为失败。页眉/页脚必须传结构化 args：sectionScope(current/all/final)、variants(all/allExisting/default/title/even)、text 或 runs[]、paragraph.alignment、fontFamily/fontSize/bold/italic/underline/color、preserveExistingFormat、verify。按页号修改页眉页脚时先调用 word.page.resolve({pageNumber/pageNumbers, includeHeaderFooter:true})，或在 word.header.set/word.footer.set 中传 pageNumber/pageNumbers 让服务先解析 live page → section/variant 再离线事务写入；禁止用标题、目录、lineIndex、搜索片段或猜测的当前页来决定 section。精确 section 修改必须用 sectionIndex 或 sectionIndexes，禁止 sectionScope:"section:4"；结果里的 requestedSectionIndexes 与 appliedSectionIndexes 必须完全一致，exactSectionTargetVerified 不能为 false。成功后只有 status:"success" 且 data.verified !== false、data.visibleVerified !== false、data.structureVerified !== false、data.formatVerified !== false、data.formatPreserved !== false、data.exactSectionTargetVerified !== false、data.mathObjectVerified !== false、data.locationVerified !== false、data.numberPreserved !== false、data.cellVerified !== false，且没有 data.runtimeWarning/diagnostics runtime warning，才能向用户声称完成；changed:false 不能被解释为等效成功。',
    parameters: {
      filePath:
        'string - .docx 文件完整绝对路径；文件打开时优先走 live session，关闭时可按动作能力使用 offline fallback',
      action:
        'string - 原生动作 id，例如 word.page.resolve / word.header.get / word.header.set / word.footer.get / word.footer.set / word.equation.getSelection / word.equation.list / word.equation.replaceSelection / word.equation.replaceByLocator / word.equation.insert / word.table.selection.get / word.table.cell.get / word.table.cell.set / word.table.range.replace / word.pageSetup.set；AI 改写流程不要传 docx.text.rewritePreview / word.findReplace / word.revision.*',
      args: 'object|string(可选) - 动作参数；页号解析示例 {"pageNumbers":[54,55],"includeHeaderFooter":true,"verify":true}；页眉/页脚示例 {"pageNumbers":[54,55],"text":"第5章 总结与展望","paragraph":{"alignment":"center"},"fontFamily":"黑体","fontSize":"小五","preserveExistingFormat":true,"verify":true} 或 {"sectionScope":"current","variants":"all","text":"成果","verify":true}；精确 section 示例 {"sectionIndex":4,"variants":"all","text":"第3章 标题","verify":true}；结果会返回 requestedSectionIndexes/appliedSectionIndexes/exactSectionTargetVerified/requestedFormat/formatVerified/formatReadback/preservedFormat/formatPreserved/structureVerified/structureReadback；可直接传对象，或传 JSON 字符串',
      allowOffline: 'boolean(可选) - 未打开 live session 时是否允许离线 DOCX 包 fallback，默认 true',
      requireLive: 'boolean(可选) - 是否要求必须走 live runtime'
    }
  },
  {
    name: 'writing_docx_get_context',
    description:
      '从当前打开的 EasyIdea DOCX Workbench session 读取选区、range 或审阅目标上下文；返回 contentKind、recommendedAction、forbiddenActions、structureWarnings，以及表格 tableContext/公式 equationContext 等结构字段。报告标注会返回完整句/段改写范围(text/rewriteText/range)，detectedText/sourceExcerpt 只是命中片段；默认不选中文中目标、不唤起批注弹窗；只读当前打开文档，不直接解析未打开的 .docx 文件，不调用 AI。只有固定审阅技能的 plainText 目标才可继续调用 writing_docx_save_revision；其它普通 Word 修改即使 contentKind 是 plainText 也必须走 workflowKind:"direct_edit" 的离线事务。若 contentKind 不是 plainText，必须按 recommendedAction 调用对应工具；公式/表格通常是 writing_docx_begin_offline_transaction。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      targetId: 'string(可选) - DOCX comment/revision target id；有 targetId 时优先按目标读取',
      selectedKinds: 'string[] | string(可选) - ai_rate / plagiarism；无 targetId 时用于选择当前待处理标注',
      start: 'number(可选) - 无 targetId 时的起始 offset/range',
      end: 'number(可选) - 无 targetId 时的结束 offset/range',
      selection: 'boolean(可选) - true 时读取当前 DOCX Workbench 选区',
      selectTarget: 'boolean(可选) - 仅调试/显式定位时使用；true 才会选中文中目标并可能唤起批注弹窗'
    }
  },
  {
    name: 'writing_docx_list_targets',
    description:
      '列出当前打开 DOCX session 中的 comments/revisions 目标，用于批量润色、降AI率或降重复率；每批最多 5 个目标。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      kind: 'string(可选) - ai_rate / plagiarism / polish',
      status: 'string(可选) - pending / stale / rewriting / active / resolved / accepted / rejected / proposal(legacy)',
      limit: 'number(可选) - 分页大小，默认5，最大5',
      offset: 'number(可选) - 分页偏移，默认0'
    }
  },
  {
    name: 'writing_docx_create_target',
    description:
      '从当前 EasyIdea DOCX Workbench 选区创建 live 审阅目标；只登记润色/降重复率/降 AI 率/报告标注这类固定审阅目标，不调用 AI，不直接修改正文。后续固定审阅 plainText 用 writing_docx_get_context 和 writing_docx_save_revision 生成 live EasyIdea 候选批注预览；其它 Word 修改不要创建审阅目标，应走 offline direct transaction。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      kind: 'string - ai_rate / plagiarism / polish',
      batchId: 'string(可选) - 批量任务ID'
    }
  },
  {
    name: 'writing_docx_get_structure',
    description:
      '只读当前打开 DOCX 的轻量结构索引，返回章节标题、图题、表题、公式候选 equations、相关文本片段和插图候选位置。用于让 AI 在无精确选区时自行读取文档结构、定位公式/表格/插图位置；公式候选包含 equationNumberText/locator/tableIndex/rowIndex/equationColumnIndex，可用于离线事务中的 docx.offline.equation.replaceByLocator。不选中文本、不滚动、不修改文档、不调用 AI。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      figureLabel: 'string(可选) - 目标图号，例如 图5.3 / Figure 5.3',
      title: 'string(可选) - 图题或用户描述，例如 历史监测图',
      caption: 'string(可选) - 完整图注或插图说明',
      nearText: 'string(可选) - 期望插入位置附近的原文片段',
      section: 'string(可选) - 章节标题或编号',
      query: 'string(可选) - 用户原始插图需求'
    }
  },
  {
    name: 'writing_docx_resolve_insert_position',
    description:
      '为当前打开的 DOCX 新增插图确定一个安全 live 插入位置。根据图号/图题/章节/附近文字在当前 DOCX 文本中做确定性匹配，并创建可用于 writing_docx_insert_image 的 targetId；找不到高可信位置时才让用户手动选择。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      figureLabel: 'string(可选) - 目标图号，例如 图5.3 / Figure 5.3',
      title: 'string(可选) - 图题或用户描述，例如 历史监测图',
      caption: 'string(可选) - 完整图注或插图说明',
      nearText: 'string(可选) - 期望插入位置附近的原文片段',
      section: 'string(可选) - 章节标题或编号',
      query: 'string(可选) - 用户原始插图需求'
    }
  },
  {
    name: 'writing_docx_select_target',
    description: '在当前打开的 EasyIdea DOCX Workbench 中定位并选中一个审阅目标；不调用 AI，不修改正文。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      targetId: 'string - DOCX 审阅目标 id'
    }
  },
  {
    name: 'writing_docx_replace_image',
    description:
      '把当前打开的 EasyIdea DOCX Workbench 中右键加入聊天/当前选中的图片替换为指定图片；只调用 live editor API，不读取、不解包、不覆盖 .docx 二进制文件。用于图片生成或改图完成后把 imagePath/dataUrl 写回 Word 原图位置。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      imagePath: 'string(可选) - 生成后的图片绝对路径；与 dataUrl 二选一',
      dataUrl: 'string(可选) - base64 data:image URL；与 imagePath 二选一',
      imageSelectionAnchorId: 'string(可选) - 右键加入聊天时返回的 Live imageSelectionAnchorId，用于恢复原图片选择',
      width: 'number(可选) - 保持原图尺寸时可不传',
      height: 'number(可选) - 保持原图尺寸时可不传',
      replaceMode: 'string(可选) - DOCX Workbench replaceMode，默认 replace'
    }
  },
  {
    name: 'writing_docx_insert_image',
    description:
      '把生成后的图片以内联 Word 图片插入当前打开的 EasyIdea DOCX Workbench，并默认保持原图宽高比。优先提供 targetId 或 rsel-* selectionAnchorId/runtimeSelectionId；如果没有锚点，必须提供 figureLabel/title/caption/nearText/section/query 让工具先确定性解析插入位置，或让工具从 DataHub 生图记录中自动抽取图号/图题线索。只调用 live editor API，不读取、不解包、不覆盖 .docx 二进制文件，不退回盲目当前光标插入。插图成功后不要仅为图注调用 writing_docx_save_revision，除非用户明确要求改写选中文字。',
    parameters: {
      filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
      targetId: 'string(可选) - 来自加入聊天/当前选区的 live targetId；提供后会把图片插到该历史选区附近',
      selectionAnchorId: 'string(可选) - DOCX Workbench 历史选区锚点别名，必须是 rsel-*；不要传 targetId',
      runtimeSelectionId: 'string(可选) - DOCX Workbench 历史选区锚点，必须是 rsel-*；不要传 targetId',
      figureLabel: 'string(可选) - 无 targetId/rsel 时用于自动定位的图号，例如 图5.3 / Figure 5.3',
      title: 'string(可选) - 无 targetId/rsel 时用于自动定位的图题或描述',
      caption: 'string(可选) - 无 targetId/rsel 时用于自动定位的完整图注',
      nearText: 'string(可选) - 无 targetId/rsel 时用于自动定位的附近原文',
      section: 'string(可选) - 无 targetId/rsel 时用于自动定位的章节标题或编号',
      query: 'string(可选) - 无 targetId/rsel 时用于自动定位的用户原始需求',
      imagePath: 'string(可选) - 生成后的图片绝对路径；与 dataUrl 二选一',
      dataUrl: 'string(可选) - base64 data:image URL；与 imagePath 二选一',
      width: 'number(可选) - 插入宽度；只传一边时工具会按原图比例计算另一边',
      height: 'number(可选) - 插入高度；只传一边时工具会按原图比例计算另一边',
      replaceMode: 'string(可选) - DOCX Workbench replaceMode，默认 fit'
    }
  },
  {
    name: 'writing_eipaper_get_context',
    description: '已废弃：EIPaper 已迁移为 DOCX。请先转换 .eipaper 文件，再使用 writing_docx_get_context。',
    parameters: {
      filePath: 'string - .eipaper 文件完整绝对路径',
      targetId: 'string(可选) - EIPaper annotation id；有 targetId 时优先按标注读取',
      start: 'number(可选) - 无 targetId 时的正文起始 offset',
      end: 'number(可选) - 无 targetId 时的正文结束 offset'
    }
  },
  {
    name: 'writing_eipaper_list_targets',
    description: '已废弃：EIPaper 已迁移为 DOCX。请先转换 .eipaper 文件，再使用 writing_docx_list_targets。',
    parameters: {
      filePath: 'string - .eipaper 文件完整绝对路径',
      kind: 'string(可选) - ai_rate / plagiarism / polish',
      sectionId: 'string(可选) - 仅列出某章节内目标',
      status: 'string(可选) - pending / stale / rewriting / accepted / reverted / proposal(legacy)',
      batchId: 'string(可选) - 仅列出当前批次目标；前端批量任务会写入 batchId',
      limit: 'number(可选) - 分页大小，默认20，最大20；批量改写建议传5',
      offset: 'number(可选) - 分页偏移，默认0；当 status=rewriting 且边处理边写回时，应固定传 0 反复读取剩余目标'
    }
  },
  {
    name: 'writing_scan_templates',
    description: '扫描写作模块可用的内置模板、本机 LaTeX 发行版模板和项目自定义模板，用于先确认模板能力与编译 recipe',
    parameters: {}
  },
  {
    name: 'writing_get_template_detail',
    description:
      '读取写作模板详情。用于切换模板前确认模板名称、来源、recipe、入口 tex / cls 路径和内置骨架预览；不调用 AI。',
    parameters: {
      templateId: 'string - 模板ID，来自 writing_scan_templates',
      includeContent: 'boolean(可选) - 是否返回内置模板骨架预览，默认 false'
    }
  },
  {
    name: 'writing_request_template_switch',
    description:
      '确定性记录/执行写作模板切换入口。默认只更新 writing item 的 templateId；replaceContent=true 时落地内置或自定义模板骨架。AI 需要自行迁移正文并单独编译验证。',
    parameters: {
      itemId: 'string - 写作子项ID',
      templateId: 'string - 目标模板ID，来自 writing_scan_templates',
      replaceContent: 'boolean(可选) - 是否用模板骨架替换 main.tex，默认 false'
    }
  },
  {
    name: 'writing_check_quality_patterns',
    description:
      '确定性检查论文草稿中的空泛词、套话、句长过均匀、破折号/分号密度和引用可追溯风险；不调用 AI，不用于规避检测。',
    parameters: {
      text: 'string - 要检查的论文片段或全文'
    }
  },
  {
    name: 'writing_analyze_style_profile',
    description: '确定性统计作者风格画像：句长、段长、hedging、transition、reporting verb 和引用形态；不调用 AI。',
    parameters: {
      text: 'string - 作者样本文本或待分析文本',
      label: 'string(可选) - 样本标签'
    }
  },
  {
    name: 'writing_get_revision_matrix',
    description: '读取项目返修追踪矩阵。未传 matrixId 时读取最近一次保存的矩阵。',
    parameters: {
      matrixId: 'string(可选) - 返修矩阵ID'
    }
  },
  {
    name: 'writing_validate_compliance_report',
    description:
      '校验 EasyIdea 自有轻量合规报告结构，支持 primary_research warn-only 和 systematic_review block/warn/pass；最终决策仍由用户确认。',
    parameters: {
      report: 'object|string(可选) - 合规报告对象或 JSON 字符串',
      reportJson: 'string(可选) - 与 report 等价的 JSON 字符串',
      mode: 'string(可选) - primary_research | systematic_review | evidence_synthesis | other'
    }
  },
  // 一秒报告
  {
    name: 'report_get_items',
    description: '获取报告模块的所有子项列表',
    parameters: {}
  },
  {
    name: 'report_get_slides',
    description: '获取幻灯片目录：总页数、每页ID、页号、前40字预览。用于先定位目标页。',
    parameters: {
      itemId: 'string - 报告子项ID'
    }
  },
  {
    name: 'report_get_slide_details',
    description:
      '按页号或slideId批量获取具体页面详情（含元素ID/类型/文本预览，以及 editableKinds/canBindAsset/recommendedAction/slotRole 能力提示）。单次最多15页。',
    parameters: {
      itemId: 'string - 报告子项ID',
      pageNumbers: 'number[](可选) - 页号列表（从1开始，最多15个）',
      slideIds: 'string[](可选) - slideId列表（最多15个，可与pageNumbers二选一或混用）'
    }
  },
  {
    name: 'report_get_styles',
    description:
      '获取一秒报告可用风格 preset 与 HTML-first / 可编辑 PPTX 约束。风格只影响 AI 创作方向，不提供固定版式模板。',
    parameters: { itemId: 'string(可选) - 报告子项ID；传入后会返回当前风格' }
  },
  {
    name: 'report_get_deck',
    description: '读取 HTML deck manifest 和 slide HTML。用于修改既有 HTML-first 汇报前先获取当前 deck。',
    parameters: {
      itemId: 'string - 报告子项ID',
      includeHtml: 'boolean(可选) - 是否返回每页 HTML，默认 false；修改 deck 时设为 true'
    }
  },
  {
    name: 'report_validate_html_deck',
    description:
      '校验 HTML slide deck 是否符合 EasyIdea 可编辑 PPTX 约束：960pt x 540pt、文字标签规则（禁止独立 span 主文字）、图片规则、真实布局溢出/重叠、方法/流程页图示等。不调用 AI。',
    parameters: {
      itemId: 'string(可选) - 校验已保存 deck',
      slides:
        'array | string(可选) - 直接校验待保存 slide HTML。推荐传 JSON 对象数组，每项包含 id/title/html/speakerNotes；工具兼容 JSON 字符串和数组元素为 JSON 字符串的旧形态。',
      strict: 'boolean(可选) - true 时 warning 也按失败处理'
    }
  },
  {
    name: 'report_get_template',
    description: 'Legacy alias：旧模板已迁移为风格 preset。新报告请改用 report_get_styles 和 report_save_html_slide。',
    parameters: { itemId: 'string - 报告子项ID' }
  },
  {
    name: 'report_get_annotations',
    description:
      '获取报告模块指定子项的批注列表，返回每条批注的 id/slideIndex/elementSelector/content；处理成功后用 report_delete_annotations 按 id 删除。',
    parameters: { itemId: 'string - 报告子项ID' }
  },
  {
    name: 'report_get_speaker_notes',
    description: '获取报告模块指定子项的演讲稿',
    parameters: { itemId: 'string - 报告子项ID' }
  },
  // 图表
  {
    name: 'datahub_get_items',
    description:
      '获取图表模块的所有条目列表（图表、表格、示意图等）。列表只用于定位 itemId；需要图片、SVG、draw.io、Plotly 或数据资源路径时继续调用 datahub_get_item。',
    parameters: {}
  },
  {
    name: 'datahub_get_item',
    description:
      '按 itemId 获取图表模块单个条目的详细信息，包含 renderedImagePath、userReplacedImagePath、previewSvgPath、diagramXmlPath、sourceHtmlPath、dataFilePaths、resourcePaths、标准 asset、draw.io XML、预览 SVG、最终 PNG、CSV 数据、历史兼容 HTML，以及 Plotly 图表资产。改图前优先调用此工具读取真实资源路径。',
    parameters: { itemId: 'string - 条目ID' }
  },
  {
    name: 'search_papers',
    description:
      '搜索真实学术论文候选，聚合 OpenAlex / Semantic Scholar / arXiv 等结果。返回 title、authors、year、venue、abstract、citationCount、url、source、sourceUrl、pdfUrl、doi、arxiv、arxivId。不得把返回结果之外的论文当成真实文献引用。',
    parameters: {
      query: 'string - 学术搜索关键词，建议优先使用英文关键词',
      limit: 'number(可选) - 返回数量，默认8，最大20',
      yearFrom: 'number(可选) - 起始年份，默认当前年份减2',
      yearTo: 'number(可选) - 结束年份，默认当前年份',
      sortByCitations: 'boolean(可选) - 是否优先按引用量排序，默认true'
    }
  },
  // 核心文献
  {
    name: 'references_get_all',
    description: '获取所有核心文献列表（标题、作者、摘要、重要性等）',
    parameters: {}
  },
  {
    name: 'references_get_item',
    description:
      '获取单个核心文献的详细信息（含预览文本、BibTeX、parsedMarkdownPath 等）。参数优先传 refId；slash 场景下也可传受管 PDF 文件名或文献标题。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_get_markdown',
    description:
      '获取文献提取后的 Markdown 文件信息与预览。返回 markdownPath、preview、lineCount、readerTool；若需继续深读全文，优先使用 references_read_markdown。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_read_markdown',
    description:
      '按行范围读取文献提取后的 Markdown 正文。返回带行号的 content、returnedLineRange、hasMore、nextWindow，适合分段深读全文。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      startLine: 'number - 起始行号（可选，默认1）',
      endLine: 'number - 结束行号（可选，默认 startLine+79）'
    }
  },
  {
    name: 'references_get_images',
    description:
      '获取核心文献PDF中提取的图片资产列表。返回标准 asset 对象、absolutePath、renderUri；下游写作/报告应优先使用 asset，而不是自行拼路径。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_search_passages',
    description:
      '文献库问答第一步：在当前项目已解析全文的文献中按问题检索原文段落（BM25 关键词打分），返回 retrievalId 和候选段落 P1..Pn（含 citeLabel=[作者 年份, p.页码]、文献、页码、原文）。用户要求“问文献库”或要求答案带出处时使用；之后逐段写相关性摘要并打分，只保留相关段落，再调用 references_grounded_answer。只检索，不调用 AI。',
    parameters: {
      question: 'string - 用户问题原文；中文问题可补充论文里的英文术语以提高命中',
      refIds: 'string[](可选) - 只在这些文献中检索（文献ID或标题）；用户选中了文献时传入，否则检索全部',
      topK: 'number(可选) - 返回候选段落数，默认12，最大30'
    }
  },
  {
    name: 'references_grounded_answer',
    description:
      '文献库问答第二步：提交基于检索段落写成的答案。answer 中每句话用 [P#] 标注出处，工具校验编号是否来自本次检索，换成 [作者 年份, p.页码]，返回 answerMarkdown 与可点击定位原文的 citations。没有出处的句子会列在 uncitedSentences 中，需补出处或改写为“文献库中未找到……”后重新提交。不得引用检索结果之外的内容。',
    parameters: {
      retrievalId: 'string - references_search_passages 返回的 retrievalId',
      question: 'string - 用户问题',
      answer: 'string - 答案 Markdown，每句末尾带 [P#] 出处，如 “……提升了 3.2% [P2, P5]。”',
      evidence:
        'array(可选) - 保留的证据 [{passageId, summary, relevance}]，summary 为该段与问题相关的一句话摘要，relevance 为 0-10'
    }
  },
  {
    name: 'notes_list',
    description: '列出 EasyIdea 阅读笔记/我的笔记。只做确定性查询，不调用 AI。可按 scope/projectId/referenceId 过滤。',
    parameters: {
      scope: 'string(可选) - global / project / reference',
      projectId: 'string(可选) - 项目ID',
      referenceId: 'string(可选) - 文献ID',
      includeDeleted: 'boolean(可选) - 是否包含软删除笔记'
    }
  },
  {
    name: 'notes_get',
    description: '读取单条 EasyIdea 笔记，返回 Markdown、AFFiNE 快照和原文片段链接。只做确定性查询，不调用 AI。',
    parameters: { noteId: 'string - 笔记ID' }
  },
  {
    name: 'notes_create',
    description:
      '创建 EasyIdea 笔记。文献级笔记必须提供 referenceId 和至少一个 blockLinks 原文片段；工具只落库，不调用 AI。',
    parameters: {
      scope: 'string - global / project / reference',
      projectId: 'string(可选) - 项目ID',
      referenceId: 'string(文献笔记必填) - 文献ID',
      title: 'string(可选) - 笔记标题',
      markdown: 'string(可选) - 笔记 Markdown',
      blockLinks:
        'array(文献笔记必填) - 绑定的原文片段数组；推荐每项为 {referenceId, blockId, pageNumber, rects, text, anchorId?}，也兼容当前文献 anchorId/blockId 字符串并由 EasyIdea 确定性解析',
      blockLinksJson: 'string(可选) - 与 blockLinks 等价的 JSON 字符串',
      source: 'string(可选) - user / ai'
    }
  },
  {
    name: 'notes_update',
    description:
      '更新 EasyIdea 笔记。可更新 title/markdown/blockLinks/source；文献级笔记更新后仍必须保留至少一个原文片段。只做确定性写入，不调用 AI。',
    parameters: {
      noteId: 'string - 笔记ID',
      title: 'string(可选) - 新标题',
      markdown: 'string(可选) - 新 Markdown',
      blockLinks:
        'array(可选) - 绑定的原文片段数组；推荐每项为 {referenceId, blockId, pageNumber, rects, text, anchorId?}，也兼容当前文献 anchorId/blockId 字符串并由 EasyIdea 确定性解析',
      blockLinksJson: 'string(可选) - 与 blockLinks 等价的 JSON 字符串',
      source: 'string(可选) - user / ai'
    }
  },
  {
    name: 'notes_delete',
    description: '软删除 EasyIdea 笔记。只标记 deletedAt，不物理删除。',
    parameters: { noteId: 'string - 笔记ID' }
  },
  {
    name: 'notes_link_blocks',
    description: '为已有文献笔记重新绑定原文片段。文献笔记至少保留一个 blockLink。',
    parameters: {
      noteId: 'string - 笔记ID',
      blockLinks:
        'array - 绑定的原文片段数组；推荐每项为 {referenceId, blockId, pageNumber, rects, text, anchorId?}，也兼容当前文献 anchorId/blockId 字符串并由 EasyIdea 确定性解析',
      blockLinksJson: 'string(可选) - 与 blockLinks 等价的 JSON 字符串'
    }
  },
  {
    name: 'notes_get_reference_overview',
    description: '读取某篇文献的整体笔记聚合视图。返回该文献全部阅读笔记合并后的 Markdown。',
    parameters: { referenceId: 'string - 文献ID' }
  },
  {
    name: 'references_reader_get_outline',
    description: '获取文献解读页的 AI 阅读大纲。返回稳定 anchorId、标题层级与页码，适合驱动目录树和章节定位。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_reader_get_paragraphs',
    description:
      '获取文献解读页的段落块列表。可按 anchorIds 或 pageNumbers 过滤，返回每段 summary、translation、sectionTitle 与页码。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      anchorIds: 'string[](可选) - 只读取指定 anchorId 的段落块',
      pageNumbers: 'number[](可选) - 只读取指定页码的段落块'
    }
  },
  {
    name: 'references_reader_generate_outline',
    description: '确保当前文献已有最新 AI 阅读大纲，并返回大纲节点。适合目录恢复、首轮生成或局部缺失时补齐。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_reader_generate_summaries',
    description: '确保当前文献已有最新段落总结，并按 anchorIds 或 pageNumbers 返回总结结果。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      anchorIds: 'string[](可选) - 只返回指定 anchorId 的段落总结',
      pageNumbers: 'number[](可选) - 只返回指定页码的段落总结'
    }
  },
  {
    name: 'references_reader_generate_translations',
    description: '确保当前文献已有最新全文翻译，并按 anchorIds 或 pageNumbers 返回翻译结果。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      anchorIds: 'string[](可选) - 只返回指定 anchorId 的翻译',
      pageNumbers: 'number[](可选) - 只返回指定页码的翻译'
    }
  },
  {
    name: 'references_reader_get_context_payload',
    description: '根据阅读块 anchorId 回读真实段落上下文。适合拖入聊天的结构化引用 chip 做 grounded QA。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      anchorIds: 'string[] - 要回读的段落 anchorId 列表'
    }
  },
  {
    name: 'references_reader_get_job_state',
    description: '读取当前文献 reader 后台任务状态，包括 stage、progress、outline/summary/translation 三类产物状态。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_reader_start_job',
    description:
      '后台链路专用。普通对话不要调用；仅在确实需要复用既有 job 时使用。如果用户要求完整重生成并等待最终结果，必须使用 references_reader_regenerate。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      force: 'boolean(可选) - true 时强制重建文献解读任务'
    }
  },
  {
    name: 'references_reader_get_outline_seed',
    description: '读取 reader 的章节候选种子，供 Skill 建立 section tree。返回 anchorId、标题、层级和页码。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_reader_get_section_window',
    description: '按 section anchor 读取章节窗口，返回该章节相关段落、页码、起止 anchor。适合 section-aware 总结。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      anchorId: 'string - 章节或段落的 anchorId'
    }
  },
  {
    name: 'references_reader_apply_outline',
    description: '把 Skill 生成的章节大纲写回 reader 产物，并刷新段落 sectionTitle。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      outline: 'array(可选) - 大纲节点数组',
      outlineJson: 'string(可选) - 与 outline 等价的 JSON 字符串'
    }
  },
  {
    name: 'references_reader_apply_section_summaries',
    description: '把章节总结写回 reader 产物，覆盖对应章节 summary。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      summaries: 'array(可选) - 总结数组，元素含 anchorId / summary / title / summarySource',
      summariesJson: 'string(可选) - 与 summaries 等价的 JSON 字符串'
    }
  },
  {
    name: 'references_reader_apply_study_markdown',
    description:
      '把结构化 AI 精读 Markdown 直接写回 reader 产物。适合按章节或整篇渐进写入，不要把大段 Markdown 输出到聊天里。不可并发调用：同一 refId 上一轮写入完成前再次调用会直接报错。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      markdown: 'string(可选) - 符合 reader studyMarkdown 契约的 Markdown 文本',
      markdownText: 'string(可选) - 与 markdown 等价的备用字段',
      mergeAnchors: 'string[](可选) - 本次需要覆盖的 anchorId 列表；不传则按写入内容整体更新'
    }
  },
  {
    name: 'references_reader_translate_segments',
    description: '调用专用翻译工具翻译段落或临时文本片段。不会自动写回，需配合 apply_translations。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      anchorIds: 'string[](可选) - 需要翻译的 paragraph anchorId 列表',
      segments: 'array(可选) - 临时文本片段数组，元素含 text / anchorId',
      segmentsJson: 'string(可选) - 与 segments 等价的 JSON 字符串'
    }
  },
  {
    name: 'references_reader_apply_translations',
    description: '把翻译结果写回 reader 产物缓存。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      translations: 'array(可选) - 翻译数组，元素含 anchorId / translation',
      translationsJson: 'string(可选) - 与 translations 等价的 JSON 字符串'
    }
  },
  {
    name: 'references_reader_finalize_job',
    description: '结束或收口当前 reader 后台任务，统一计算最终 jobState。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题',
      error: 'string(可选) - 若有阶段失败，可传错误文本用于 finalize',
      jobId: 'string(可选) - 任务 ID'
    }
  },
  // 作者列表
  {
    name: 'authors_get_all',
    description: '获取项目的所有作者列表（姓名、单位、邮箱、是否通讯作者等）',
    parameters: {}
  }
]

/** 文件操作工具（所有模块通用） */
const FILE_TOOLS: CrossToolDef[] = [
  {
    name: 'file_read',
    description: '读取项目中的文件内容（返回前8000字符，大文件请用 file_read_lines）',
    parameters: { filePath: 'string - 文件绝对路径' }
  },
  {
    name: 'file_read_lines',
    description: '按行号范围读取文件内容（适合大文件的精确定位）',
    parameters: {
      filePath: 'string - 文件绝对路径',
      startLine: 'number - 起始行号（从1开始）',
      endLine: 'number - 结束行号'
    }
  },
  {
    name: 'file_touch',
    description:
      '创建空文件（自动创建父目录）。创建大文件的推荐流程：先file_touch创建空文件，再多次file_append逐段追加内容',
    parameters: { filePath: 'string - 文件绝对路径' }
  },
  {
    name: 'file_create',
    description: `创建新文件并写入内容（限≤${FILE_CREATE_APPEND_MAX_LINES}行！超过会被系统拦截。大文件请用file_touch+file_append）`,
    parameters: {
      filePath: 'string - 文件绝对路径',
      content: `string - 文件内容（≤${FILE_CREATE_APPEND_MAX_LINES}行）`
    }
  },
  {
    name: 'file_append',
    description: `向已有文件末尾追加内容（每次≤${FILE_CREATE_APPEND_MAX_LINES}行。大文件分步写入专用：先file_create骨架，再多次file_append追加）`,
    parameters: {
      filePath: 'string - 文件绝对路径',
      content: `string - 要追加的内容（≤${FILE_CREATE_APPEND_MAX_LINES}行）`
    }
  },
  {
    name: 'file_mkdir',
    description: '创建目录',
    parameters: { dirPath: 'string - 目录绝对路径' }
  },
  {
    name: 'file_delete',
    description: '删除文件',
    parameters: { filePath: 'string - 文件绝对路径' }
  },
  {
    name: 'file_list',
    description: '列出目录结构（返回文件树）',
    parameters: { dirPath: 'string - 目录绝对路径' }
  },
  {
    name: 'file_replace',
    description: '替换文件中的指定内容（安全的局部修改，不会影响其他部分）',
    parameters: {
      filePath: 'string - 文件绝对路径',
      oldContent: 'string - 要被替换的原始内容（必须精确匹配）',
      newContent: 'string - 替换后的新内容'
    }
  }
]

/** Office 文件工具（确定性读写转换；需要 AI 判断时交回 OpenCode 可见会话） */
const OFFICE_TOOLS: CrossToolDef[] = [
  {
    name: 'office_docx_read',
    description: '读取 DOCX/DOC 文档的文本、基础元数据和预览；不调用 AI，不生成总结。',
    parameters: {
      filePath: 'string - DOCX/DOC 文件绝对路径',
      maxChars: 'number(可选) - 文本预览最大字符数，默认8000'
    }
  },
  {
    name: 'office_docx_create',
    description: '从标题、Markdown、段落或结构化 blocks 创建 DOCX 文件；不调用 AI。',
    parameters: {
      outputPath: 'string - 输出 DOCX 文件绝对路径',
      title: 'string(可选) - 文档标题',
      markdown: 'string(可选) - Markdown 文本，会确定性转换为标题、段落和简单表格',
      paragraphs: 'string[](可选) - 段落列表',
      blocks: 'array(可选) - 结构化块数组，支持 heading / paragraph / table / pageBreak'
    }
  },
  {
    name: 'office_docx_replace_text',
    description:
      '对 DOCX 文档做确定性文本替换，默认输出新文件；若 Word 将文本拆分到多个 run，工具会返回替换数供 OpenCode 判断。',
    parameters: {
      inputPath: 'string - 输入 DOCX 文件绝对路径',
      outputPath: 'string(可选) - 输出 DOCX 文件绝对路径，未传则生成 .replaced.docx',
      replacements: 'array - 替换数组，每项包含 find 和 replace'
    }
  },
  {
    name: 'office_pdf_read',
    description: '读取 PDF 页数、元数据和文本预览；不调用 AI，不生成总结。',
    parameters: {
      filePath: 'string - PDF 文件绝对路径',
      maxChars: 'number(可选) - 文本预览最大字符数，默认8000'
    }
  },
  {
    name: 'office_pdf_transform',
    description: '确定性执行 PDF merge / split / extract / rotate，输出新 PDF 文件。',
    parameters: {
      operation: 'string - merge | split | extract | rotate',
      inputPath: 'string(可选) - 单文件操作输入 PDF 绝对路径',
      inputPaths: 'string[](可选) - merge 操作输入 PDF 绝对路径数组',
      outputPath: 'string(可选) - extract / merge / rotate 输出 PDF 绝对路径',
      outputDirectory: 'string(可选) - split 输出目录',
      outputPrefix: 'string(可选) - split 输出文件前缀',
      pages: 'array|string(可选) - 页码或范围，1-based；如 [1,3] 或 "1-3,5"',
      rotationDegrees: 'number(可选) - rotate 角度，默认90'
    }
  },
  {
    name: 'office_pptx_read',
    description: '读取 PPTX 文本、页数和每页文本预览；不调用 AI，不做内容总结。',
    parameters: {
      filePath: 'string - PPTX 文件绝对路径',
      maxChars: 'number(可选) - 文本预览最大字符数，默认8000'
    }
  },
  {
    name: 'office_pptx_create',
    description:
      '【仅限用户明确要"纯文字无样式"时使用】从结构化 slides 创建 PPTX：固定 Arial+固定配色，你规划的任何配色/字体/图片/图表都会被静默丢弃、不会出现在文件里。"简单介绍/快速做一个/测试一下"不构成使用本工具的理由——这些请求仍必须走 pptx 技能 create-pptxgenjs.md 的 pptxgenjs 路线（bun 运行）。每页正文必须放在 bullets（string[]）；全部页面为空会直接报错。创建后应调用 office_pptx_read 核对每页文本非空再向用户汇报。',
    parameters: {
      outputPath: 'string - 输出 PPTX 文件绝对路径',
      title: 'string(可选) - 演示文稿标题',
      author: 'string(可选) - 作者',
      slides:
        'array - 幻灯片数组，每项 { title: string, subtitle?: string, bullets: string[]（正文要点，别名 content/points/body/text 也可识别）, notes?: string, backgroundColor?: string }'
    }
  },
  {
    name: 'office_pptx_export_report',
    description:
      '把 EasyIdea 报告子项导出为 PPTX/PDF/HTML，内部复用 report_export_deck；PPTX 从 HTML deck 真源的真实 DOM/computedStyle 确定性导出，不调用 AI。',
    parameters: {
      itemId: 'string - 报告子项ID',
      format: 'string(可选) - pptx | pdf | html，默认 pptx',
      outputPath: 'string(可选) - 输出文件绝对路径；未传则写入报告导出目录'
    }
  },
  {
    name: 'office_xlsx_read',
    description: '读取 XLSX 工作簿结构、sheet 预览、公式单元格；不调用 AI。',
    parameters: {
      filePath: 'string - XLSX 文件绝对路径',
      maxRows: 'number(可选) - 每个 sheet 返回的最大预览行数，默认30'
    }
  },
  {
    name: 'office_xlsx_write',
    description: '创建或写入 XLSX 工作簿，支持多 sheet、二维数组、对象数组、公式单元格；不调用 AI。',
    parameters: {
      outputPath: 'string - 输出 XLSX 文件绝对路径',
      sheets: 'array - sheet 数组，每项包含 name、data(二维数组或对象数组)、cells(可选公式/值单元格)'
    }
  },
  {
    name: 'office_xlsx_validate',
    description: '确定性校验 XLSX 公式错误字面量和公式单元格；可尝试 LibreOffice 重算但不依赖它。',
    parameters: {
      filePath: 'string - XLSX 文件绝对路径',
      attemptRecalc: 'boolean(可选) - 是否尝试使用 LibreOffice 重算，默认 false'
    }
  }
]

/** 共享数据修改工具（所有模块通用：图表、文献、作者） */
const SHARED_DATA_TOOLS: CrossToolDef[] = [
  // 图表
  {
    name: 'datahub_add_item',
    description:
      '添加图表条目（图表/表格/示意图）。结构图/流程图/框架图/可编辑画布任务必须优先走 draw.io XML；科研统计图（如饼图、箱线图、混淆矩阵、热力图、散点图等）优先直接传 plotlySpecJson/plotlySpec，由系统自动渲染 PNG、写入 Plotly manifest/spec，并作为单个 draw.io 元素落盘。若提供 diagramXmlPath，系统会自动导出 preview.svg 与 final.png；表格条目若只提供 CSV dataFilePathsJson，系统会自动生成表格 preview.svg 与 final.png。',
    parameters: {
      type: 'string - 类型: chart | table | figure',
      name: 'string - 条目名称（需加来源前缀如"灵感-xxx"或"写作-论文A-Figure1"）',
      description: 'string - 详细描述',
      editorType: 'string(可选) - 编辑器类型: drawio | legacy_html；Plotly-backed 条目也使用 drawio',
      diagramXmlPath:
        'string(可选) - draw.io XML 文件绝对路径（结构图/混合图可先创建 diagram.drawio；纯 Plotly 可不传）',
      previewSvgPath: 'string(可选) - 预览 SVG 文件绝对路径',
      renderedImagePath: 'string(可选) - 最终 PNG 文件绝对路径',
      sourceHtmlPath: 'string(可选) - 旧 HTML 条目的兼容文件路径，仅 legacy_html 使用',
      dataFilePathsJson: 'string(可选) - 数据CSV文件路径数组JSON（如有原始数据，先用file_create创建CSV文件）',
      plotlySpecJson:
        'string(可选) - Plotly 图表 spec 的 JSON 字符串；适用于科研统计图，传入后系统自动生成 plotly/manifest.json、spec.json、svg、png 并插入 draw.io 画布',
      plotlySpec: 'object(可选) - Plotly 图表 spec 对象；与 plotlySpecJson 二选一即可，便于 AI 直接传结构化 JSON',
      plotlyChartId: 'string(可选) - Plotly 图表ID；更新现有 Plotly 子图时可复用',
      plotlyTitle: 'string(可选) - Plotly 图表标题；默认优先取 spec.layout.title 或条目名称',
      plotlySummary: 'string(可选) - Plotly 图表摘要；用于 manifest 和后续 AI 编辑上下文',
      citationsJson:
        'string - 引用信息JSON数组，每项包含: module("coding"/"writing"/"report"), filePath, lineNumber(可选), firstLineContent(可选), description(可选)'
    }
  },
  {
    name: 'datahub_update_item',
    description:
      '更新图表条目。结构图/流程图/框架图/可编辑画布任务必须更新 draw.io XML 并传 diagramXmlPath；这是左侧 draw.io 白板刷新内容的完成条件。科研统计图优先更新 plotlySpecJson/plotlySpec。若更新了 diagramXmlPath 或提供 Plotly spec，系统会自动刷新 preview.svg 与 final.png；Plotly 分支还会同步刷新 manifest/spec/png/svg。表格条目若更新 CSV dataFilePathsJson 且未显式提供预览图，系统会自动生成表格 preview.svg 与 final.png。',
    parameters: {
      itemId: 'string - 条目ID',
      name: 'string(可选)',
      description: 'string(可选)',
      editorType: 'string(可选) - drawio | legacy_html；Plotly-backed 条目也使用 drawio',
      diagramXmlPath: 'string(可选) - 更新后的 draw.io XML 文件路径',
      previewSvgPath: 'string(可选) - 更新后的 SVG 预览路径',
      renderedImagePath: 'string(可选) - 更新后的最终 PNG 路径',
      sourceHtmlPath: 'string(可选) - 更新后的历史兼容 HTML 文件路径',
      dataFilePathsJson: 'string(可选) - 更新后的CSV文件路径数组JSON',
      plotlySpecJson: 'string(可选) - 更新后的 Plotly spec JSON 字符串；适用于饼图/箱线图/混淆矩阵/热力图等科研图',
      plotlySpec: 'object(可选) - 更新后的 Plotly spec 对象；与 plotlySpecJson 二选一即可',
      plotlyChartId: 'string(可选) - 要更新的 Plotly 子图ID；单图条目可省略',
      plotlyTitle: 'string(可选) - 更新后的 Plotly 标题',
      plotlySummary: 'string(可选) - 更新后的 Plotly 摘要',
      citationsJson: 'string(可选) - 更新引用信息JSON'
    }
  },
  {
    name: 'datahub_render_svg_png',
    description:
      '根据 SVG 内容生成图表条目的 preview.svg 与 final.png，并自动回填条目的 previewSvgPath/renderedImagePath。注意：此工具不会更新 diagramXmlPath，也不会更新左侧 draw.io 可编辑白板；结构化编辑模式下生成结构图/流程图/框架图不能只调用它后宣称已写回当前图表。它仅适用于报告/写作需要 PNG 预览，或已有结构化源另行维护的场景。',
    parameters: {
      itemId: 'string - 图表条目ID',
      svgContent: 'string - 完整 SVG 字符串',
      previewSvgPath: 'string(可选) - 预览 SVG 路径，默认 {projectDataPath}/datahub/{itemId}/preview.svg',
      renderedImagePath: 'string(可选) - 最终 PNG 路径，默认 {projectDataPath}/datahub/{itemId}/final.png',
      description: 'string(可选) - 需要一起更新的图表说明',
      citationsJson: 'string(可选) - 需要一起写入的引用 JSON'
    }
  },
  {
    name: 'datahub_canvas_status',
    description:
      '查询 DataHub 条目内嵌 draw.io 画布的当前状态：diagram.drawio 路径、是否存在、顶点/连线数量。图片转可编辑图或增量同步画布前先调用它了解现状。',
    parameters: {
      itemId: 'string - 图表条目ID'
    }
  },
  {
    name: 'datahub_canvas_draw',
    description:
      `在 DataHub 条目的内嵌 draw.io 画布上按节奏逐个执行图元操作（shape/edge/update/image/align/distribute/z_order/wait），每步之间有可视延迟，用户在编辑页画布上实时看到绘制过程。操作直接写入 diagram.drawio 并推送到打开的画布；同一条目的并发调用会自动排队串行执行。shape 只接受 ${CANVAS_SHAPE_NAMES.join('/')}（其它名称会报错，不会静默变成圆角矩形），可用 fill_color/stroke_color/font_color/font_size/stroke_width 或完整 style 覆盖；` +
      'edge 需要已存在的 source/target cell id，支持 waypoints/箭头/虚线等；image 用于混合重绘——把参考图（条目当前主图）中无法矢量化的插画/照片按归一化 crop 区域裁剪后贴入画布指定位置（可整体移动缩放，周边文字箭头仍用可编辑图元叠加）。绘制全部完成后必须调用 datahub_update_item({itemId, editorType:"drawio", diagramXmlPath}) 生成预览图并对齐版本。',
    parameters: {
      itemId: 'string - 图表条目ID',
      operations:
        'array - 操作数组，每项 {type:"shape"|"edge"|"update"|"image"|"align"|"distribute"|"z_order"|"wait", ...}；shape: {id,label,shape,x,y,width,height,style?,fill_color?,stroke_color?,font_color?,font_size?,stroke_width?}；edge: {id,source,target,label?,style?,color?,width?,dashed?,curved?,start_arrow?,end_arrow?,exit_x?,exit_y?,entry_x?,entry_y?,waypoints?}；update: {id,label?,style?,x?,y?,width?,height?}；image: {id,x,y,width,height,label?,sourceImagePath?,crop?}，图片来源二选一——传 sourceImagePath（任意本地图片，如 datahub_image_generate saveMode:"draft" 返回的 imagePath，crop 可省略默认整图）或省略它从条目当前主图按 crop 裁剪（crop 为相对源图的归一化坐标 0-1；裁剪后系统会自动收边裁掉四周纯背景边距，crop 框宁可多留背景余量也不要圈进相邻文字/图元）；x/y/width/height 是画布目标边界框，系统按图片实际比例适配居中不变形；align: {ids:[至少2个同一容器内的图元id], align:"left"|"center"|"right"|"top"|"middle"|"bottom"}（按所选图元外接框精确对齐，代替目测微调）；distribute: {ids:[至少3个], axis:"horizontal"|"vertical"}（首尾不动、中间等间距）；z_order: {id, action:"front"|"back"|"forward"|"backward"}（调整叠放层级，如把被面板盖住的箭头提到上层）；wait: {ms}。单次不超过 100 个操作，分批绘制便于用户观看',
      step_delay_ms: 'number(可选) - 每步之间的延迟毫秒数，默认 350，建议 300-800 让用户看清绘制过程'
    }
  },
  {
    name: 'datahub_canvas_clear',
    description: '清空 DataHub 条目内嵌画布的全部图元（保留空画布结构）。开始全新重绘前使用；必须传 confirm=true。',
    parameters: {
      itemId: 'string - 图表条目ID',
      confirm: 'boolean - 必须为 true，确认清空当前画布内容'
    }
  },
  {
    name: 'datahub_canvas_inspect',
    description: '读取 DataHub 条目画布的图元清单（id/类型/标签/几何/样式/连线端点），用于后续增量修改或核对绘制结果。',
    parameters: {
      itemId: 'string - 图表条目ID',
      maxCells: 'number(可选) - 最多返回的图元数量，默认 500'
    }
  },
  {
    name: 'datahub_canvas_snapshot',
    description:
      '把 DataHub 条目画布当前内容渲染为 PNG 审阅图（写入条目目录 canvas-review.png）并返回文件路径；用 read 工具查看该图片，与参考图对比自检后再继续绘制或修正。此工具不修改 preview.svg/final.png。',
    parameters: {
      itemId: 'string - 图表条目ID'
    }
  },
  {
    name: 'datahub_canvas_audit',
    description:
      '只读审计 DataHub 条目画布的确定性几何问题，返回 findings（category/severity/objects/evidence/correction）与 passed：越界（off_page，需传计划画布尺寸）、文字溢出图元（text_overflow，按字号估算）、箭头头部扎进无关图形（arrowhead_intrusion）、连接线穿过无关图形（connector_crossing；无拐点的正交连线按近似路由只报 warning）。severity=hard 必须修正后再交付；warning 结合 snapshot 视觉复核。它不判断语义与配色，snapshot 视觉复核仍必须做。',
    parameters: {
      itemId: 'string - 图表条目ID',
      pageWidth: 'number(可选) - 计划画布宽度（画布单位）；传了才检查越界',
      pageHeight: 'number(可选) - 计划画布高度（画布单位）',
      pageX: 'number(可选) - 画布左上角 x，默认 0',
      pageY: 'number(可选) - 画布左上角 y，默认 0',
      maxFindings: 'number(可选) - 最多返回的发现条数，默认 60'
    }
  },
  {
    name: 'datahub_image_get_quota',
    description:
      '查询当前默认生图模型的计费状态。EasyIdea 托管生图模型按次计费：每次生图/改图从通用额度直接扣除 5 元，本工具返回单价、通用额度余额与是否足够一次生图（sufficient）；自定义生图模型只返回模型信息，费用由对应服务商控制。只返回计费/状态，不调用文本 AI，不生成 prompt。',
    parameters: {}
  },
  {
    name: 'datahub_image_generate',
    description:
      '使用设置页“默认生图模型”生成图片并保存到 DataHub。MCP 只执行 OpenCode 已编译好的 prompt，不会扩写 prompt 或调用文本 AI；EasyIdea 托管模型按次计费（每次生图从通用额度扣除 5 元），自定义模型消耗其服务商额度。返回 displayImages 供聊天区直接预览。',
    parameters: {
      prompt:
        'string - OpenCode 根据 Skill 编译好的最终生图 prompt，不能为空；正式入参请放顶层 prompt，同时可在 promptPlan.prompt 留档',
      promptPlan:
        'object(可选) - OpenCode 生成的科研绘图计划 JSON，用于追踪与复用；若误只传 promptPlan.prompt，工具会兼容兜底',
      targetItemId: 'string(可选) - 要写入的图表条目；不传时默认新建 figure 条目',
      name: 'string(可选) - 新建或更新的图表名称',
      description: 'string(可选) - 图表说明',
      saveMode:
        'string(可选) - draft | replace_item | create_item；默认有 targetItemId 时 replace_item，否则 create_item',
      size: 'string(可选) - 1024x1024 | 1536x1024 | 1024x1536',
      quality: 'string(可选) - low | medium | high',
      outputFormat: 'string(可选) - png | webp，默认 png'
    }
  },
  {
    name: 'datahub_image_edit',
    description:
      '基于已有图片调用设置页“默认生图模型”改图并保存到 DataHub。MCP 不做 prompt 扩写；优先传 sourceItemId，让工具从 DataHub 条目解析真实图片，或直接传 sourceImagePath。EasyIdea 托管模型按次计费（每次改图从通用额度扣除 5 元）。返回 displayImages 供聊天区直接预览。',
    parameters: {
      prompt:
        'string - OpenCode 根据 Skill 编译好的改图 prompt，不能为空；正式入参请放顶层 prompt，同时可在 promptPlan.prompt 留档',
      promptPlan: 'object(可选) - OpenCode 生成的科研绘图计划 JSON；若误只传 promptPlan.prompt，工具会兼容兜底',
      sourceItemId: 'string(可选) - 来源 DataHub 条目 ID',
      sourceImagePath: 'string(可选) - 来源图片绝对路径',
      targetItemId: 'string(可选) - 目标 DataHub 条目 ID',
      maskImagePath: 'string(可选) - mask 图片绝对路径',
      saveMode:
        'string(可选) - draft | replace_item | create_item；默认有 targetItemId/sourceItemId 时 replace_item，否则 create_item',
      size: 'string(可选)',
      quality: 'string(可选)',
      outputFormat: 'string(可选) - png | webp，默认 png'
    }
  },
  {
    name: 'datahub_image_commit',
    description:
      '把已生成的 DataHub 生图版本设为最终图。只做确定性落库，不调用任何 AI。返回 displayImages 供聊天区直接预览。',
    parameters: {
      itemId: 'string - DataHub 条目 ID',
      imagePath: 'string - 要设为最终图的生成图片绝对路径',
      versionId: 'string(可选) - 生成版本 ID',
      description: 'string(可选) - 需要一起更新的图表说明'
    }
  },
  {
    name: 'datahub_upsert_citation',
    description: '向图表条目追加或更新一条引用记录。用于在写作/报告把图表 PNG 引入正文后，同步更新图表条目的引用来源。',
    parameters: {
      itemId: 'string - 图表条目ID',
      module: 'string - 来源模块: coding | writing | report',
      filePath: 'string - 引用位置（写作用文件路径，报告可写为 report:<itemId>:slide-3 等虚拟路径）',
      lineNumber: 'number(可选) - 行号或页号',
      firstLineContent: 'string(可选) - 首行内容或页标题',
      description: 'string(可选) - 引用说明'
    }
  },
  {
    name: 'datahub_delete_item',
    description: '删除图表条目',
    parameters: { itemId: 'string - 条目ID' }
  },
  // 核心文献
  {
    name: 'references_add',
    description: '添加核心文献',
    parameters: {
      title: 'string - 文献标题',
      authorsJson: 'string(可选) - 作者JSON',
      abstract: 'string(可选) - 摘要',
      importance: 'number(可选) - 重要性1-5，默认3',
      year: 'string(可选) - 发表年份',
      venue: 'string(可选) - 期刊/会议名称',
      doi: 'string(可选) - DOI 或 DOI URL',
      keywords: 'string[](可选) - 关键词数组',
      bibtex: 'string(可选) - BibTeX',
      sourceUrl: 'string(可选) - 来源URL',
      aiSummary: 'string(可选) - AI总结',
      pdfUrl: 'string(可选) - 直链 PDF 提示',
      autoDownloadPdf: 'boolean(可选) - 入库后下载/挂接 PDF；正文解析在文献解读页按需完成',
      force: 'boolean(可选) - 即使已有文件也强制重新下载/转换'
    }
  },
  {
    name: 'references_import_local_pdf',
    description:
      '把本地磁盘上已存在的 PDF 文件导入参考文献库（拷贝入受管存储并提取标题/作者/DOI 等元数据），导入后会显示在"参考文献 → 我的文献"。适用于项目 references/ 目录里已有的 PDF、用户提供的本地论文文件。',
    parameters: {
      filePath: 'string - PDF 文件绝对路径',
      title: 'string(可选) - 文献标题（不传则从 PDF 提取）',
      importance: 'number(可选) - 重要性1-5，默认4'
    }
  },
  {
    name: 'references_download_pdf',
    description:
      '为已有参考文献查找、下载、挂接 PDF；不触发正文解析或 OCR。若下载受阻，会保留文献信息并返回失败原因、manualVerificationRequired、verificationUrls 和 landingPageUrl；最终回复必须列出这些 DOI/来源页/检索页链接，并转述 manualDownloadHint（在文献详情点「打开文章页」用内置浏览器手动下载，下载后自动关联），研究任务应换可读文献补证。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文里的 refId / 受管 PDF 文件名 / 文献标题',
      doi: 'string(可选) - DOI 或 DOI URL',
      title: 'string(可选) - 文献标题，用于 DOI 回退解析',
      sourceUrl: 'string(可选) - 来源 URL',
      pdfUrl: 'string(可选) - 直链 PDF 提示',
      force: 'boolean(可选) - 强制重新下载并重新挂接 PDF'
    }
  },
  {
    name: 'references_fetch_web_markdown',
    description:
      '当 PDF 下载受阻或没有可读 Markdown 时，从来源网页、DOI、arXiv HTML 或出版商 HTML 抓取可读 Markdown 并写入参考文献。返回 webFullTextLikely/webContentKind；只有 webFullTextLikely=true 且读到方法/实验/局限正文时，才可作为正文级证据。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文里的 refId / 受管 PDF 文件名 / 文献标题',
      doi: 'string(可选) - DOI 或 DOI URL',
      title: 'string(可选) - 文献标题',
      sourceUrl: 'string(可选) - 来源网页或 DOI URL',
      pdfUrl: 'string(可选) - PDF URL，用于反推 arXiv/MDPI 等 HTML 页面'
    }
  },
  {
    name: 'references_parse_pdf_with_paddleocr',
    description:
      '对已有参考文献 PDF 执行本地文档解析兜底，生成 Markdown、图片和语义块产物；只做确定性文件写入，不做 AI 总结。适用于已有 PDF 但缺少可读正文、需要图表/公式识别时。',
    parameters: {
      refId: 'string - 文献ID；也可传 slash 上下文里的 refId / 受管 PDF 文件名 / 文献标题',
      force: 'boolean(可选) - 是否强制重新执行本地文档解析，默认 true'
    }
  },
  {
    name: 'references_update',
    description: '更新核心文献',
    parameters: {
      refId: 'string - 文献ID',
      title: 'string(可选)',
      authorsJson: 'string(可选)',
      abstract: 'string(可选)',
      importance: 'number(可选)',
      year: 'string(可选)',
      venue: 'string(可选)',
      doi: 'string(可选)',
      keywords: 'string[](可选)',
      bibtex: 'string(可选)',
      sourceUrl: 'string(可选)',
      aiSummary: 'string(可选)'
    }
  },
  {
    name: 'references_delete',
    description: '删除核心文献',
    parameters: { refId: 'string - 文献ID' }
  },
  {
    name: 'references_reader_regenerate',
    description: '重新生成某篇文献的阅读大纲、段落总结与全文翻译。适用于首次生成、结果过旧或用户要求重做。',
    parameters: { refId: 'string - 文献ID；也可传 slash 上下文中的 refId / 受管 PDF 文件名 / 文献标题' }
  },
  {
    name: 'references_discover_sync_results',
    description:
      '把 references AI搜索得到的候选论文同步到左侧发现列表。该工具只负责状态同步，不会再调 AI；AI推荐理由、内容概览和相关性评分必须由当前 OpenCode 会话自行推理后作为字段传入。',
    parameters: {
      query: 'string(可选) - 本轮检索 query',
      replace: 'boolean(可选) - 是否替换现有候选，默认 true',
      statusText: 'string(可选) - 左侧状态提示文案',
      error: 'string(可选) - 错误提示；有值时左侧显示错误态',
      results:
        'array - 候选论文数组，优先基于 search_papers.results 增补字段后传入；每项支持 title、authors、year、venue、abstract、sourceUrl/url、pdfUrl、doi、citationCount、aiRecommendationReason、aiContentSummary、relevanceScore(0-100整数)、journalMetrics',
      resultsJson: 'string(可选) - 与 results 等价的 JSON 字符串'
    }
  },
  {
    name: 'references_import_corpus_preview',
    description:
      '预览批量导入文献语料，支持 Zotero/CSL JSON 或 PDF 文件。只解析元数据、去重、写入 batch 产物，不写 references 数据库，不调用 AI/OCR。',
    parameters: {
      sourceType: 'string - zotero_json | pdf_folder',
      sourcePath: 'string - JSON 文件、PDF 文件或兼容旧流程的文件夹绝对路径'
    }
  },
  {
    name: 'references_import_corpus_commit',
    description:
      '提交批量导入预览结果。按 DOI 优先、规范化标题其次去重；命中已有文献只补全缺失字段；单篇 PDF 挂接失败不会回滚整批。',
    parameters: {
      batchId: 'string - preview 返回的 batchId',
      selectedCandidateIds: 'string[](可选) - 仅提交指定候选；不传则提交全部可用候选',
      selectedCandidateIdsJson: 'string(可选) - 与 selectedCandidateIds 等价的 JSON 字符串',
      parsePdf: 'boolean(可选，兼容旧流程) - 是否提交后立刻准备 Markdown，默认 false；普通批量导入不要开启',
      overwriteExisting: 'boolean(可选) - 是否覆盖已有非空字段，默认 false'
    }
  },
  {
    name: 'references_get_corpus_import_batch',
    description: '读取批量导入 batch manifest；未传 batchId 时读取最近一次 batch。',
    parameters: {
      batchId: 'string(可选) - 批量导入 batchId'
    }
  },
  {
    name: 'references_export_corpus_rejection_log',
    description: '读取或导出批量导入 rejection_log.yaml，便于人工修复不可导入或需补全项。',
    parameters: {
      batchId: 'string(可选) - 批量导入 batchId；不传则读取最近一次 batch',
      outputPath: 'string(可选) - 如需另存为，传目标绝对路径'
    }
  },
  {
    name: 'writing_save_revision_matrix',
    description:
      '保存审稿返修 traceability matrix。每条必须包含 reviewer comment、action plan、changed location、response status、verification status。',
    parameters: {
      matrixId: 'string(可选) - 矩阵ID；不传则新建',
      title: 'string(可选) - 矩阵标题',
      items: 'array(可选) - 返修条目数组',
      itemsJson: 'string(可选) - 与 items 等价的 JSON 字符串'
    }
  },
  {
    name: 'writing_check_citation_integrity',
    description:
      '确定性检查 LaTeX 工程的引用完整性：展开 \\input/\\include，核对每个 \\cite 是否有 .bib/\\bibitem 条目、未被引用的条目、重复键/重复标题、缺 DOI 与缺必填字段；返回 verifyRecords 供 citation_verify_bundle 在线核对。可选把结果并入 geng 投稿前自查的 findings.json。不调用 AI。',
    parameters: {
      texPath: 'string(可选) - 主 .tex 绝对路径；不传则用 itemId 或项目主写作子项的 main.tex',
      itemId: 'string(可选) - 写作子项ID',
      bibPaths: 'string[](可选) - 额外的 .bib 绝对路径（主文件里没写 \\bibliography 时用）',
      findingsPath:
        'string(可选) - geng_check.py data 产出的 findings.json 绝对路径；传入后把引用问题以 cite-XXXX 追加进去（重复运行会替换旧的 cite 条目）'
    }
  },
  {
    name: 'writing_export_research_document',
    description:
      '把会话里写好的研究文档（Markdown）确定性导出到项目 papers/ 下对应文件夹，可同时生成 .md / .docx / .tex / .pdf；也可把已有 HTML 报告（如 geng 缺 reportlab 时生成的 report.html）转成 PDF。不调用 AI，不改写内容。',
    parameters: {
      kind: 'string - presubmission_check | response_letter | mock_review | literature_review | format_check（决定输出文件夹）',
      title: 'string(可选) - 文档标题',
      markdown: 'string(可选) - 文档正文 Markdown（与 htmlPath 至少给一个）',
      htmlPath: 'string(可选) - 已有 HTML 报告绝对路径，只转 PDF',
      latex: 'string(可选) - 已写好的 LaTeX 全文；给了就直接写 .tex，不从 Markdown 转换',
      formats: 'string[](可选) - md / docx / tex / pdf，默认 md+docx+pdf（只给 htmlPath 时默认 pdf）',
      fileStem: 'string(可选) - 文件名（不含扩展名），默认 标题-时间戳'
    }
  },
  {
    name: 'writing_check_format',
    description:
      '确定性检查论文格式（默认"通用学位论文"规则，可用学校规则覆盖）：标题层级跳级/过深、图表是否有题注/编号/\\label 且在正文被引用、图题在下表题在上、\\cite 是否都有条目、参考文献是否都被引用、GB/T 7714 样式与文献类型标识、中英文摘要/关键词/目录/致谢、纸张/页边距/字号。LaTeX 读源码（展开 \\input）；Word 只检查文本能判断的部分。不调用 AI，不修改文件。',
    parameters: {
      texPath: 'string(可选) - 主 .tex 绝对路径；不传则用 itemId 或项目主写作子项的 main.tex',
      itemId: 'string(可选) - 写作子项ID',
      docxPath: 'string(可选) - 检查 Word 文件（.docx 绝对路径）时传入',
      profile: 'string(可选) - 内置规则集：通用学位论文 | 开题报告',
      rulesPath:
        'string(可选) - 学校规则 JSON 绝对路径（只写与默认不同的字段）；不传时自动读取项目 papers/format-rules.json',
      rules: 'object(可选) - 直接传入的规则覆盖对象',
      writeRulesTemplate: 'boolean(可选) - 把当前规则写到项目 papers/format-rules.json 供学校修改（已有文件不覆盖）',
      bibPaths: 'string[](可选) - 额外的 .bib 绝对路径'
    }
  },
  {
    name: 'references_export_bibtex',
    description:
      '把项目文献库（全部或指定 refIds）确定性导出为 .bib：有现成 BibTeX 的沿用，没有的按标题/作者/年份/期刊/DOI 生成，键保证唯一；返回每篇的 key、是否有解析全文。文献综述只能用这些 key 引用。不调用 AI，不联网补全。',
    parameters: {
      refIds: 'string[](可选) - 只导出这些文献；不传则导出整个文献库',
      outputPath: 'string(可选) - 输出 .bib 绝对路径；默认写到主写作子项文件夹的 literature_review.bib',
      itemId: 'string(可选) - 写作子项ID，用于确定默认输出文件夹'
    }
  },
  {
    name: 'writing_split_reviewer_comments',
    description:
      '把审稿意见原文确定性拆成编号条目（识别 Reviewer #1 / Referee 2 / Editor / 审稿人一 等标题，和 Comment 1 / 意见1 / (1) / 1. 等编号），每条原文逐字保留并分配 id（R1.3、E.1）；结果存成 JSON 放在 papers/review-response/。支持直接粘贴文本或读取 txt/md/docx/pdf。不调用 AI。',
    parameters: {
      text: 'string(可选) - 审稿意见原文（用户粘贴的内容原样传入，不要改写或删节）',
      filePath: 'string(可选) - 审稿意见文件绝对路径（.txt / .md / .docx / .pdf）'
    }
  },
  {
    name: 'writing_export_response_letter',
    description:
      '按拆分结果生成逐条回复信：每条审稿意见原文由工具从 commentsPath 逐字引用，模型只按 id 提交回复与稿件改动位置；导出 .docx / .tex / .md 到 papers/review-response/，并同步保存返修追踪矩阵。默认有意见未回复时拒绝导出。不调用 AI。',
    parameters: {
      commentsPath: 'string - writing_split_reviewer_comments 返回的 commentsPath',
      responses:
        'array - [{ id: "R1.1", response: "回复正文", changes?: [{ location: "第3.2节第2段 / 表2", text?: "改后的稿件原文" }], status?: "addressed|declined|needs_author|planned" }]',
      responsesJson: 'string(可选) - 与 responses 等价的 JSON 字符串',
      title: 'string(可选) - 信件标题，默认 Response to Reviewers / 审稿意见回复',
      manuscriptTitle: 'string(可选) - 稿件题目',
      manuscriptId: 'string(可选) - 稿件编号（只填用户提供或来信里写明的）',
      opening: 'string(可选) - 开头致谢段',
      closing: 'string(可选) - 结尾段',
      language: 'string(可选) - en | zh，决定固定标签的语言，默认 en',
      formats: 'string[](可选) - docx / tex / md / pdf，默认 docx+tex+md',
      allowMissing: 'boolean(可选) - 允许有未回复条目时先导出草稿（标【待回复】）',
      saveMatrix: 'boolean(可选) - 是否同步保存返修追踪矩阵，默认 true',
      matrixId: 'string(可选) - 更新已有返修矩阵'
    }
  },
  {
    name: 'journals_get_innovation_context',
    description: '读取当前项目可用于期刊智能匹配的创新内容上下文，不做 AI 推理。',
    parameters: {
      projectId: 'string(可选) - 项目ID；默认使用当前会话项目'
    }
  },
  {
    name: 'journals_external_search',
    description: '对给定 queries 做真实外部期刊证据检索，返回 OpenAlex / Crossref / Brave Search 聚合结果。',
    parameters: {
      queries: 'string[] - 检索 query 列表',
      perQuery: 'number(可选) - 每条 query 的结果数量，默认6'
    }
  },
  {
    name: 'journals_search_official_site',
    description: '为指定期刊做确定性官网/投稿入口/作者指南搜索，返回候选链接和可点击 Markdown；不做 AI 推理。',
    parameters: {
      journalName: 'string - 期刊名称',
      issn: 'string(可选) - 期刊 ISSN 或 EISSN；提供后先按 ISSN 从 OpenAlex 期刊记录取官网，结果最可靠',
      query: 'string(可选) - 自定义检索 query；默认使用 "<期刊名> official site submission"',
      maxResults: 'number(可选) - 返回候选数量，默认5，最多8'
    }
  },
  {
    name: 'journals_resolve_recommendations',
    description: '把候选期刊列表与本地期刊数据库做核验和解析，不做 AI 推理。',
    parameters: {
      candidates:
        'array - 候选期刊数组，元素至少包含 journal，可附带 reason / difficulty / fitScore / evidence / officialLinks；其中 reason / difficulty / evidence 属于用户可见解释字段，除期刊名、论文题名、DOI、ISSN 等原文信息外，必须使用当前 EasyIdea 用户语言',
      candidatesJson: 'string(可选) - 与 candidates 等价的 JSON 字符串'
    }
  },
  {
    name: 'journals_apply_smart_match_results',
    description: '把已核验的期刊智能匹配结果同步到左侧 UI，并写入 journals 会话级视图状态。',
    parameters: {
      contextLabel: 'string(可选) - 本次智能匹配的来源标签，如“一秒写作”',
      matched:
        'array - 已核验匹配成功的期刊数组；可附带 officialLinks / officialUrl / website / homepage / submissionUrl / authorGuidelinesUrl；recommendationReason / recommendationDifficulty / recommendationEvidence 会直接展示给用户，除期刊名、论文题名、DOI、ISSN、指标标签等原文信息外，必须使用当前 EasyIdea 用户语言',
      matchedJson: 'string(可选) - 与 matched 等价的 JSON 字符串',
      missing: 'string[](可选) - 未在数据库中找到的期刊名列表',
      resultTotal: 'number(可选) - 匹配结果总数；默认等于 matched.length'
    }
  },
  {
    name: 'journals_ai_disclosure_checklist',
    description:
      '根据用户提供的期刊政策文本和 AI 使用情况生成确定性披露检查清单；无最新政策文本时只返回待核验/通用建议，不声称符合具体期刊政策。',
    parameters: {
      venue: 'string(可选) - 期刊或会议名称',
      policyText: 'string(可选) - 用户提供或已核验的最新政策文本',
      manuscriptType: 'string(可选) - primary research / review / systematic review 等',
      aiUsage: 'object|string(可选) - AI 使用环节、工具、版本、日期等结构化说明',
      accessDate: 'string(可选) - 政策访问日期'
    }
  },
  // 作者
  {
    name: 'authors_add',
    description: '添加作者',
    parameters: {
      name: 'string - 姓名',
      nameEn: 'string(可选) - 英文名',
      affiliation: 'string(可选) - 单位',
      affiliationEn: 'string(可选) - 英文单位',
      email: 'string(可选)',
      orcid: 'string(可选)',
      isCorresponding: 'boolean(可选) - 是否通讯作者',
      isSelf: 'boolean(可选) - 是否本人'
    }
  },
  {
    name: 'authors_update',
    description: '更新作者信息',
    parameters: {
      authorId: 'string - 作者ID',
      name: 'string(可选)',
      nameEn: 'string(可选)',
      affiliation: 'string(可选)',
      affiliationEn: 'string(可选)',
      email: 'string(可选)',
      isCorresponding: 'boolean(可选)'
    }
  },
  {
    name: 'authors_delete',
    description: '删除作者',
    parameters: { authorId: 'string - 作者ID' }
  }
]

/** 终端工具（编程模块可用） */
const TERMINAL_TOOLS: CrossToolDef[] = [
  {
    name: 'terminal_exec',
    description:
      '在集成终端中执行命令并返回输出（用户可在终端面板实时看到执行过程）。Windows 场景统一按 pwsh 语法组织命令。',
    parameters: {
      command: 'string - 要执行的命令',
      timeout: 'number(可选) - 超时毫秒数，默认30000'
    }
  },
  {
    name: 'terminal_exec_background',
    description:
      '在终端中启动后台/长时间运行的命令（如 npm run dev、监控进程等），不等待命令完成。Windows 场景统一按 pwsh 语法组织命令。',
    parameters: { command: 'string - 要执行的命令' }
  },
  {
    name: 'terminal_read',
    description: '读取终端最近的输出（用于检查后台命令状态）',
    parameters: { lastN: 'number(可选) - 读取最近N个字符，默认3000' }
  },
  {
    name: 'terminal_kill',
    description: '关闭终端（也可用于停止后台命令）',
    parameters: {}
  }
]

/** 各模块的修改工具（仅目标模块可用） */
const WRITE_TOOLS: Record<ModuleType, CrossToolDef[]> = {
  idea: [
    {
      name: 'idea_create_map',
      description: '创建一张新的灵感导图，并写入默认根节点。适用于当前项目还没有任何导图，或用户明确要求新建导图。',
      parameters: {
        title: 'string(可选) - 导图标题，默认 Map N',
        rootLabel: 'string(可选) - 根节点标题，默认使用项目名或“输入你的研究方向”'
      }
    },
    {
      name: 'idea_delete_map',
      description: '删除整张灵感导图。调用前必须先调用 idea_get_maps，并把返回结果中的 id 原样作为 mapId 传入。',
      parameters: {
        mapId: 'string - 导图ID，必须来自 idea_get_maps 返回结果的 id 字段'
      }
    },
    {
      name: 'idea_set_main_branch',
      description:
        '设置或清除主支路。调用前必须先调用 idea_get_maps / idea_get_all_nodes 获取真实 mapId 和 nodeId；clear=true 或不传 nodeId 表示清除主支路。',
      parameters: {
        mapId: 'string - 导图ID，必须来自 idea_get_maps 返回结果的 id 字段',
        nodeId: 'string(可选) - 要设为主支路的节点ID；为空时可配合 clear=true 清除',
        clear: 'boolean(可选) - 是否清除当前主支路'
      }
    },
    {
      name: 'idea_add_node',
      description:
        '向灵感导图添加新节点。研究方向/头脑风暴必须创建带 blocks 参数的方向聚合节点；文献解读、研究方案、论文创造、深入研究、多节点组合/比较等结构化结果默认应创建 1 个带 blocks 的聚合节点，减少画布平铺。',
      parameters: {
        mapId: 'string - 导图ID',
        parentId: 'string - 父节点ID',
        label: 'string - 节点标题；必须使用当前 EasyIdea 用户语言概括，未提供用户语言时默认中文',
        description:
          'string - 节点描述(可选)；必须使用当前 EasyIdea 用户语言撰写。不要把英文论文 abstract 或检索结果原文直接粘贴进节点描述，应改写为当前用户语言的摘要、依据和风险说明',
        blocks:
          'array<object>(可选) - 节点内部复合块。研究方向/头脑风暴必须真实传入 blocks 参数，不要只把 blocks 内容写在 description 或最终回复里；每个方向节点至少包含问题背景/可发表问题、核心方法/技术路线、其它应用场景结合、潜在改进点、关键实验或评价指标、代表论文依据与风险。强烈推荐用于文献解读、研究方案、完整论文/方案、多节点组合/比较等聚合节点，减少画布节点数量。blocks 只允许一层同级内部块，禁止使用 children/blocks 嵌套子块；如果需要可见分支，请创建真实外部画布节点或使用 idea_split_block。每个类别只创建 1 个块：block.title 写类别名(如"研究背景与问题定义")，block.detail 写该类别的完整实质内容、block.summary 写一句话概要；严禁为同一个类别再额外创建一个只有标题、detail 等于或仅重复 title 的占位/空块——这会在画布上产生重复的空节点。每个 block 的 detail 必须是实质内容，不得等于 title 或留空。文献解读常用块：研究问题定义、核心方法、关键实验、主要结论、局限性、可延展研究点；方案常用块：问题定义、技术路线、实验计划、数据与代码、论文结构、时间安排、风险与补救。每项包含 id(可选)、title、summary、detail、color、annotation、relatedPapers',
        relatedPapers:
          'array(可选) - 相关真实论文元数据，优先直接使用 search_papers.results 中的字段；每项包含 title、authors、year、venue、abstract、sourceUrl/url、pdfUrl、doi、citationCount，便于节点详情渲染为可点击文献卡片'
      }
    },
    {
      name: 'idea_edit_node',
      description: '修改灵感导图中已有节点的内容；annotation 传空字符串可清除节点批注',
      parameters: {
        mapId: 'string - 导图ID',
        nodeId: 'string - 节点ID',
        label: 'string(可选) - 必须使用当前 EasyIdea 用户语言概括，未提供用户语言时默认中文',
        description:
          'string(可选) - 必须使用当前 EasyIdea 用户语言撰写。不要把英文论文 abstract 或检索结果原文直接粘贴进节点描述，应改写为当前用户语言的摘要、依据和风险说明',
        annotation:
          'string(可选) - 传空字符串可清除批注；批注处理成功后必须清空对应节点 annotation；非空批注必须使用当前 EasyIdea 用户语言',
        blocks:
          'array<object>(可选) - 按 block.id 局部更新或追加节点内部复合块，不需要传完整 blocks；未传入的旧 block 会保留。传入已有 block 时，非空 summary/detail 会覆盖旧内容，只有 id/title 或空 summary/detail 的占位块不会清空旧内容；传空数组 [] 才会清空全部 blocks。用于补充研究方向、文献解读、研究方案、论文创造、组合比较等聚合节点内部块。blocks 只允许一层同级内部块，禁止使用 children/blocks 嵌套子块；选中内部块要求丰富时，应只传要修改的该块 id 并改写 summary/detail，或创建真实外部画布节点。每项包含 id(可选)、title、summary、detail、color、annotation、relatedPapers',
        relatedPapers:
          'array(可选) - 替换节点的相关真实论文元数据；每项包含 title、authors、year、venue、abstract、sourceUrl/url、pdfUrl、doi、citationCount'
      }
    },
    {
      name: 'idea_split_block',
      description: '将某个节点内部持久化 block 拆成真实画布子节点，并迁移该 block 相关连线。纯数据转换，不生成内容。',
      parameters: {
        mapId: 'string - 导图ID',
        nodeId: 'string - 所属节点ID',
        blockId: 'string - 要拆分的内部块ID'
      }
    },
    {
      name: 'idea_delete_node',
      description: '删除灵感导图中的节点，并一并删除该节点下的整个子树',
      parameters: {
        mapId: 'string - 导图ID',
        nodeId: 'string - 要删除的节点ID'
      }
    }
  ],
  coding: [
    {
      name: 'coding_generate_and_verify',
      description:
        '根据直接给出的完整源码创建代码文件，并执行基础语法检查/可选运行验证。不再接受自然语言需求，也不会在工具内部再次调用 AI。',
      parameters: {
        fileName: 'string(可选) - 目标文件名，默认 baseline_experiment.py',
        content: 'string - 直接写入并验证的完整源码。若不是源码，工具会直接报错并要求先由 AI 自己生成代码。'
      }
    },
    {
      name: 'coding_graph_analyze',
      description:
        '全量分析当前一秒编程本地 workspace 并生成代码知识图谱。不调用 AI，只做确定性扫描、解析、建图和落盘。',
      parameters: {
        force: 'boolean(可选) - 是否强制重新分析'
      }
    },
    {
      name: 'coding_create_file',
      description: '在编程模块中创建新文件',
      parameters: {
        fileName: 'string - 新文件路径；优先传相对当前 workspace 根目录的路径，也接受位于当前 workspace 内的绝对路径',
        content: 'string - 文件内容'
      }
    },
    {
      name: 'coding_edit_file',
      description:
        '安全修改编程模块中已有文件：默认只做 oldContent/newContent 局部替换，不会把 content 当作整文件覆盖。普通代码编辑优先使用 OpenCode 原生 Read/Edit/MultiEdit/Write 或 Bash/PowerShell。',
      parameters: {
        filePath: 'string - 现有文件完整绝对路径',
        oldContent: 'string - 要被替换的原始片段，必须精确匹配；先读取目标文件后再传',
        newContent: 'string - 替换后的新片段',
        replaceEntireFile: 'boolean(可选) - 只有确认要覆盖整个文件时传 true',
        content: 'string(可选) - replaceEntireFile=true 时的完整文件内容；不要把局部补丁放在这里'
      }
    },
    {
      name: 'coding_graph_patch_files',
      description:
        '把已由 OpenCode/工具/用户完成的文件变更增量同步进代码知识图谱。不调用 AI，只做确定性增量解析与写入；图谱不存在时不会自动全量扫描。',
      parameters: {
        files: 'string[] - 已变更文件路径列表，可传绝对路径或 workspace 相对路径',
        mutation: 'string(可选) - create/edit/delete/rename/save/upload/paste'
      }
    },
    {
      name: 'coding_graph_apply_semantics',
      description:
        '写入当前可见 OpenCode 会话已经生成好的结构化图谱语义信息。不调用 AI，只做确定性 nodeId、长度、数组大小和 schema 校验后写入。',
      parameters: {
        nodes:
          'array|string(可选) - 结构化节点语义补丁数组；每项含 nodeId、summary、description、tags、layer、importance，可传 JSON 字符串',
        layers: 'array|string(可选) - 结构化分层数组；每项含 id、title、description、nodeIds，可传 JSON 字符串',
        tour: 'array|string(可选) - 结构化阅读路径数组；每项含 id、title、reason、nodeIds、order，可传 JSON 字符串'
      }
    },
    {
      name: 'coding_graph_delete',
      description:
        '删除当前一秒编程 workspace 的本地代码知识图谱缓存。不调用 AI，只做确定性 .easyidea/code-graph 删除。',
      parameters: {}
    }
  ],
  writing: [
    {
      name: 'writing_set_template',
      description:
        '为写作模块指定子项设置模板，可选地同步把 main.tex 替换为模板初稿；支持内置模板、TeX 发行版模板和项目自定义模板',
      parameters: {
        itemId: 'string - 写作子项ID',
        templateId: 'string - 模板ID，内置模板如 plain / ieee，也支持 texdist:xxx 和 custom:xxx',
        replaceContent: 'boolean(可选) - 是否用模板默认内容覆盖 main.tex，默认 false'
      }
    },
    {
      name: 'writing_compile_latex',
      description:
        '编译写作模块 LaTeX 文稿，返回 success / errors / warnings / log 摘要，以及 timedOut / diagnosisCode / diagnosisMessage / diagnostics 等诊断字段；成功后会自动打开对应写作子项、主文档和 PDF 预览，便于用户直接继续编辑。',
      parameters: {
        itemId: 'string - 写作子项ID',
        recipe: 'string(可选) - latexmk / pdflatex / xelatex / lualatex，默认根据模板自动推断'
      }
    },
    {
      name: 'writing_commit_pdf_annotation_changes',
      description:
        '提交一轮 PDF 批注处理结果：删除已处理的用户批注，并生成对应 AI 改动标记。仅用于 PDF 批注闭环；必须在真实修改 LaTeX 且编译完成后调用，最终自然语言回复里不要再输出 changes JSON。',
      parameters: {
        itemId: 'string - 写作子项ID',
        pdfPath: 'string - 当前批注对应 PDF 的绝对路径',
        changes: 'array(可选) - 每项包含 annotationId(string), summary(string), details(string, 可选)；优先直接传数组',
        changesJson: 'string(可选) - 与 changes 等价的 JSON 字符串；当模型不方便直接传数组时使用'
      }
    },
    {
      name: 'writing_docx_get_live_sessions',
      description:
        '列出当前 EasyIdea DOCX Workbench 中已打开的 live DOCX session，并可检查指定 filePath 是否已打开；只读 session 注册表，不读取 DOCX 文件，不调用 AI。用于决定当前 DOCX 应走 live writing_docx_* 工具还是通用 Office DOCX Skill。',
      parameters: {
        filePath: 'string(可选) - 要检查的 .docx 文件完整绝对路径'
      }
    },
    {
      name: 'writing_docx_get_capabilities',
      description:
        '获取当前 EasyIdea DOCX Workbench 支持的原生动作能力，返回动作列表、是否会修改文档、live/offline 支持和 runtimeReady；只读，不解析源 DOCX，不调用 AI。',
      parameters: {
        filePath: 'string(可选) - 要检查的 .docx 文件完整绝对路径',
        includeRuntimeProbe: 'boolean(可选) - 是否要求 live runtime 做方法探测'
      }
    },
    {
      name: 'writing_docx_begin_offline_transaction',
      description:
        '为 DOCX 直接修改开启检查点事务（checkpoint）：文件已在 EasyIdea Word 编辑器打开时，在编辑器内建立检查点并临时锁定用户输入（AI 写入会立即显示、每步可撤销），未打开时在内存中打开该文件副本；同时把右键“加入聊天”的 runtimeSelectionId 解析为段落 locator（recommendedLocator）。只做确定性生命周期控制，不调用 AI，不解包、不重载。除润色/降重复率/降 AI 率/导入报告标注这类固定审阅候选外，普通 Word 修改即使是 plainText 也应使用 workflowKind:"direct_edit" 开启本工具，然后用 docx.offline.text.replaceByLocator 直接写正文，或用 docx.offline.text.formatByLocator 修改格式；公式、编号公式、表格 cell/range 修改也必须先调用本工具，而不是要求用户移动光标。固定审阅的全文/每段候选预览不需要开事务：先用 writing_docx_list_targets 分页处理预建目标；没有目标时直接用 writing_docx_offline_get_structure({ filePath }) 只读读取段落 locator。事务 30 分钟未提交会自动回滚，本轮对话结束时未提交的事务也会被回滚。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径；打开 live session 时会先 flush/export 最新内容',
        workflowKind:
          'string(可选) - direct_edit / review_candidate；普通 Word 修改传 direct_edit，润色/降重/降 AI/report 候选不应开启 direct offline',
        runtimeSelectionId: 'string(可选) - 来自加入聊天/选区的 rsel-* 锚点，用于恢复选区并解析 selectedEquation',
        targetId: 'string(可选) - DOCX target id，用于记录事务上下文',
        sourceText: 'string(可选) - 选中文本/公式预览；runtimeSelectionId 不可用时用于离线结构匹配',
        contentKind: 'string(可选) - 选区结构类型，如 equationInTable/tableCell',
        equationContext: 'object(可选) - get_context 或加入聊天锚点中的公式结构上下文',
        tableContext: 'object(可选) - get_context 或加入聊天锚点中的表格结构上下文',
        reason: 'string(可选) - 本次事务原因'
      }
    },
    {
      name: 'writing_docx_offline_get_structure',
      description:
        '读取 DOCX 结构索引（只读，不调用 AI）：传 transactionId 读取事务中的最新内容，或只传 filePath 直接只读读取（无需开事务；文件已打开时读取编辑器中的最新内容，含未保存修改）。paragraphs[] 带 paraId、paragraphIndex、text 与 locator={paraId, paragraphIndex, range:{start,end}（段内偏移）, text, hash}，可直接用于逐段处理；用 paragraphOffset + paragraphLimit（≤200）分页，结果带 hasMore/nextParagraphOffset；tables[] 用 tableLimit 限制数量；equations[] 含 equationIndex、equationNumberText、tableIndex、rowIndex、equationColumnIndex、numberColumnIndex、locator，按 query/sourceText 优先排序。不要在活动事务中写 live 候选批注。',
      parameters: {
        transactionId: 'string(可选) - begin_offline_transaction 返回的事务 ID',
        filePath: 'string(可选) - 未开启事务时读取关闭 DOCX 的结构；live 修改优先传 transactionId',
        sourceText: 'string(可选) - 选中文本/公式预览，用于解析 selectedEquation',
        query: 'string(可选) - 公式编号、公式片段或附近文本，用于解析 selectedEquation',
        limit: 'number(可选) - 返回公式候选数量，默认 30；selectedEquation 总是优先返回',
        includeAll: 'boolean(可选) - 一次返回最多 200 段（默认每页 80 段）',
        paragraphOffset: 'number(可选) - 段落分页起点，默认 0；用上一页返回的 nextParagraphOffset 翻页',
        paragraphLimit: 'number(可选) - 每页段落数，默认 80，最多 200',
        tableLimit: 'number(可选) - 返回表格数量上限，默认 20',
        equationLimit: 'number(可选) - 返回公式数量上限，默认 30'
      }
    },
    {
      name: 'writing_docx_offline_execute_action',
      description:
        '在 DOCX 检查点事务中执行确定性文档 action（文件已打开时直接作用于编辑器，每个 action 是一个可撤销步骤）。支持 docx.offline.text.replaceByLocator、docx.offline.text.replaceManyByLocator（单次最多 20 条）、docx.offline.text.formatByLocator、docx.offline.text.appendParagraphs / insertParagraphs、docx.offline.header.set、docx.offline.footer.set、docx.offline.equation.replaceByLocator、docx.offline.equation.insertAfterLocator、docx.offline.table.cell.set、docx.offline.table.range.replace、docx.offline.validate。locator 为段落相对定位 {paraId 或 paragraphIndex, range:{start,end}（段内偏移）}，并建议同时传 sourceText（先精确、再宽松匹配空白/破折号/全角括号）；locator.hash 可用于检测段落是否已变。输入必须是 OpenCode 已生成好的文本、latex/mathml/omml 或结构化表格内容；工具不调用 AI，不会把公式写成普通文本。润色、降重复率、降 AI 率、导入报告标注处理等固定审阅候选不得使用 replaceByLocator 或 replaceManyByLocator，必须改用 writing_docx_save_revision 生成候选（修订 + 候选预览批注）；普通文本修改不得使用 rewrite/propose 候选动作。替换范围内的域（如引用编号域）、公式、图片、脚注引用会被原位保留并在 preservedAtoms 中列出；若 replacementText 又写了这些内容会造成重复，需复查。新增整段/整节正文用 docx.offline.text.appendParagraphs 或 insertParagraphs（args.text 多行分段；# / ## / ### 为 1-3 级标题，@title/@authors/@abstract/@keywords/@caption/@ref 行标记，单独一行 $$latex$$ (编号) 为公式，Markdown 表格转为 Word 表格；可传 locator/afterParaId 指定插入位置，缺省追加到正文末尾），不要用 save_revision 灌大段、也不要手改 XML。格式修改必须用 formatByLocator，不得把格式参数塞进 replace。页眉/页脚：精确修改单个 section 用 sectionIndex:4，多个用 sectionIndexes:[4,7]，不传则全部 section；禁止 sectionScope:"section:4"。按页号修改页眉页脚时，必须先用 writing_docx_execute_action 的 word.page.resolve（仅在编辑器打开时可用）得到 sectionIndexes；严禁根据标题、目录或文本片段猜 section。结果必须检查校验字段：直接文本替换需 candidateCreated:false、commentCreated:false、replacementVerified:true、originalTextRemoved:true、exactRangeVerified:true、locationVerified:true；格式需 formatVerified、selectionTextPreserved、allTargetRunsFormatted 为 true；公式需 mathObjectVerified、numberPreserved 不为 false；表格需 cellVerified；页眉页脚需 exactSectionTargetVerified 且 requestedSectionIndexes 与 appliedSectionIndexes 一致。changed:false 不算成功。',
      parameters: {
        transactionId: 'string - begin_offline_transaction 返回的事务 ID',
        action:
          'string - docx.offline.text.replaceByLocator / docx.offline.text.replaceManyByLocator / docx.offline.text.appendParagraphs / docx.offline.text.formatByLocator / docx.offline.header.set / docx.offline.footer.set / docx.offline.equation.replaceByLocator / docx.offline.equation.insertAfterLocator / docx.offline.table.cell.set / docx.offline.table.range.replace / docx.offline.validate',
        args: 'object|string(可选) - action 参数；直接文本示例 {"workflowKind":"direct_edit","rewriteText":"原完整句","replacementText":"新完整句","targetId":"..."}；批量文本示例 {"workflowKind":"direct_edit","replacements":[{"replacementText":"段1新文","range":{"start":0,"end":10}},{"replacementText":"段2新文","locator":{"paragraphIndex":1,"range":{"start":11,"end":21}}}]}，单次最多 20 条；页眉示例 {"sectionIndex":4,"variants":"all","text":"第3章 标题","paragraph":{"alignment":"center"},"fontFamily":"宋体","fontSize":"小五","preserveExistingFormat":true,"verify":true}；公式示例 {"locator":{"equationNumberText":"(2-7)","tableIndex":0,"rowIndex":3,"equationColumnIndex":1},"latex":"X=...","preserveEquationNumber":true}；表格示例 {"tableIndex":0,"rowIndex":1,"columnIndex":2,"text":"新内容"}'
      }
    },
    {
      name: 'writing_docx_commit_offline_transaction',
      description:
        '提交 DOCX 检查点事务：文件已打开时通过编辑器自身的保存写盘（用户未保存的修改一并保留），未打开时校验后原子写盘（旧版本自动备份到应用数据目录）。失败时事务保持打开，可重试提交或取消；不调用 AI。',
      parameters: {
        transactionId: 'string - begin_offline_transaction 返回的事务 ID'
      }
    },
    {
      name: 'writing_docx_abort_offline_transaction',
      description:
        '放弃 DOCX 检查点事务：把文档回滚到 begin 时的检查点并解除编辑器锁定（检查点之前用户未保存的修改会保留）；不写盘，不调用 AI。支持 transactionId；若只知道 filePath，也可用于恢复锁定。',
      parameters: {
        transactionId: 'string(可选) - begin_offline_transaction 返回的事务 ID',
        filePath: 'string(可选) - 当前打开的 DOCX 完整路径；transactionId 缺失时用于查找活动事务',
        sessionId: 'string(可选) - DOCX workbench sessionId；transactionId 缺失时用于查找活动事务',
        reason: 'string(可选) - 放弃原因'
      }
    },
    {
      name: 'writing_docx_unlock_offline_edit',
      description:
        '强制结束 DOCX 检查点事务：回滚到检查点并解除编辑器锁定。AI 开启事务后如果决定不修改、执行失败、最终回复前仍有事务，必须调用本工具或 abort 工具；编辑器锁定遮罩上的“取消并解除锁定”按钮走同一路径。不会调用 AI。',
      parameters: {
        transactionId: 'string(可选) - 活动事务 ID',
        filePath: 'string(可选) - 当前打开的 DOCX 完整路径',
        sessionId: 'string(可选) - DOCX workbench sessionId',
        reason: 'string(可选) - 解锁原因'
      }
    },
    {
      name: 'writing_docx_get_offline_transaction',
      description:
        '检查当前 DOCX 是否存在活动离线事务锁。最终回复用户前若刚使用过 begin_offline_transaction，可用它确认 transactionOpen:false；writing_docx_save_revision 或其它 live 候选/批注写入前也必须确认没有活动事务；不调用 AI。',
      parameters: {
        transactionId: 'string(可选) - 活动事务 ID',
        filePath: 'string(可选) - 当前打开的 DOCX 完整路径',
        sessionId: 'string(可选) - DOCX workbench sessionId'
      }
    },
    {
      name: 'writing_docx_execute_action',
      description:
        '通过 DOCX Native Action Bus 执行确定性 Word live 动作，主要用于页眉页脚、图片、批注、审阅显示、页面设置、只读结构读取和兼容探测；不得让工具内部调用 AI。AI 改写流程禁止用本工具调用 docx.text.rewritePreview、word.findReplace 或 word.revision.*；这些动作会绕过 DOCX 写回路由。固定审阅任务必须改用 writing_docx_save_revision；普通 Word 文本替换必须改用离线 direct transaction 和 docx.offline.text.replaceByLocator；格式修改必须改用 docx.offline.text.formatByLocator。公式/表格的写入首选不是本工具的 live mutation，而是 writing_docx_begin_offline_transaction → writing_docx_offline_get_structure → writing_docx_offline_execute_action → writing_docx_commit_offline_transaction；只有兼容探测或明确非复杂结构时才可调用 word.equation.* / word.table.* live action，且 verifiedSupport:false 或任一校验字段为 false 时必须视为失败。页眉/页脚必须传结构化 args：sectionScope(current/all/final)、variants(all/allExisting/default/title/even)、text 或 runs[]、paragraph.alignment、fontFamily/fontSize/bold/italic/underline/color、preserveExistingFormat、verify。按页号修改页眉页脚时先调用 word.page.resolve({pageNumber/pageNumbers, includeHeaderFooter:true})，或在 word.header.set/word.footer.set 中传 pageNumber/pageNumbers 让服务先解析 live page → section/variant 再离线事务写入；禁止用标题、目录、lineIndex、搜索片段或猜测的当前页来决定 section。精确 section 修改必须用 sectionIndex 或 sectionIndexes，禁止 sectionScope:"section:4"；结果里的 requestedSectionIndexes 与 appliedSectionIndexes 必须完全一致，exactSectionTargetVerified 不能为 false。成功后只有 status:"success" 且 data.verified !== false、data.visibleVerified !== false、data.structureVerified !== false、data.formatVerified !== false、data.formatPreserved !== false、data.exactSectionTargetVerified !== false、data.mathObjectVerified !== false、data.locationVerified !== false、data.numberPreserved !== false、data.cellVerified !== false，且没有 data.runtimeWarning/diagnostics runtime warning，才能向用户声称完成；changed:false 不能被解释为等效成功。',
      parameters: {
        filePath:
          'string - .docx 文件完整绝对路径；文件打开时优先走 live session，关闭时可按动作能力使用 offline fallback',
        action:
          'string - 原生动作 id，例如 word.page.resolve / word.header.get / word.header.set / word.footer.get / word.footer.set / word.equation.getSelection / word.equation.list / word.equation.replaceSelection / word.equation.replaceByLocator / word.equation.insert / word.table.selection.get / word.table.cell.get / word.table.cell.set / word.table.range.replace / word.pageSetup.set；AI 改写流程不要传 docx.text.rewritePreview / word.findReplace / word.revision.*',
        args: 'object|string(可选) - 动作参数；页号解析示例 {"pageNumbers":[54,55],"includeHeaderFooter":true,"verify":true}；页眉/页脚示例 {"pageNumbers":[54,55],"text":"第5章 总结与展望","paragraph":{"alignment":"center"},"fontFamily":"黑体","fontSize":"小五","preserveExistingFormat":true,"verify":true} 或 {"sectionScope":"current","variants":"all","text":"成果","verify":true}；精确 section 示例 {"sectionIndex":4,"variants":"all","text":"第3章 标题","verify":true}；结果会返回 requestedSectionIndexes/appliedSectionIndexes/exactSectionTargetVerified/requestedFormat/formatVerified/formatReadback/preservedFormat/formatPreserved/structureVerified/structureReadback；可直接传对象，或传 JSON 字符串',
        allowOffline: 'boolean(可选) - 未打开 live session 时是否允许离线 DOCX 包 fallback，默认 true',
        requireLive: 'boolean(可选) - 是否要求必须走 live runtime'
      }
    },
    {
      name: 'writing_docx_save_revision',
      description:
        '只把固定审阅技能的结果写成 EasyIdea 候选：kind 必须是 ai_rate / plagiarism / polish，或来自导入重复率/AI率报告、润色目标。候选以作者“EasyIdea AI”的修订（tracked changes）加一条“候选预览”批注写入编辑器，写入后 target 为 revisionState:"pending"，proposalText 会保留，用户可点采纳或放弃（只处理该候选自己的修订）；成功结果只代表 candidateCount:1，不代表最终采纳正文。普通 Word 修改即使是 plainText 也不能使用本工具，必须走 writing_docx_begin_offline_transaction(workflowKind:"direct_edit") + docx.offline.text.replaceByLocator/replaceManyByLocator；格式修改走 docx.offline.text.formatByLocator。replacementText 应对应 writing_docx_get_context 返回的完整 text/rewriteText 范围，或 offline_get_structure paragraphs[].locator 对应的完整段落，而不是只处理 detectedText/sourceExcerpt 片段。全文/每段固定审阅润色：工作台已为每段预建 polish 目标（status:rewriting），用 writing_docx_list_targets({ filePath, kind:"polish", status:"rewriting", limit:5, offset:0 }) 分页，每个 targetId 调一次本工具，再从 offset:0 重新翻页；仅当没有目标时才用 writing_docx_offline_get_structure({ filePath }) 只读读取段落 locator（无需开事务），再传 locator + sourceText 调用本工具。每批最多 20 个候选写入。活动事务期间本工具会 blockedByOfflineTransaction:true 并拒绝创建候选。若上下文 contentKind 是 equation/equationInTable/tableCell/tableRange/image/field/toc/headerFooter/unknownComplex，本工具会 blockedByStructure:true 失败并返回 recommendedAction。replacementText 必须保留原文所有方括号引用编号（如 [29]、[15-17]），否则返回 docx_save_revision_missing_citations。该工具只操作当前打开的 DOCX，不调用 AI，replacementText 必须由当前 OpenCode 会话生成且非空；批量汇报候选数量只能使用返回的 candidateCount/createdCandidateTargetIds。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        targetId: 'string(可选) - DOCX comment/revision target id；处理报告标注时建议传',
        start: 'number(可选) - get_context 返回的 range.start；无 targetId 时也可作为起始 offset/range',
        end: 'number(可选) - get_context 返回的 range.end；无 targetId 时也可作为结束 offset/range',
        range:
          'object(可选) - {start,end}；writing_docx_get_context 返回的全文 plainText 偏移（offline_get_structure 的段内 range 请放在 locator.range）',
        locator:
          'object(可选) - offline_get_structure 返回的 paragraphs[].locator：{paraId, paragraphIndex, range（段内偏移）, text, hash}；无 targetId 时与 sourceText 一起用于确定性定位',
        sourceText:
          'string(可选) - 原文完整范围；无 targetId 时与 range/locator/contextBefore/contextAfter 一起用于 live plainText 校验',
        contextBefore: 'string(可选) - sourceText/range 前文；用于重复段落消歧',
        contextAfter: 'string(可选) - sourceText/range 后文；用于重复段落消歧',
        kind: 'string(可选) - ai_rate / plagiarism / polish',
        selectedKinds: 'string[] | string(可选) - ai_rate / plagiarism；无 targetId 时用于选择当前待处理标注',
        replacementText: 'string - 改写后的最终文本，只包含可替换正文，不能为空',
        allowPlainTextFallback:
          'boolean(可选) - 默认 false。只有用户明确要求无视结构风险时才可 true；结果会标 unsafeFallback:true，不能当作结构化成功。',
        summary: 'string(可选) - 简短说明本次修改要点，会进入 comment'
      }
    },
    {
      name: 'writing_docx_replace_image',
      description:
        '把当前打开的 EasyIdea DOCX Workbench 中右键加入聊天/当前选中的图片替换为指定图片；只调用 live editor API，不读取、不解包、不覆盖 .docx 二进制文件。用于图片生成或改图完成后把 imagePath/dataUrl 写回 Word 原图位置。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        imagePath: 'string(可选) - 生成后的图片绝对路径；与 dataUrl 二选一',
        dataUrl: 'string(可选) - base64 data:image URL；与 imagePath 二选一',
        imageSelectionAnchorId: 'string(可选) - 右键加入聊天时返回的 Live imageSelectionAnchorId，用于恢复原图片选择',
        width: 'number(可选) - 保持原图尺寸时可不传',
        height: 'number(可选) - 保持原图尺寸时可不传',
        replaceMode: 'string(可选) - DOCX Workbench replaceMode，默认 replace'
      }
    },
    {
      name: 'writing_docx_resolve_insert_position',
      description:
        '为当前打开的 DOCX 新增插图确定一个安全 live 插入位置。根据图号/图题/章节/附近文字在当前 DOCX 文本中做确定性匹配，并创建可用于 writing_docx_insert_image 的 targetId；找不到高可信位置时才让用户手动选择。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        figureLabel: 'string(可选) - 目标图号，例如 图5.3 / Figure 5.3',
        title: 'string(可选) - 图题或用户描述，例如 历史监测图',
        caption: 'string(可选) - 完整图注或插图说明',
        nearText: 'string(可选) - 期望插入位置附近的原文片段',
        section: 'string(可选) - 章节标题或编号',
        query: 'string(可选) - 用户原始插图需求'
      }
    },
    {
      name: 'writing_docx_get_structure',
      description:
        '只读当前打开 DOCX 的轻量结构索引，返回章节标题、图题、表题、公式候选 equations、相关文本片段和插图候选位置。用于让 AI 在无精确选区时自行读取文档结构、定位公式/表格/插图位置；公式候选包含 equationNumberText/locator/tableIndex/rowIndex/equationColumnIndex，可用于离线事务中的 docx.offline.equation.replaceByLocator。不选中文本、不滚动、不修改文档、不调用 AI。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        figureLabel: 'string(可选) - 目标图号，例如 图5.3 / Figure 5.3',
        title: 'string(可选) - 图题或用户描述，例如 历史监测图',
        caption: 'string(可选) - 完整图注或插图说明',
        nearText: 'string(可选) - 期望插入位置附近的原文片段',
        section: 'string(可选) - 章节标题或编号',
        query: 'string(可选) - 用户原始插图需求'
      }
    },
    {
      name: 'writing_docx_insert_image',
      description:
        '把生成后的图片以内联 Word 图片插入当前打开的 EasyIdea DOCX Workbench，并默认保持原图宽高比。优先提供 targetId 或 rsel-* selectionAnchorId/runtimeSelectionId；如果没有锚点，必须提供 figureLabel/title/caption/nearText/section/query 让工具先确定性解析插入位置，或让工具从 DataHub 生图记录中自动抽取图号/图题线索。只调用 live editor API，不读取、不解包、不覆盖 .docx 二进制文件，不退回盲目当前光标插入。用于 AI 生图后新增插图。插图成功后不要仅为图注调用 writing_docx_save_revision，除非用户明确要求改写选中文字。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        targetId: 'string(可选) - 来自加入聊天/当前选区的 live targetId；提供后会把图片插到该历史选区附近',
        selectionAnchorId: 'string(可选) - DOCX Workbench 历史选区锚点别名，必须是 rsel-*；不要传 targetId',
        runtimeSelectionId: 'string(可选) - DOCX Workbench 历史选区锚点，必须是 rsel-*；不要传 targetId',
        figureLabel: 'string(可选) - 无 targetId/rsel 时用于自动定位的图号，例如 图5.3 / Figure 5.3',
        title: 'string(可选) - 无 targetId/rsel 时用于自动定位的图题或描述',
        caption: 'string(可选) - 无 targetId/rsel 时用于自动定位的完整图注',
        nearText: 'string(可选) - 无 targetId/rsel 时用于自动定位的附近原文',
        section: 'string(可选) - 无 targetId/rsel 时用于自动定位的章节标题或编号',
        query: 'string(可选) - 无 targetId/rsel 时用于自动定位的用户原始需求',
        imagePath: 'string(可选) - 生成后的图片绝对路径；与 dataUrl 二选一',
        dataUrl: 'string(可选) - base64 data:image URL；与 imagePath 二选一',
        width: 'number(可选) - 插入宽度；只传一边时工具会按原图比例计算另一边',
        height: 'number(可选) - 插入高度；只传一边时工具会按原图比例计算另一边',
        replaceMode: 'string(可选) - DOCX Workbench replaceMode，默认 fit'
      }
    },
    {
      name: 'writing_docx_import_report',
      description:
        '确定性导入 PDF/DOCX 检测报告，将报告片段与当前打开 DOCX plain text 匹配，并写入 comments/targets；不调用 AI。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        reportPath: 'string - PDF/DOCX/DOC 检测报告绝对路径',
        kind: 'string - ai_rate / plagiarism'
      }
    },
    {
      name: 'writing_docx_ai_rate_begin_detection',
      description:
        '开始当前 live DOCX 的 AI率检测任务：读取 plain text、切分章节/片段、创建检测 job 留档，并为每个 chunk 附带确定性 traceFeatures 风险/缓和信号；不判断 AI 率、不调用 AI。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        title: 'string(可选) - 报告文献标题；未传则从正文/文件名推断',
        author: 'string(可选) - 报告作者；未传为未知'
      }
    },
    {
      name: 'writing_docx_ai_rate_record_result',
      description: '记录 OpenCode 对单个或一批 DOCX chunk 的 AI率判断结果。工具只校验和留档，不做模型判断、不调用 AI。',
      parameters: {
        jobId: 'string - begin_detection 返回的 jobId',
        chunkId: 'string - begin_detection 返回的 chunkId',
        sensitivity: 'string - low / medium / high',
        aigcValue: 'number - 0..1 的疑似 AIGC 值，由 OpenCode 判断',
        verdict: 'string - human / suspicious / ai',
        reason: 'string - 简短判断理由',
        signals: 'string[] | string(可选) - 2-5 个短标签，可传数组或逗号分隔字符串',
        results:
          'Array(可选) - 批量记录；每项包含 chunkId/sensitivity/aigcValue/verdict/reason/signals。传 results 时可省略顶层 chunk 字段'
      }
    },
    {
      name: 'writing_docx_ai_rate_export_report',
      description:
        '汇总 AI率检测 job，生成与 AIGC 写作报告结构兼容的 selectable-text PDF；不调用 AI。生成后应继续调用 writing_docx_import_report(kind:"ai_rate") 自动导入。',
      parameters: {
        jobId: 'string - begin_detection 返回的 jobId'
      }
    },
    {
      name: 'writing_docx_accept_target',
      description:
        '采纳当前打开 DOCX session 中仍处于 pending 的 EasyIdea 候选预览，并同步 target 状态；不调用 AI。仅在用户明确要求采纳时调用。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        targetId: 'string - DOCX 审阅目标 id'
      }
    },
    {
      name: 'writing_docx_reject_target',
      description:
        '放弃当前打开 DOCX session 中仍处于 pending 的 EasyIdea 候选预览，恢复原文并同步 target 状态；不调用 AI。仅在用户明确要求放弃时调用。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        targetId: 'string - DOCX 审阅目标 id'
      }
    },
    {
      name: 'writing_docx_retry_target',
      description:
        '把指定 DOCX target 重新标记为 rewriting 并记录用户再修改意见；不调用 AI。OpenCode 随后必须重新读取上下文并用 writing_docx_save_revision 重新生成绿色 AI 候选预览。',
      parameters: {
        filePath: 'string - .docx 文件完整绝对路径，必须已在一秒写作中打开',
        targetId: 'string - DOCX 审阅目标 id',
        notes: 'string - 用户再修改意见，不能为空'
      }
    },
    {
      name: 'writing_eipaper_save_proposal',
      description: '已废弃：EIPaper 已迁移为 DOCX。请先转换 .eipaper 文件，再使用 writing_docx_save_revision。',
      parameters: {
        filePath: 'string - .eipaper 文件完整绝对路径',
        targetId: 'string(可选) - EIPaper annotation id；处理报告标注时必须传',
        start: 'number(可选) - 无 targetId 时的正文起始 offset',
        end: 'number(可选) - 无 targetId 时的正文结束 offset',
        kind: 'string(可选) - ai_rate / plagiarism / polish；无 targetId 时用于创建临时标注',
        replacementText: 'string - 改写后的最终文本，只包含可替换正文',
        summary: 'string(可选) - 简短说明本次修改要点'
      }
    }
  ],
  report: [
    {
      name: 'report_save_html_slide',
      description:
        '小包保存单页 HTML-first 幻灯片并立即写入正式 deck。整套生成时首选：第1页 mode=replace，后续每页 mode=append；每次返回后再继续下一页，最后调用 report_get_slides 校验总页数。单页画布推荐直接写 1280px x 720px，不要在 px/pt/in 之间反复试错。不会调用 AI，不会写 slidesJson。',
      parameters: {
        itemId: 'string - 报告子项ID',
        styleId: 'string(可选) - report_get_styles 返回的风格ID；未传则使用当前 item.style 或 academic-blue',
        customStylePrompt: 'string(可选) - 当 styleId=custom 时使用的自定义风格提示',
        mode: 'string(可选) - replace | append，默认 append；整套重建的第一页必须传 replace',
        id: 'string(可选) - slide id',
        title: 'string(可选) - 页面标题；未传则从 h1/h2/h3 自动提取',
        html: 'string(可选) - 单页完整或片段 HTML；不要一次塞多页',
        htmlFilePath: 'string(可选) - 单页 HTML 文件绝对路径；当 html 较大时使用',
        speakerNotes: 'string(可选) - 本页演讲备注',
        slide: 'object|string(可选) - 与 id/title/html/htmlFilePath/speakerNotes 等价的单页对象，兼容旧 JSON 字符串'
      }
    },
    {
      name: 'report_save_html_deck',
      description:
        '保存 HTML-first 汇报 deck。AI 必须自己生成完整 slide HTML；本工具只做确定性保存、manifest/index/slides 写入与校验，不会再次调用 AI，也不会隐式同步 slidesJson。整套多页生成优先用 report_save_html_slide 逐页正式落库，避免大参数被 OpenCode 标记 Invalid。',
      parameters: {
        itemId: 'string - 报告子项ID',
        styleId: 'string(可选) - report_get_styles 返回的风格ID；未传则使用当前 item.style 或 academic-blue',
        customStylePrompt: 'string(可选) - 当 styleId=custom 时使用的自定义风格提示',
        mode: 'string(可选) - replace | append，默认 replace',
        slides:
          'array | string - 推荐传 slide 对象数组，不要把每页再 JSON.stringify；每项包含 id(可选)、title(可选)、html(完整或片段 HTML)或 htmlFilePath(绝对路径)、speakerNotes(可选)。工具兼容 JSON 字符串和数组元素为 JSON 字符串的旧形态。',
        sourceDir:
          'string(可选) - 当完整 deck 参数过大时，可传包含 slide*.html/NN*.html 的临时目录；工具会读取这些 HTML 并写入正式 deck/manifest/index/slides。',
        assets: 'array(可选) - deck 引用资产，元素包含 path 和 source(datahub/reference/file/generated)'
      }
    },
    {
      name: 'report_resync_html_deck_slides_json',
      description:
        '把当前 HTML deck 真源确定性同步为旧编辑态 slidesJson。仅在需要兼容旧编辑器或旧 slidesJson 工具时显式调用，不会再次调用 AI。',
      parameters: {
        itemId: 'string - 报告子项ID'
      }
    },
    {
      name: 'report_export_deck',
      description:
        '导出 HTML-first 汇报 deck。html 导出/打包 deck 真源；pdf 走 HTML 渲染；pptx 走 HTML deck 真源的真实 DOM/computedStyle 到 PowerPoint 的独立导出链，不读取 slidesJson fallback。不调用 AI。',
      parameters: {
        itemId: 'string - 报告子项ID',
        format: 'string - pptx | pdf | html',
        outputPath: 'string(可选) - 输出文件绝对路径；未传则写入 deck/exports'
      }
    },
    {
      name: 'report_save_ai_slides',
      description:
        'Legacy alias：保存旧结构化 slides JSON 并映射到历史编辑器模板。新一秒报告整套生成应使用 report_save_html_slide 逐页保存 HTML deck。',
      parameters: {
        itemId: 'string - 报告子项ID',
        aiSlidesJson:
          'string | object | array - 结构化幻灯片数据，优先传 JSON 字符串；figure.data 优先使用 asset（标准资产对象），imagePath 仅保留兼容；若目标PPT已有内容，必须显式携带 mode: "replace" 或 "append"；append 禁止包含 cover / contents / end'
      }
    },
    {
      name: 'report_insert_slide',
      description:
        'Legacy alias：向旧 slidesJson 模板化 PPT 追加单页。新 HTML-first deck 请优先用 report_save_html_slide(mode=append) 保存单页，或读取 report_get_deck 后用 report_replace_slide 替换整页。',
      parameters: {
        itemId: 'string - 报告子项ID',
        slideJson:
          'string | object - one AI slide JSON in the same single-page format used inside report_save_ai_slides.slides; supports compatible aliases like title / toc / thanks',
        insertIndex:
          'number(optional) - 0-based insert position; if omitted the tool chooses a sensible position based on slide type'
      }
    },
    // report_save_html_from_file removed - legacy structured slides are superseded by report_save_html_deck
    {
      name: 'report_update_notes',
      description: '更新报告模块指定子项的演讲稿',
      parameters: {
        itemId: 'string - 报告子项ID',
        speakerNotesJson:
          'string - JSON数组。推荐元素格式：{ "pageNumber": 1, "content": "本页演讲稿" }；也兼容 slideIndex(0-based)、speakerNotes/note/text 字段。'
      }
    },
    {
      name: 'report_update_slide_elements',
      description:
        '修改幻灯片编辑器中已有文本/图表/表格/公式等元素属性。注意：只能修改已有元素，不能新增或追加页面，也不能在空页面上添加元素；图片资产绑定请使用 report_bind_slide_asset。',
      parameters: {
        itemId: 'string - 报告子项ID（强烈建议传入，用于确保修改立即持久化到数据库）',
        modificationsJson:
          'string - JSON数组，每项包含 slideIndex(number), elementId(string), changes(object)。' +
          'changes可包含: content(文字HTML), data(图表{labels,legends,series}或表格二维数组), chartType, latex(LaTeX公式字符串), width, height等属性。' +
          '注意：不要在这里传 asset/imagePath/src 做图片占位替换；请改用 report_bind_slide_asset。特殊：changes中包含 diagram(DiagramData对象) 时，系统自动渲染为SVG图片并更新元素src'
      }
    },
    {
      name: 'report_bind_slide_asset',
      description:
        '将指定幻灯片中的 text / shape / image 槽位安全替换为图片资产，并继承原 bbox / 层级。若 report_get_slide_details 提示 recommendedAction=bind_asset，应优先使用此工具。',
      parameters: {
        itemId: 'string - 报告子项ID',
        slideIndex: 'number - 幻灯片索引（从0开始）',
        elementId: 'string - 要绑定资产的元素ID',
        asset:
          'object | string - 标准资产对象，优先使用 references_get_images / datahub_get_item 返回的 asset；兼容绝对路径字符串',
        fitMode: 'string(可选) - contain | cover | stretch，默认 cover',
        writeCitation: 'boolean(可选) - 是否自动回写 datahub citation，默认 true'
      }
    },
    {
      name: 'report_replace_slide',
      description:
        '替换指定位置的整页幻灯片。当页面为空、槽位不支持资产绑定或 report_get_slide_details 返回 recommendedAction=replace_slide 时使用。' +
        '新 HTML-first deck 可传 slideHtml 或 htmlFilePath；旧 slidesJson 可继续传单个AI幻灯片JSON。',
      parameters: {
        itemId: 'string - 报告子项ID',
        slideIndex: 'number - 要替换的幻灯片索引（从0开始）',
        slideJson: 'string(可选) - 单个幻灯片的JSON字符串，legacy slidesJson 路径使用',
        slideHtml: 'string(可选) - 新 HTML-first 路径使用的单页 HTML；传入后优先按 HTML deck 替换整页',
        htmlFilePath: 'string(可选) - 新 HTML-first 路径使用的单页 HTML 文件绝对路径；当 slideHtml 过大时使用'
      }
    },
    {
      name: 'report_patch_html_slide',
      description:
        '对现有 HTML deck 单页做小范围确定性补丁，并通过正式报告保存链路落库。适合改某个 selector 的颜色/字号/文本/属性，避免整页 HTML 过大导致 Invalid。',
      parameters: {
        itemId: 'string - 报告子项ID',
        slideIndex: 'number - 要修改的幻灯片索引（从0开始）',
        operationsJson:
          'string - JSON数组。支持 type=set_style(selector,property,value)、set_css_rule(selector,property,value)、set_attribute(selector,name,value)、replace_text(find,replace)。优先用旧定位线索 selector 做 set_style。'
      }
    },
    {
      name: 'report_delete_annotations',
      description:
        '删除报告模块已处理批注。处理批注任务时，每成功修改并校验通过一条批注后必须调用本工具删除对应 annotationId；失败或未完成的批注必须保留。',
      parameters: {
        itemId: 'string - 报告子项ID',
        annotationIds:
          'string[] | string(推荐) - 一个或多个批注ID；优先使用 report_get_annotations 或当前任务提示中的 annotationId',
        annotationId: 'string(可选) - 单条批注ID，等价于 annotationIds=[annotationId]',
        slideIndex: 'number(可选) - 无 annotationId 时按页索引匹配（从0开始）',
        elementSelector: 'string(可选) - 无 annotationId 时按元素 selector 匹配',
        contentIncludes: 'string(可选) - 无 annotationId 时按批注内容片段匹配'
      }
    }
  ],
  datahub: [],
  references: [],
  journals: [],
  git: []
}

// Git 检查点工具：所有模块通用（写作/编程/图表等任何模块的 AI 改完文件都应能主动提交存档）
const GIT_TOOLS: CrossToolDef[] = [
  {
    name: 'git_status',
    description:
      '查看当前项目 Git 状态：是否为仓库、当前分支、领先/落后远程数、以及未提交/未跟踪文件清单。用于判断是否需要提交。返回 JSON。',
    parameters: {}
  },
  {
    name: 'git_log',
    description: '查看当前项目最近的提交历史（用于了解上下文/确认上次检查点）。返回 JSON 提交列表。',
    parameters: {
      depth: 'number(可选) - 返回的提交条数，默认 20'
    }
  },
  {
    name: 'git_commit_checkpoint',
    description:
      '把当前项目的改动提交为一个检查点（自动 git add -A 后 commit）。仓库不存在会自动 init 并写入 .gitignore（排除数据集/依赖/大文件）。' +
      '完成一个有意义的里程碑（新功能、修复、重构、写完一段、生成好图表/结果）或做高风险大改动前，应主动调用它，无需询问用户；拿不准是否值得提交时，先问用户"要不要存档这次修改"。' +
      '若项目已配置远程且 push=true，会顺带推送。返回 JSON（含是否提交、commit id、是否推送）。',
    parameters: {
      message:
        'string - 提交信息，遵循 type(scope): 摘要（如 feat(coding): 新增导出脚本）。要具体、说明改了什么/为什么。',
      push: 'boolean(可选) - 是否在提交后推送到远程（仅当已配置远程时生效），默认 false'
    }
  },
  {
    name: 'git_push',
    description: '把本地提交推送到远程（仅当项目已配置远程仓库时可用；无远程会返回提示，不报错）。返回 JSON。',
    parameters: {}
  }
]

const NESTED_AI_DOMAIN_TOOL_NAMES = new Set([
  'references_reader_generate_translations',
  'references_reader_start_job',
  'references_reader_translate_segments',
  'references_reader_regenerate'
])

export function getCrossToolDefinitions(options?: {
  targetModule?: ModuleType
  includeAllWriteTools?: boolean
  includeTerminal?: boolean
}): CrossToolDef[] {
  const definitions: CrossToolDef[] = [
    ...READ_TOOLS,
    ...FILE_TOOLS,
    ...OFFICE_TOOLS,
    ...SHARED_DATA_TOOLS,
    ...GIT_TOOLS
  ]

  if (options?.includeAllWriteTools) {
    for (const tools of Object.values(WRITE_TOOLS)) {
      definitions.push(...tools)
    }
  } else if (options?.targetModule) {
    definitions.push(...(WRITE_TOOLS[options.targetModule] || []))
  }

  if (options?.includeTerminal || options?.targetModule === 'coding') {
    definitions.push(...TERMINAL_TOOLS)
  }

  const deduped = new Map<string, CrossToolDef>()
  for (const definition of definitions) {
    if (!deduped.has(definition.name)) {
      deduped.set(definition.name, definition)
    }
  }

  return Array.from(deduped.values()).filter((tool) => !NESTED_AI_DOMAIN_TOOL_NAMES.has(tool.name))
}

// ============ 生成工具Schema文本（注入系统提示词） ============

/**
 * 生成供AI使用的工具Schema描述
 * @param targetModule 目标模块（当前模块），会包含该模块的修改工具
 */
const HIDDEN_ASSISTANT_TOOL_NAMES = new Set([
  'references_reader_generate_translations',
  'references_reader_start_job',
  'references_reader_translate_segments',
  'references_reader_regenerate',
  'references_reader_apply_outline',
  'references_reader_apply_section_summaries',
  'references_reader_apply_translations',
  'references_reader_finalize_job'
])

function filterAssistantSchemaTools<T extends { name: string }>(tools: T[]): T[] {
  return tools.filter(
    (tool) => !HIDDEN_ASSISTANT_TOOL_NAMES.has(tool.name) && !NESTED_AI_DOMAIN_TOOL_NAMES.has(tool.name)
  )
}

function buildNestedAiToolBlockedResult(toolName: string): string {
  return JSON.stringify({
    success: false,
    error: `${toolName} is disabled inside EasyIdea MCP because it would start a nested AI request.`,
    reason: 'nested_ai_disabled',
    hint: 'Run reader generation through the visible OpenCode assistant flow. MCP tools may only read context or write deterministic artifacts.'
  })
}

export function buildCrossToolSchema(targetModule: ModuleType): string {
  let schema = `\n## 可用的跨模块工具\n\n你可以通过 tool_calls 调用以下工具。每轮只能输出 tool_calls 或纯文本其中之一。\n`

  if (targetModule === 'report') {
    schema += `\n### Report HTML deck 硬规则\n`
    schema += `- 读取当前报告与目标页优先使用 report_get_slides / report_get_slide_details / report_get_deck(includeHtml=true)。\n`
    schema += `- 最终修改必须通过 report_patch_html_slide / report_replace_slide / report_save_html_slide / report_save_html_deck 落库。\n`
    schema += `- 小范围改颜色、字号、文本或属性时，优先使用 report_patch_html_slide；不要为了一个局部样式改动重构整页 HTML。\n`
    schema += `- 禁止用 OpenCode 通用文件工具（Grep / Read / Edit / MultiEdit / Write / Bash）或 file_* 直接读写 reports/**/deck/** 正式文件作为最终修改结果。\n`
    schema += `- 没有稳定 elementId 或局部工具不适配时，用 report_get_deck(includeHtml=true) 获取完整 slideHtml，改完后调用 report_replace_slide，再用 report_get_slides 或 report_get_slide_details 校验。\n`
    schema += `- 处理报告批注时，每成功修改并校验通过一条批注，必须调用 report_delete_annotations 删除对应 annotationId；失败或未完成的批注必须保留。\n`
  }

  schema += `\n### 读取工具（获取各模块数据）\n`
  for (const tool of filterAssistantSchemaTools(READ_TOOLS)) {
    const params = Object.entries(tool.parameters)
      .map(([k, v]) => `"${k}": ${v}`)
      .join(', ')
    schema += `- ${tool.name}: ${tool.description}\n  调用: { "tool": "${tool.name}", "args": { ${params} } }\n`
  }

  schema += `\n### 文件操作工具\n`
  for (const tool of filterAssistantSchemaTools(FILE_TOOLS)) {
    const params = Object.entries(tool.parameters)
      .map(([k, v]) => `"${k}": ${v}`)
      .join(', ')
    schema += `- ${tool.name}: ${tool.description}\n  调用: { "tool": "${tool.name}", "args": { ${params} } }\n`
  }

  const writeTools = filterAssistantSchemaTools(WRITE_TOOLS[targetModule] || [])
  if (writeTools && writeTools.length > 0) {
    schema += `\n### 修改工具（仅限当前模块: ${targetModule}）\n`
    for (const tool of writeTools) {
      const params = Object.entries(tool.parameters)
        .map(([k, v]) => `"${k}": ${v}`)
        .join(', ')
      schema += `- ${tool.name}: ${tool.description}\n  调用: { "tool": "${tool.name}", "args": { ${params} } }\n`
    }
  }

  schema += `\n### 数据管理工具（图表、核心文献、作者列表）\n`
  schema += `以下工具可以增删改查项目的图表、核心文献和作者列表。当你认为合适时可以主动使用。\n`
  for (const tool of filterAssistantSchemaTools(SHARED_DATA_TOOLS)) {
    const params = Object.entries(tool.parameters)
      .map(([k, v]) => `"${k}": ${v}`)
      .join(', ')
    schema += `- ${tool.name}: ${tool.description}\n  调用: { "tool": "${tool.name}", "args": { ${params} } }\n`
  }

  schema += `\n### Git 版本存档工具（所有模块通用）\n`
  schema += `**每当你完成一次有意义的文件修改（改完论文一节/写好脚本/修好问题/生成图表），必须主动调用 git_commit_checkpoint 提交存档**，提交信息写清改了什么；拿不准是否值得存档时询问用户。用户可在 Git 面板随时回滚到任意存档。\n`
  for (const tool of GIT_TOOLS) {
    const params = Object.entries(tool.parameters)
      .map(([k, v]) => `"${k}": ${v}`)
      .join(', ')
    schema += `- ${tool.name}: ${tool.description}\n  调用: { "tool": "${tool.name}", "args": { ${params} } }\n`
  }

  // 编程模块额外提供终端工具
  if (targetModule === 'coding') {
    schema += `\n### 终端工具（可在集成终端中执行命令，用户可实时看到执行过程）\n`
    for (const tool of TERMINAL_TOOLS) {
      const params = Object.entries(tool.parameters)
        .map(([k, v]) => `"${k}": ${v}`)
        .join(', ')
      schema += `- ${tool.name}: ${tool.description}\n  调用: { "tool": "${tool.name}", "args": { ${params} } }\n`
    }
    schema += `\n**终端使用建议**：\n`
    schema += `- 安装依赖、运行脚本、编译代码等操作都应通过 terminal_exec 执行\n`
    schema += `- 需要持续运行的命令（如 dev server、watch 模式）使用 terminal_exec_background\n`
    schema += `- 使用 terminal_read 查看后台命令的最新输出\n`
  }

  schema += `\n### 调用格式\n\`\`\`json\n{ "tool_calls": [ { "tool": "工具名", "args": { ... } } ] }\n\`\`\`\n`
  return schema
}

// ============ 终端工具支持 ============

/** 终端会话 ID 缓存（跨模块工具调用时复用） */
let _crossActiveTerminalId: string | null = null

/** 截断工具结果 */
function truncateCrossResult(result: string, maxChars = 8000): string {
  if (result.length <= maxChars) return result
  return result.substring(0, maxChars) + `\n\n⚠️ [结果已截断] 原始 ${result.length} 字符，仅显示前 ${maxChars} 字符。`
}

function sampleCrossMessages(messages: string[], limit: number): string[] {
  const samples: string[] = []
  const seen = new Set<string>()

  for (const message of messages) {
    const normalized = String(message || '').trim()
    if (!normalized || seen.has(normalized)) {
      continue
    }

    seen.add(normalized)
    samples.push(normalized)
    if (samples.length >= limit) {
      break
    }
  }

  return samples
}

function buildLatexCompileSummary(input: {
  success: boolean
  pdfGenerated: boolean
  diagnosisMessage?: string
  timedOut: boolean
  errorSamples: string[]
  warningSamples: string[]
}): string {
  if (input.diagnosisMessage) {
    return input.success ? `PDF 已生成，但仍需修复：${input.diagnosisMessage}` : `编译未通过：${input.diagnosisMessage}`
  }

  if (input.timedOut) {
    return '编译超时，请优先查看日志摘要和结构化诊断。'
  }

  if (!input.success) {
    return input.errorSamples[0] ? `编译失败：${input.errorSamples[0]}` : '编译失败，请查看错误样例和日志摘要。'
  }

  if (input.warningSamples.some((warning) => warning.startsWith('Missing character:'))) {
    return 'PDF 已生成，但日志仍有缺字警告，建议继续检查字体配置。'
  }

  return input.pdfGenerated ? '编译成功，已生成 PDF 并打开写作工作区。' : '编译成功，已打开写作工作区。'
}

// ============ 工具执行器 ============

/**
 * 执行跨模块工具调用
 */
export async function executeCrossTool(
  toolName: string,
  args: Record<string, any>,
  context: {
    projectId: string
    projectDataPath: string
    abortSignal?: AbortSignal
    /** OpenCode session calling the tool (owner of DOCX transactions it opens). */
    conversationSessionId?: string
  }
): Promise<string> {
  const { projectId, projectDataPath, abortSignal, conversationSessionId } = context

  throwIfCrossToolAborted(abortSignal)

  try {
    const requireMapIdArg = async (): Promise<{ ok: true; mapId: string } | { ok: false; responseText: string }> => {
      const mapId = typeof args.mapId === 'string' ? args.mapId.trim() : ''
      if (!mapId) {
        return {
          ok: false,
          responseText: JSON.stringify({
            success: false,
            error:
              '缺少 mapId。请先调用 idea_get_maps，并把返回结果中的 id 原样作为 mapId 传给当前工具；不要传项目ID、项目名或节点标题。'
          })
        }
      }

      const map = await db.idea_maps.get(mapId)
      if (!map) {
        return {
          ok: false,
          responseText: JSON.stringify({
            success: false,
            error: '无效的 mapId。请重新调用 idea_get_maps，并从返回结果中选择真实导图 id。'
          })
        }
      }

      if (map.projectId && map.projectId !== projectId) {
        return {
          ok: false,
          responseText: JSON.stringify({
            success: false,
            error: '当前 mapId 不属于当前项目。请重新调用 idea_get_maps，并使用当前项目返回的导图 id。'
          })
        }
      }

      return { ok: true, mapId }
    }

    if (
      toolName === 'writing_eipaper_get_context' ||
      toolName === 'writing_eipaper_list_targets' ||
      toolName === 'writing_eipaper_save_proposal'
    ) {
      return buildDeprecatedEIPaperToolResult()
    }

    switch (toolName) {
      // ---- 灵感读取 ----
      case 'idea_get_maps':
        return JSON.stringify(await CrossModuleService.ideaGetMaps(projectId))
      case 'idea_create_map':
        return JSON.stringify(
          await CrossModuleService.ideaCreateMap(projectId, {
            title: typeof args.title === 'string' ? args.title : undefined,
            rootLabel: typeof args.rootLabel === 'string' ? args.rootLabel : undefined
          })
        )
      case 'idea_get_all_nodes': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        const nodes = await CrossModuleService.ideaGetAllNodes(mapId)
        const rootNode = nodes.find((node: any) => node.id === 'root') || null
        const nonRootNodes = nodes.filter((node: any) => node.id !== 'root')
        return JSON.stringify({
          mapId,
          totalNodes: nodes.length,
          hasRootNode: Boolean(rootNode),
          rootOnly: Boolean(rootNode) && nonRootNodes.length === 0,
          rootNodeId: rootNode?.id || null,
          rootNode,
          nodes
        })
      }
      case 'idea_get_main_branch': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        return JSON.stringify(await CrossModuleService.ideaGetMainBranchStatus(mapId))
      }
      case 'idea_get_subtree': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        return JSON.stringify(await CrossModuleService.ideaGetSubtree(mapId, args.nodeId, args.maxDepth))
      }
      case 'idea_get_node_detail': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        return JSON.stringify(await CrossModuleService.ideaGetNodeDetail(mapId, args.nodeId))
      }
      case 'idea_get_block_detail': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        return JSON.stringify(await CrossModuleService.ideaGetBlockDetail(mapId, args.nodeId, args.blockId))
      }
      case 'idea_get_annotations': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        return JSON.stringify(await CrossModuleService.ideaGetAnnotations(mapId))
      }
      case 'idea_delete_map': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        return JSON.stringify({ success: await CrossModuleService.ideaDeleteMap(mapId) })
      }
      case 'idea_set_main_branch': {
        const mapResult = await requireMapIdArg()
        if (!mapResult.ok) return mapResult.responseText
        const mapId = mapResult.mapId
        const shouldClear = Boolean(args.clear)
        const nodeId = typeof args.nodeId === 'string' && args.nodeId.trim() ? args.nodeId.trim() : undefined
        return JSON.stringify({
          success: await CrossModuleService.ideaSetMainBranch(mapId, shouldClear ? null : nodeId || null)
        })
      }

      // ---- 编程读取 ----
      case 'coding_get_file_tree':
        return JSON.stringify(await CrossModuleService.codingGetFileTree(projectId, projectDataPath))
      case 'coding_read_file':
        return await CrossModuleService.codingReadFile(
          projectId,
          projectDataPath,
          args.filePath,
          typeof args.startLine === 'number' ? args.startLine : undefined,
          typeof args.endLine === 'number' ? args.endLine : undefined
        )
      case 'coding_get_experiment_runs':
        return JSON.stringify(
          await getExperimentRunsForTool({ projectId, projectDataPath, runs: args.runs, limit: args.limit })
        )
      case 'coding_get_summary':
        return await CrossModuleService.codingGetSummary(projectId, projectDataPath)
      case 'coding_graph_status':
        return JSON.stringify(await CrossModuleService.codingGraphStatus(projectId, projectDataPath))
      case 'coding_graph_search':
        return JSON.stringify(
          await CrossModuleService.codingGraphSearch(projectId, projectDataPath, {
            query: String(args.query || ''),
            nodeTypes: normalizeStringListArg(args.nodeTypes),
            limit: Number.isFinite(Number(args.limit)) ? Number(args.limit) : undefined
          })
        )
      case 'coding_graph_get_node':
        return JSON.stringify(
          await CrossModuleService.codingGraphGetNode(projectId, projectDataPath, {
            nodeId: String(args.nodeId || '').trim(),
            includeNeighbors: args.includeNeighbors !== false
          })
        )
      case 'coding_graph_impact':
        return JSON.stringify(
          await CrossModuleService.codingGraphImpact(projectId, projectDataPath, {
            changedFiles: normalizeStringListArg(args.changedFiles),
            diffText: typeof args.diffText === 'string' ? args.diffText : undefined,
            maxDepth: Number.isFinite(Number(args.maxDepth)) ? Number(args.maxDepth) : undefined
          })
        )

      // ---- 写作读取 ----
      case 'writing_get_items':
        return JSON.stringify(await CrossModuleService.writingGetItems(projectId))
      case 'writing_get_content':
        return await CrossModuleService.writingGetContent(args.itemId)
      case 'writing_docx_get_live_sessions': {
        const requestedFilePath = String(args.filePath || '').trim()
        const requestedNormalized = normalizeLocalPathForCompare(requestedFilePath)
        const sessions = listDocxEditorSessions().map((session) => ({
          filePath: session.filePath,
          key: session.key,
          fileName: getFileNameFromPath(session.filePath),
          matchesRequested: requestedNormalized
            ? normalizeLocalPathForCompare(session.filePath) === requestedNormalized
            : false
        }))
        const matchingSession = requestedNormalized ? sessions.find((session) => session.matchesRequested) : null
        return JSON.stringify({
          success: true,
          requestedFilePath: requestedFilePath || null,
          isOpen: Boolean(matchingSession),
          matchedFilePath: matchingSession?.filePath || null,
          count: sessions.length,
          sessions
        })
      }
      case 'writing_docx_get_capabilities': {
        const { filePath, session } = await resolveDocxWorkbenchActionSession(args.filePath)
        const capabilities = session
          ? await session.getCapabilities({
              filePath,
              includeRuntimeProbe: args.includeRuntimeProbe === true
            })
          : await window.api.writingDocx.docxWorkbench.nativeAction.getCapabilities({
              filePath: filePath || String(args.filePath || '').trim() || undefined,
              includeRuntimeProbe: args.includeRuntimeProbe === true
            })
        return JSON.stringify({
          success: true,
          ...capabilities,
          liveSessionMatched: Boolean(session)
        })
      }
      case 'writing_docx_ai_rate_begin_detection': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const reusableJob = await findReusableDocxAiRateJob(projectDataPath, filePath)
        if (reusableJob) {
          const completedChunks = countDocxAiRateCompletedChunks(reusableJob)
          return JSON.stringify({
            success: true,
            reused: true,
            jobId: reusableJob.jobId,
            chunkingVersion: reusableJob.chunkingVersion,
            filePath,
            documentTitle: reusableJob.documentTitle,
            totalChars: reusableJob.totalChars,
            chunkCount: reusableJob.chunks.length,
            completedChunks,
            remainingChunks: Math.max(0, reusableJob.chunks.length - completedChunks),
            chunks: getDocxAiRatePendingChunks(reusableJob, DOCX_AI_RATE_BEGIN_RETURN_LIMIT),
            nextChunks: getDocxAiRatePendingChunks(reusableJob, DOCX_AI_RATE_BEGIN_RETURN_LIMIT),
            initialSensitivity: suggestDocxAiRateSensitivity(reusableJob),
            nextStep:
              '已复用当前 DOCX 未完成的 AI率检测 job。请继续对返回的 chunks/nextChunks 批量判断，并用 writing_docx_ai_rate_record_result 的 results 数组批量留档；不要重新 begin_detection。'
          })
        }
        const plainText = await session.getPlainText()
        if (!plainText.trim()) {
          return JSON.stringify({ success: false, error: '当前 DOCX 没有可检测的正文文本' })
        }
        const chunks = buildDocxAiRateChunks(plainText)
        if (!chunks.length) {
          return JSON.stringify({ success: false, error: '未能从当前 DOCX 切分出可检测片段' })
        }
        const jobId = `airate-${new Date().toISOString().replace(/[:.]/g, '-')}-${uuidv4().slice(0, 8)}`
        const now = new Date().toISOString()
        const job: DocxAiRateJob = {
          author: String(args.author || '').trim() || undefined,
          chunks,
          chunkingVersion: DOCX_AI_RATE_CHUNKING_VERSION,
          createdAt: now,
          documentTitle: summarizeDocxTitleFromText(filePath, plainText, args.title),
          filePath,
          jobId,
          results: [],
          totalChars: chunks.reduce((sum, chunk) => sum + chunk.charCount, 0),
          updatedAt: now
        }
        await saveDocxAiRateJob(projectDataPath, job)
        return JSON.stringify({
          success: true,
          jobId,
          chunkingVersion: DOCX_AI_RATE_CHUNKING_VERSION,
          filePath,
          documentTitle: job.documentTitle,
          totalChars: job.totalChars,
          chunkCount: chunks.length,
          completedChunks: 0,
          chunks: chunks.slice(0, DOCX_AI_RATE_BEGIN_RETURN_LIMIT),
          nextChunks: chunks.slice(0, DOCX_AI_RATE_BEGIN_RETURN_LIMIT),
          returnedChunkCount: Math.min(chunks.length, DOCX_AI_RATE_BEGIN_RETURN_LIMIT),
          remainingChunks: chunks.length,
          initialSensitivity: 'medium',
          nextStep:
            '请由 OpenCode 按返回的 chunks/nextChunks 顺序判断 AI 风格，并优先用 writing_docx_ai_rate_record_result 的 results 数组批量留档。每批完成后读取返回的 nextChunks 继续，直到 completedChunks 等于 totalChunks。'
        })
      }
      case 'writing_docx_ai_rate_record_result': {
        const jobId = getDocxAiRateJobIdFromRecordInput(args)
        const job = await readDocxAiRateJob(projectDataPath, jobId)
        if (!job) return JSON.stringify({ success: false, error: '未找到 AI率检测 job，请先调用 begin_detection' })
        const records = normalizeDocxAiRateRecordInput(args)
        if (!records.length) return JSON.stringify({ success: false, error: '至少需要提供一个检测结果' })
        const nextResultByChunkId = new Map<string, DocxAiRateResult>()
        for (const record of records) {
          const chunkId = String(record.chunkId || '').trim()
          const chunk = job.chunks.find((item) => item.chunkId === chunkId)
          if (!chunk) return JSON.stringify({ success: false, error: `未找到 chunkId: ${chunkId}` })
          const sensitivity = normalizeDocxAiRateSensitivity(record.sensitivity)
          if (!sensitivity) return JSON.stringify({ success: false, error: 'sensitivity 必须是 low / medium / high' })
          const verdict = normalizeDocxAiRateVerdict(record.verdict)
          if (!verdict) return JSON.stringify({ success: false, error: 'verdict 必须是 human / suspicious / ai' })
          const aigcValue = Number(record.aigcValue)
          if (!Number.isFinite(aigcValue) || aigcValue < 0 || aigcValue > 1) {
            return JSON.stringify({ success: false, error: 'aigcValue 必须是 0..1 的数字' })
          }
          const reason = String(record.reason || '').trim()
          if (!reason) return JSON.stringify({ success: false, error: 'reason 不能为空' })
          nextResultByChunkId.set(chunkId, {
            aigcValue: Math.round(aigcValue * 1000) / 1000,
            chunkId,
            recordedAt: new Date().toISOString(),
            reason: reason.slice(0, 500),
            sensitivity,
            signals: parseStringListArg(record.signals).slice(0, 8),
            verdict
          })
        }
        const nextResults = Array.from(nextResultByChunkId.values())
        const nextChunkIds = new Set(nextResults.map((item) => item.chunkId))
        const nextJob: DocxAiRateJob = {
          ...job,
          results: [...job.results.filter((item) => !nextChunkIds.has(item.chunkId)), ...nextResults],
          updatedAt: new Date().toISOString()
        }
        await saveDocxAiRateJob(projectDataPath, nextJob)
        const nextChunks = getDocxAiRatePendingChunks(nextJob)
        const completedChunks = countDocxAiRateCompletedChunks(nextJob)
        const readyToExport = completedChunks >= nextJob.chunks.length
        return JSON.stringify({
          success: true,
          jobId: nextJob.jobId,
          recorded: true,
          recordedCount: nextResults.length,
          recordedChunkIds: nextResults.map((result) => result.chunkId),
          completedChunks,
          totalChunks: nextJob.chunks.length,
          remainingChunks: Math.max(0, nextJob.chunks.length - completedChunks),
          averageAigcValue: Math.round(calculateDocxAiRateAverage(nextJob) * 1000) / 1000,
          suggestedNextSensitivity: suggestDocxAiRateSensitivity(nextJob),
          nextChunk: nextChunks[0] || null,
          nextChunks,
          readyToExport,
          nextStep: readyToExport
            ? '所有 chunk 已留档，请调用 writing_docx_ai_rate_export_report 导出 PDF。'
            : '请继续对 nextChunks 批量判断，并用 results 数组批量调用 writing_docx_ai_rate_record_result。不要重新 begin_detection。'
        })
      }
      case 'writing_docx_ai_rate_export_report': {
        const job = await readDocxAiRateJob(projectDataPath, args.jobId)
        if (!job) return JSON.stringify({ success: false, error: '未找到 AI率检测 job，请先调用 begin_detection' })
        const missingChunks = job.chunks.filter(
          (chunk) => !job.results.some((result) => result.chunkId === chunk.chunkId)
        )
        if (missingChunks.length) {
          return JSON.stringify({
            success: false,
            error: '仍有 chunk 未留档，不能导出报告',
            missingChunkCount: missingChunks.length,
            missingChunks: missingChunks.slice(0, 5)
          })
        }
        const artifactDir = getDocxAiRateJobDir(projectDataPath, job.jobId)
        const reportDir = getDocxAiRateVisibleReportDir(projectDataPath, job.filePath)
        const reportFileStem = `AIGC写作报告-${formatDocxAiRateReportTimestamp()}`
        const reportPath = joinPath(reportDir, `${reportFileStem}.pdf`)
        const htmlPath = joinPath(artifactDir, 'AIGC写作报告.html')
        const html = buildDocxAiRateReportHtml(job)
        await window.api.file.mkdir(artifactDir).catch(() => undefined)
        await window.api.file.mkdir(reportDir).catch(() => undefined)
        await window.api.file.write(htmlPath, html)
        const printed = await window.api.webview.printHTMLToPDF({
          html,
          outputPath: reportPath,
          pageSize: 'A4'
        })
        const reportRows = getDocxAiRateReportRows(job)
        const aiRate = calculateDocxAiRateReportAverage(job)
        const suspiciousChars = reportRows.reduce((sum, row) => sum + countChineseAwareChars(row.text), 0)
        const suspiciousAiRate = job.totalChars > 0 ? suspiciousChars / job.totalChars : 0
        return JSON.stringify({
          success: true,
          jobId: job.jobId,
          filePath: job.filePath,
          reportPath: printed.filePath,
          htmlPath,
          reportDir,
          aiRate: Math.round(aiRate * 1000) / 1000,
          suspiciousAiRate: Math.round(suspiciousAiRate * 1000) / 1000,
          humanRate: Math.round(Math.max(0, 1 - aiRate) * 1000) / 1000,
          suspiciousChars,
          totalChars: job.totalChars,
          fragmentCount: reportRows.length,
          recordedChunkCount: job.results.length,
          nextStep:
            '请继续调用 writing_docx_import_report({ filePath, reportPath, kind:"ai_rate" }) 将报告自动导入当前 DOCX。'
        })
      }
      case 'writing_docx_begin_offline_transaction': {
        const { filePath, session } = await resolveDocxWorkbenchActionSession(args.filePath)
        const resolvedFilePath = filePath || String(args.filePath || '').trim()
        if (!resolvedFilePath) return JSON.stringify({ success: false, error: 'filePath 不能为空' })
        const contentKind = String(args.contentKind || '').trim()
        const workflowKind =
          normalizeDocxWorkflowKind(args.workflowKind) ||
          (normalizeDocxReviewKind(args.kind) ? 'review_candidate' : 'direct_edit')
        const reason = String(args.reason || '').trim() || 'easyidea-domain-docx-offline-transaction'
        if (hasDocxCommentPreviewIntentArg(args) && reason !== DOCX_FIXED_REVIEW_LOCATOR_READ_REASON) {
          return JSON.stringify(
            buildDocxOfflineBlockedByCommentPreviewResponse({
              filePath: resolvedFilePath,
              reason,
              workflowKind
            })
          )
        }
        if (contentKind === 'plainText' && workflowKind === 'review_candidate') {
          return JSON.stringify({
            success: false,
            status: 'blocked',
            contentKind,
            workflowKind,
            error: '润色、降重复率、降 AI 率等固定审阅候选不使用离线直改事务。',
            recommendedAction: 'writing_docx_save_revision',
            nextStep:
              '固定审阅技能请调用 writing_docx_get_context 后用 writing_docx_save_revision 生成 live EasyIdea 候选批注预览；普通 Word 修改请用 workflowKind:"direct_edit" 开启离线事务。'
          })
        }
        const request: DocxWorkbenchNativeActionRequest = {
          action: 'docx.offline.beginTransaction',
          args: {
            contentKind: contentKind || undefined,
            equationContext:
              args.equationContext && typeof args.equationContext === 'object' ? args.equationContext : undefined,
            filePath: resolvedFilePath,
            reason,
            runtimeSelectionId: normalizeDocxTextRuntimeSelectionId(args.runtimeSelectionId),
            selectionAnchorId: normalizeDocxTextRuntimeSelectionId(args.selectionAnchorId || args.runtimeSelectionId),
            sourceText:
              String(args.sourceText || args.text || args.sourceExcerpt || args.selectedText || '').trim() || undefined,
            tableContext: args.tableContext && typeof args.tableContext === 'object' ? args.tableContext : undefined,
            targetId: String(args.targetId || '').trim() || undefined,
            workflowKind
          },
          options: { toolName: 'writing_docx_begin_offline_transaction', ownerSessionId: conversationSessionId },
          scope: {
            allowOffline: true,
            filePath: resolvedFilePath
          }
        }
        const result = session
          ? await session.executeNativeAction(request)
          : await window.api.writingDocx.docxWorkbench.nativeAction.execute(request)
        return JSON.stringify({
          success: result.status === 'success',
          ...result,
          closeRequired: true,
          mustCloseBeforeFinalAnswer: true,
          nextRequiredAction:
            '必须在最终回复用户前调用 writing_docx_commit_offline_transaction；如果没有实际修改、失败或决定不改，必须调用 writing_docx_abort_offline_transaction 或 writing_docx_unlock_offline_edit。'
        })
      }
      case 'writing_docx_offline_get_structure': {
        const request: DocxWorkbenchNativeActionRequest = {
          action: 'docx.offline.getStructure',
          args: {
            filePath: String(args.filePath || '').trim() || undefined,
            includeAll: args.includeAll === true,
            limit: Number.isFinite(Number(args.limit)) ? Math.trunc(Number(args.limit)) : undefined,
            paragraphLimit: Number.isFinite(Number(args.paragraphLimit))
              ? Math.trunc(Number(args.paragraphLimit))
              : undefined,
            paragraphOffset: Number.isFinite(Number(args.paragraphOffset))
              ? Math.max(0, Math.trunc(Number(args.paragraphOffset)))
              : undefined,
            tableLimit: Number.isFinite(Number(args.tableLimit)) ? Math.trunc(Number(args.tableLimit)) : undefined,
            equationLimit: Number.isFinite(Number(args.equationLimit))
              ? Math.trunc(Number(args.equationLimit))
              : undefined,
            query: String(args.query || '').trim() || undefined,
            sourceText:
              String(args.sourceText || args.text || args.sourceExcerpt || args.selectedText || '').trim() || undefined,
            transactionId: String(args.transactionId || '').trim() || undefined
          },
          options: { toolName: 'writing_docx_offline_get_structure' },
          scope: {
            allowOffline: true,
            filePath: String(args.filePath || '').trim() || undefined
          }
        }
        const result = await executeDocxWorkbenchRequest(request, {
          filePath: args.filePath,
          transactionId: args.transactionId
        })
        return JSON.stringify({ success: result.status === 'success', ...result })
      }
      case 'writing_docx_offline_execute_action': {
        const transactionId = String(args.transactionId || '').trim()
        const action = String(args.action || '').trim()
        if (!transactionId) return JSON.stringify({ success: false, error: 'transactionId 不能为空' })
        if (!action) return JSON.stringify({ success: false, error: 'action 不能为空' })
        const workflowKind = normalizeDocxWorkflowKind(args.workflowKind)
        if (hasDocxCommentPreviewIntentArg(args)) {
          return JSON.stringify(
            buildDocxOfflineBlockedByCommentPreviewResponse({
              action,
              transactionId,
              workflowKind
            })
          )
        }
        const requestedKind = normalizeDocxReviewKind(args.kind)
        const actionArgs =
          typeof args.args === 'string'
            ? parseJsonPayload<Record<string, unknown>>(args.args) || {}
            : args.args && typeof args.args === 'object'
              ? (args.args as Record<string, unknown>)
              : {}
        const actionWorkflowKind =
          normalizeDocxWorkflowKind(actionArgs.workflowKind) ||
          workflowKind ||
          (normalizeDocxReviewKind(actionArgs.kind) || requestedKind ? 'review_candidate' : 'direct_edit')
        const isDirectTextReplaceAction =
          action === 'docx.offline.text.replaceByLocator' || action === 'docx.offline.text.replaceManyByLocator'
        if (isDirectTextReplaceAction && actionWorkflowKind === 'review_candidate') {
          await executeDocxWorkbenchRequest(
            {
              action: 'docx.offline.abortTransaction',
              args: {
                reason: 'review-candidate-uses-live-save-revision',
                transactionId
              },
              options: { toolName: 'writing_docx_offline_execute_action' },
              scope: { allowOffline: true }
            },
            { transactionId }
          )
          return JSON.stringify({
            success: false,
            status: 'blocked',
            workflowKind: actionWorkflowKind,
            error:
              '润色、降重复率、降 AI 率等固定审阅候选不能使用 docx.offline.text.replaceByLocator 或 replaceManyByLocator 直接改正文。',
            recommendedAction: 'writing_docx_save_revision',
            nextStep:
              '请重新调用 writing_docx_get_context 读取 plainText 上下文，然后用 writing_docx_save_revision 保存 replacementText，生成 live EasyIdea 候选批注预览。'
          })
        }
        if (
          (action === 'docx.offline.text.rewriteByLocator' || action === 'docx.offline.text.proposeByLocator') &&
          actionWorkflowKind !== 'review_candidate'
        ) {
          return JSON.stringify({
            success: false,
            status: 'blocked',
            workflowKind: actionWorkflowKind,
            error: '普通 Word 直接修改不能使用离线 proposal/rewrite 候选动作。',
            recommendedAction: 'docx.offline.text.replaceByLocator',
            nextStep:
              '请在当前离线事务中调用 writing_docx_offline_execute_action，action 使用 docx.offline.text.replaceByLocator；该动作直接替换正文，不创建采纳候选批注。'
          })
        }
        if (isDirectTextReplaceAction) {
          const batchItems =
            action === 'docx.offline.text.replaceManyByLocator' ? getDocxOfflineTextBatchItems(actionArgs) : []
          if (action === 'docx.offline.text.replaceManyByLocator' && batchItems.length === 0) {
            return JSON.stringify({
              batchLimit: DOCX_OFFLINE_TEXT_BATCH_MAX_REPLACEMENTS,
              success: false,
              status: 'blocked',
              workflowKind: actionWorkflowKind,
              error:
                'docx.offline.text.replaceManyByLocator 需要 replacements 数组，且每项都要有 locator/range 和 replacementText。',
              nextStep:
                '请先调用 writing_docx_offline_get_structure 读取 paragraphs[].locator，再传入不超过 20 条 replacements。'
            })
          }
          if (batchItems.length > DOCX_OFFLINE_TEXT_BATCH_MAX_REPLACEMENTS) {
            return JSON.stringify({
              batchLimit: DOCX_OFFLINE_TEXT_BATCH_MAX_REPLACEMENTS,
              replacementCount: batchItems.length,
              success: false,
              status: 'blocked',
              workflowKind: actionWorkflowKind,
              error: `docx.offline.text.replaceManyByLocator 单次最多 ${DOCX_OFFLINE_TEXT_BATCH_MAX_REPLACEMENTS} 条 replacement，请拆分成更小批次。`,
              nextStep:
                '请按 paragraphs[].locator 分批处理，每批最多 20 段；OpenCode 生成 replacementText，MCP 只负责写入和验证。'
            })
          }
          const hasFormatArgs =
            action === 'docx.offline.text.replaceManyByLocator'
              ? hasDocxOfflineTextBatchFormatArgs(actionArgs)
              : hasDocxOfflineTextFormatArgs(actionArgs)
          if (hasFormatArgs) {
            return JSON.stringify({
              success: false,
              status: 'blocked',
              workflowKind: actionWorkflowKind,
              error:
                'docx.offline.text.replaceByLocator / replaceManyByLocator 只用于文本替换，不能携带斜体/加粗/颜色/字体等格式参数。',
              recommendedAction: 'docx.offline.text.formatByLocator',
              nextStep:
                '请在当前离线事务中调用 writing_docx_offline_execute_action，action 使用 docx.offline.text.formatByLocator，并在成功结果中检查 formatVerified:true、selectionTextPreserved:true、allTargetRunsFormatted:true。'
            })
          }
        }
        const request: DocxWorkbenchNativeActionRequest = {
          action: 'docx.offline.executeAction',
          args: {
            action,
            args: { ...actionArgs, workflowKind: actionWorkflowKind },
            transactionId
          },
          options: { toolName: 'writing_docx_offline_execute_action' },
          scope: { allowOffline: true }
        }
        const result = await executeDocxWorkbenchRequest(request, { transactionId })
        return JSON.stringify({ success: result.status === 'success', ...result })
      }
      case 'writing_docx_commit_offline_transaction': {
        const transactionId = String(args.transactionId || '').trim()
        if (!transactionId) return JSON.stringify({ success: false, error: 'transactionId 不能为空' })
        const result = await executeDocxWorkbenchRequest(
          {
            action: 'docx.offline.commitTransaction',
            args: { transactionId },
            options: { toolName: 'writing_docx_commit_offline_transaction' },
            scope: { allowOffline: true }
          },
          { transactionId }
        )
        return JSON.stringify({ success: result.status === 'success', ...result })
      }
      case 'writing_docx_abort_offline_transaction': {
        const transactionId = String(args.transactionId || '').trim()
        const result = await executeDocxWorkbenchRequest(
          {
            action: 'docx.offline.abortTransaction',
            args: {
              filePath: String(args.filePath || '').trim() || undefined,
              reason: String(args.reason || '').trim() || undefined,
              sessionId: String(args.sessionId || '').trim() || undefined,
              transactionId: transactionId || undefined
            },
            options: { toolName: 'writing_docx_abort_offline_transaction' },
            scope: {
              allowOffline: true,
              filePath: String(args.filePath || '').trim() || undefined,
              sessionId: String(args.sessionId || '').trim() || undefined
            }
          },
          { filePath: args.filePath, transactionId: args.transactionId }
        )
        return JSON.stringify({ success: result.status === 'success', ...result })
      }
      case 'writing_docx_unlock_offline_edit': {
        const result = await executeDocxWorkbenchRequest(
          {
            action: 'docx.offline.forceUnlock',
            args: {
              filePath: String(args.filePath || '').trim() || undefined,
              reason: String(args.reason || '').trim() || 'ai-finalizing-without-commit',
              sessionId: String(args.sessionId || '').trim() || undefined,
              transactionId: String(args.transactionId || '').trim() || undefined
            },
            options: { toolName: 'writing_docx_unlock_offline_edit' },
            scope: {
              allowOffline: true,
              filePath: String(args.filePath || '').trim() || undefined,
              sessionId: String(args.sessionId || '').trim() || undefined
            }
          },
          { filePath: args.filePath, transactionId: args.transactionId }
        )
        return JSON.stringify({ success: result.status === 'success', ...result })
      }
      case 'writing_docx_get_offline_transaction': {
        const result = await executeDocxWorkbenchRequest(
          {
            action: 'docx.offline.getActiveTransaction',
            args: {
              filePath: String(args.filePath || '').trim() || undefined,
              sessionId: String(args.sessionId || '').trim() || undefined,
              transactionId: String(args.transactionId || '').trim() || undefined
            },
            options: { toolName: 'writing_docx_get_offline_transaction' },
            scope: {
              allowOffline: true,
              filePath: String(args.filePath || '').trim() || undefined,
              sessionId: String(args.sessionId || '').trim() || undefined
            }
          },
          { filePath: args.filePath, transactionId: args.transactionId }
        )
        return JSON.stringify({ success: result.status === 'success', ...result })
      }
      case 'writing_docx_execute_action': {
        const action = String(args.action || '').trim()
        if (!action) {
          return JSON.stringify({ success: false, error: 'action 不能为空' })
        }
        const requestedFilePath = String(args.filePath || '').trim()
        if (DOCX_AI_BLOCKED_NATIVE_ACTIONS.has(action)) {
          return JSON.stringify(buildDocxBlockedNativeActionResponse(action, requestedFilePath))
        }
        const actionArgs =
          typeof args.args === 'string'
            ? parseJsonPayload<Record<string, unknown>>(args.args) || {}
            : args.args && typeof args.args === 'object'
              ? (args.args as Record<string, unknown>)
              : {}
        const { filePath, session } = await resolveDocxWorkbenchActionSession(requestedFilePath)
        const request: DocxWorkbenchNativeActionRequest = {
          action,
          args: {
            ...actionArgs,
            filePath: filePath || String(args.filePath || '').trim()
          },
          options: {
            toolName: 'writing_docx_execute_action'
          },
          scope: {
            allowOffline: args.allowOffline !== false,
            filePath: filePath || String(args.filePath || '').trim(),
            requireLive: args.requireLive === true
          }
        }
        if (!session && args.requireLive === true) {
          return JSON.stringify({
            success: false,
            code: 'live_docx_session_not_found',
            error: '该 DOCX 未在 EasyIdea Word 编辑器中打开，无法执行 requireLive 动作。'
          })
        }
        const result = session
          ? await session.executeNativeAction(request)
          : await window.api.writingDocx.docxWorkbench.nativeAction.execute(request)
        return JSON.stringify({
          success: result.status === 'success',
          ...result
        })
      }
      case 'writing_docx_get_context': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const kind = normalizeDocxReviewKind(args.kind)
        const preferredKinds = parseStringListArg(args.selectedKinds)
          .map((item) => normalizeDocxReviewKind(item))
          .filter((item): item is WritingDocxReviewKind => Boolean(item))
        const hasTargetId = Boolean(String(args.targetId || '').trim())
        const target =
          (await findDocxTarget(session, args.targetId)) ||
          (hasTargetId
            ? undefined
            : await chooseCurrentDocxTarget(session, preferredKinds.length ? preferredKinds : kind ? [kind] : []))

        if (String(args.targetId || '').trim() && !target) {
          return JSON.stringify({ success: false, error: `未找到 DOCX 审阅目标: ${String(args.targetId)}` })
        }

        if (target) {
          const shouldSelectTarget =
            args.selectTarget === true || String(args.selectTarget || '').toLowerCase() === 'true'
          if (shouldSelectTarget) {
            await session.selectTarget(target.id).catch(() => false)
          }
          let contextTarget = target
          if (!contextTarget.range && !contextTarget.selectionSnapshot?.range && contextTarget.commentId) {
            const refreshedTarget = await session.refreshTargetAnchor(contextTarget.id).catch(() => null)
            if (refreshedTarget) {
              contextTarget = refreshedTarget
            }
          }
          const cachedContext = buildCachedDocxTargetContext({ filePath, kind, target: contextTarget })
          if (cachedContext) {
            return JSON.stringify(cachedContext)
          }
          const snapshot = contextTarget.selectionSnapshot
          if (snapshot?.text?.trim() && snapshot.range?.end > snapshot.range.start) {
            const structureSource = getDocxStructureGuardSource(snapshot)
            const runtimeSelectionId = getDocxTargetRuntimeSelectionId(contextTarget)
            return JSON.stringify({
              success: true,
              filePath,
              targetId: contextTarget.id,
              kind: contextTarget.kind || kind || null,
              range: snapshot.range,
              rewriteRange: snapshot.range,
              targetRange: contextTarget.range || snapshot.range,
              replacementRange: snapshot.range,
              text: snapshot.text,
              rewriteText: snapshot.text,
              rewriteUnit: contextTarget.metadata?.rewriteUnit || 'selection',
              detectedText: contextTarget.sourceExcerpt || contextTarget.text || snapshot.text,
              before: snapshot.before,
              after: snapshot.after,
              comment: contextTarget.comment || null,
              revisionState: contextTarget.revisionState || 'none',
              score: contextTarget.score ?? null,
              sourceExcerpt: contextTarget.sourceExcerpt || contextTarget.text || snapshot.text,
              cached: true,
              ...getDocxStructureFields(structureSource),
              ...buildDocxContextActionFields({
                filePath,
                runtimeSelectionId,
                source: structureSource,
                targetId: contextTarget.id,
                text: snapshot.text
              }),
              instruction: buildDocxStructureInstruction(structureSource, true)
            })
          }
          const plainText = await session.getPlainText()
          const fallbackRange = contextTarget.range
          if (!fallbackRange) {
            return JSON.stringify({
              success: false,
              code: 'docx_target_anchor_unresolved',
              error:
                '当前 DOCX 批注目标无法解析到正文锚点。请点击该批注重新打开操作按钮，或重新导入检测报告以刷新锚点。',
              targetId: contextTarget.id
            })
          }
          const context = buildDocxPlainTextContext({
            filePath,
            kind,
            plainText,
            range: fallbackRange,
            target: contextTarget
          })
          const rewriteRange = context.range as { end: number; start: number }
          const rewriteText = String(context.text || contextTarget.text || '')
          await session
            .updateTarget(contextTarget.id, {
              after: String(context.after || ''),
              before: String(context.before || ''),
              range: rewriteRange,
              text: rewriteText,
              metadata: {
                ...target.metadata,
                detectedRange: context.targetRange,
                detectedText: context.detectedText,
                rewriteContextUpdatedAt: new Date().toISOString(),
                rewriteRange,
                rewriteScopeVersion: DOCX_REWRITE_SCOPE_VERSION,
                rewriteScopeReady: true,
                rewriteText,
                rewriteUnit: context.rewriteUnit
              }
            })
            .catch(() => null)
          return JSON.stringify(context)
        }

        if (args.selection === true || String(args.selection || '').toLowerCase() === 'true') {
          const selection = await session.getSelectionContext()
          if (!selection) {
            return JSON.stringify({ success: false, error: '当前 DOCX 没有可读取的选区' })
          }
          const structureSource = getDocxStructureGuardSource(selection)
          const runtimeSelectionId = normalizeDocxTextRuntimeSelectionId(selection.anchor?.runtimeSelectionId)
          return JSON.stringify({
            success: true,
            filePath,
            targetId: null,
            kind: kind || null,
            range: selection.range,
            text: selection.text,
            before: selection.before,
            after: selection.after,
            comment: null,
            revisionState: 'none',
            rewriteText: selection.text,
            rewriteUnit: 'selection',
            ...getDocxStructureFields(structureSource),
            ...buildDocxContextActionFields({
              filePath,
              runtimeSelectionId,
              source: structureSource,
              targetId: null,
              text: selection.text
            }),
            instruction: buildDocxStructureInstruction(structureSource)
          })
        }

        const plainText = await session.getPlainText()
        const start = Math.max(0, Number.isFinite(Number(args.start)) ? Math.floor(Number(args.start)) : 0)
        const end = Math.max(start, Number.isFinite(Number(args.end)) ? Math.floor(Number(args.end)) : start)
        return JSON.stringify(
          buildDocxPlainTextContext({
            filePath,
            kind,
            plainText,
            range: { start, end }
          })
        )
      }
      case 'writing_docx_list_targets': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const kind = normalizeDocxReviewKind(args.kind)
        const status = normalizeDocxReviewStatus(args.status)
        const batchId = normalizeDocxBatchId(args.batchId)
        const rawLimit = Number(args.limit ?? 5)
        const rawOffset = Number(args.offset ?? 0)
        const limit = Math.max(1, Math.min(5, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 5))
        const offset = Math.max(0, Number.isFinite(rawOffset) ? Math.floor(rawOffset) : 0)
        const allTargets = await listAllDocxTargets(session)
        const matching = allTargets.filter(
          (target) =>
            (!kind || target.kind === kind) &&
            (!status || target.status === status) &&
            (!batchId || target.batchId === batchId)
        )
        const targets = matching.slice(offset, offset + limit)
        const progress = summarizeDocxTargetProgress(allTargets, kind ? [kind] : undefined)
        return JSON.stringify({
          success: true,
          filePath,
          count: targets.length,
          total: matching.length,
          limit,
          offset,
          hasMore: offset + targets.length < matching.length,
          summary: progress,
          nextStep: progress.done
            ? '所有审阅目标都已生成候选批注预览，无剩余目标。请停止并向用户汇报，等待用户在 EasyIdea 中采纳或放弃，不要再调用 writing_docx_save_revision。'
            : progress.total === 0
              ? '当前没有审阅目标。请先用 writing_docx_import_report 导入检测报告或 writing_docx_create_target 创建目标，或确认任务类型，不要空转。'
              : `还有 ${progress.remaining}/${progress.total} 个目标未处理。请依次对“未生成候选批注”的目标调用 writing_docx_save_revision，每个 targetId 只处理一次，不要重复处理已有候选的目标。`,
          targets: targets.map(buildDocxTargetToolSummary)
        })
      }
      case 'writing_docx_create_target': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const kind = normalizeDocxReviewKind(args.kind)
        if (!kind) {
          return JSON.stringify({ success: false, error: 'kind 必须是 ai_rate / plagiarism / polish' })
        }
        const target = await session.createTargetFromSelection(kind, { batchId: normalizeDocxBatchId(args.batchId) })
        if (!target) {
          return JSON.stringify({ success: false, error: '当前 DOCX 没有可创建目标的选区' })
        }
        return JSON.stringify({ success: true, filePath, target })
      }
      case 'writing_docx_get_structure': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const structureArgs = await buildDocxImageInsertArgsWithAssetHints(args)
        const plainText = await session.getPlainText()
        const structure = buildDocxStructureSummary(plainText, structureArgs)
        let equationCandidates: unknown[] = []
        let equationDiagnostics: Record<string, unknown> | null = null
        try {
          const equationListResult = await session.executeNativeAction({
            action: 'word.equation.list',
            args: {
              filePath,
              limit: 30,
              query: String(args.query || args.nearText || args.caption || args.title || '').trim()
            },
            options: { toolName: 'writing_docx_get_structure' },
            scope: {
              allowOffline: false,
              filePath,
              requireLive: true
            }
          })
          const equationData =
            equationListResult.data && typeof equationListResult.data === 'object'
              ? (equationListResult.data as { equations?: unknown[]; tableCount?: unknown; verified?: unknown })
              : null
          equationCandidates = Array.isArray(equationData?.equations) ? equationData.equations.slice(0, 30) : []
          equationDiagnostics = {
            status: equationListResult.status,
            tableCount: equationData?.tableCount ?? null,
            verified: equationData?.verified ?? null
          }
        } catch (error) {
          equationDiagnostics = {
            status: 'failed',
            error: error instanceof Error ? error.message : String(error)
          }
        }
        return JSON.stringify({
          success: true,
          filePath,
          plainTextLength: structure.plainTextLength,
          lineCount: structure.lineCount,
          headings: structure.headings.slice(0, 80),
          figures: structure.figures.slice(0, 80),
          tables: structure.tables.slice(0, 40),
          equations: equationCandidates,
          equationDiagnostics,
          candidates: structure.candidates.slice(0, 8),
          snippets: structure.snippets,
          nextStep:
            equationCandidates.length > 0
              ? '如果任务是修改公式，请开启 writing_docx_begin_offline_transaction，再根据 offline structure equations 的 equationNumberText/locator/tableIndex/rowIndex/equationColumnIndex 选择目标，调用 writing_docx_offline_execute_action 的 docx.offline.equation.replaceByLocator；不要要求用户先选中公式。'
              : structure.candidates.length > 0
                ? '请选择最高可信候选，或直接调用 writing_docx_resolve_insert_position / writing_docx_insert_image 写入图片。'
                : '未发现明确候选；请结合 headings/figures/tables/equations 选择更具体的 figureLabel/title/nearText/section/equationNumberText 后再解析。'
        })
      }
      case 'writing_docx_resolve_insert_position': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const resolvedPosition = await resolveDocxImageInsertPosition({
          args: await buildDocxImageInsertArgsWithAssetHints(args),
          filePath,
          session
        })
        const target = resolvedPosition.target || null
        const candidate = resolvedPosition.candidate || null
        return JSON.stringify({
          success: Boolean(target && candidate),
          filePath,
          target: target ? buildDocxTargetToolSummary(target) : null,
          targetId: target?.id || null,
          candidate,
          candidates: resolvedPosition.candidates.slice(0, 5),
          nextStep:
            target && candidate
              ? '已确定插图位置并创建 live target。请调用 writing_docx_insert_image({ filePath, imagePath 或 dataUrl, targetId }) 写入图片，不要要求用户手动选择。'
              : '未能从图号、图题、章节或附近文字中确定安全插图位置。此时才需要让用户在 Word 中选择插入位置并使用“加入聊天”。'
        })
      }
      case 'writing_docx_select_target': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const targetId = String(args.targetId || '').trim()
        if (!targetId) return JSON.stringify({ success: false, error: 'targetId 不能为空' })
        const selected = await session.selectTarget(targetId)
        return JSON.stringify({ success: selected, filePath, targetId })
      }
      case 'writing_eipaper_get_context': {
        const { document, filePath } = await readEIPaperDocumentForTool(args.filePath)
        const targetId = String(args.targetId || '').trim()
        const annotation = targetId ? document.annotations.find((item) => item.id === targetId) : null
        const start = annotation ? annotation.start : Math.max(0, Number(args.start || 0))
        const end = annotation
          ? annotation.end
          : Math.min(document.bodyText.length, Math.max(start, Number(args.end || start)))
        const section =
          (annotation?.sectionId && document.sections.find((item) => item.id === annotation.sectionId)) ||
          document.sections
            .filter((item) => start >= item.start && start <= item.end)
            .sort((left, right) => right.level - left.level)[0] ||
          null
        const blocks = buildEIPaperTextBlockRanges(document.markdown)
          .filter((block) => block.start < end && block.end > start)
          .map((block) => {
            const blockStart = Math.max(block.start, start)
            const blockEnd = Math.min(block.end, end)
            return {
              index: block.index,
              kind: block.kind,
              level: block.level,
              range: { start: blockStart, end: blockEnd },
              lineRange: { start: block.lineStart, end: block.lineEnd },
              text: document.bodyText.slice(blockStart, blockEnd)
            }
          })
        return JSON.stringify({
          success: true,
          filePath,
          title: document.meta.title,
          targetId: annotation?.id || null,
          kind: annotation?.kind || normalizeEIPaperKind(args.kind) || null,
          status: annotation?.status || null,
          score: annotation?.score ?? null,
          range: { start, end },
          section: section
            ? {
                id: section.id,
                title: section.title,
                level: section.level,
                range: { start: section.start, end: section.end }
              }
            : null,
          text: document.bodyText.slice(start, end),
          blocks,
          before: document.bodyText.slice(Math.max(0, start - 800), start),
          after: document.bodyText.slice(end, Math.min(document.bodyText.length, end + 800)),
          sourceExcerpt: annotation?.sourceExcerpt || ''
        })
      }
      case 'writing_eipaper_list_targets': {
        const { document, filePath } = await readEIPaperDocumentForTool(args.filePath)
        const kind = normalizeEIPaperKind(args.kind)
        const status = normalizeEIPaperStatus(args.status)
        const sectionId = String(args.sectionId || '').trim()
        const batchId = String(args.batchId || '').trim()
        const rawLimit = Number(args.limit ?? 20)
        const rawOffset = Number(args.offset ?? 0)
        const limit = Math.max(1, Math.min(20, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 20))
        const requestedOffset = Math.max(0, Number.isFinite(rawOffset) ? Math.floor(rawOffset) : 0)
        const offset = status === 'rewriting' ? 0 : requestedOffset
        const section = sectionId ? document.sections.find((item) => item.id === sectionId) : null
        const allTargets = document.annotations
          .filter((annotation) => !kind || annotation.kind === kind)
          .filter((annotation) => !status || annotation.status === status)
          .filter((annotation) => !section || (annotation.start >= section.start && annotation.end <= section.end))
          .filter((annotation) => !batchId || annotation.notes?.includes(`batch:${batchId}`))
          .sort((left, right) => left.start - right.start)
          .map((annotation) => ({
            id: annotation.id,
            kind: annotation.kind,
            status: annotation.status,
            score: annotation.score,
            range: { start: annotation.start, end: annotation.end },
            sectionId: annotation.sectionId,
            textPreview: document.bodyText.slice(annotation.start, Math.min(annotation.end, annotation.start + 260))
          }))
        const targets = allTargets.slice(offset, offset + limit)
        const paginationState = buildEipaperListTargetsPaginationState({
          count: targets.length,
          limit,
          requestedOffset,
          status,
          totalCount: allTargets.length
        })
        return JSON.stringify({
          success: true,
          filePath,
          count: targets.length,
          totalCount: allTargets.length,
          limit,
          offset: paginationState.offset,
          requestedOffset: paginationState.requestedOffset,
          hasMore: paginationState.hasMore,
          nextOffset: paginationState.nextOffset,
          paginationMode: paginationState.paginationMode,
          paginationHint: paginationState.paginationHint,
          targets
        })
      }
      case 'writing_scan_templates': {
        const [availableTemplates, writableTemplates] = await Promise.all([
          window.api.latex.scanTemplates(projectDataPath).catch(() => []),
          Promise.resolve(buildWritableLatexTemplateList())
        ])
        const customTemplates = availableTemplates.filter((template) => template.source === 'custom')
        const texDistTemplates = availableTemplates.filter((template) => template.source !== 'custom')

        return JSON.stringify({
          builtinTemplates: writableTemplates,
          customTemplates,
          texDistributionTemplates: texDistTemplates,
          recommendedTemplateIds: [...writableTemplates, ...customTemplates].map((template) => template.id)
        })
      }
      case 'writing_get_template_detail': {
        const templateId = String(args.templateId || '').trim()
        if (!templateId) {
          return JSON.stringify({ success: false, error: 'templateId 不能为空' })
        }

        const includeContent = parseBooleanArg(args.includeContent, false)
        const [availableTemplates, writableTemplates] = await Promise.all([
          window.api.latex.scanTemplates(projectDataPath).catch(() => []),
          Promise.resolve(buildWritableLatexTemplateList())
        ])
        const builtinTemplate = writableTemplates.find((template) => template.id === templateId)
        const externalTemplate = (availableTemplates as LatexTemplateOption[]).find(
          (template) => template.id === templateId
        )
        const template = builtinTemplate || externalTemplate
        const builtinDefinition = LATEX_TEMPLATES[templateId as keyof typeof LATEX_TEMPLATES]

        if (!template && !builtinDefinition) {
          return JSON.stringify({ success: false, error: `未找到模板: ${templateId}` })
        }

        return JSON.stringify({
          success: true,
          templateId,
          template: template || {
            id: templateId,
            name: builtinDefinition?.name || templateId,
            source: 'builtin',
            recipe: builtinDefinition?.recipe
          },
          recipe: template?.recipe || builtinDefinition?.recipe || '',
          contentPreview: includeContent ? String(builtinDefinition?.content || '').slice(0, 4000) : '',
          contentAvailable: Boolean(builtinDefinition?.content),
          switchTool: 'writing_request_template_switch',
          compileTool: 'writing_compile_latex',
          migrationHint:
            '模板工具只负责确定性切换或落地骨架。若已有正文，AI 需要先读取 main.tex，自行迁移正文，再单独调用 writing_compile_latex 验证。'
        })
      }
      case 'writing_check_quality_patterns':
        return JSON.stringify(checkWritingQualityPatterns(String(args.text || args.content || '')))
      case 'writing_analyze_style_profile':
        return JSON.stringify(
          analyzeWritingStyleProfile(String(args.text || args.content || ''), String(args.label || 'sample'))
        )
      case 'writing_get_revision_matrix':
        return JSON.stringify(
          (await getRevisionMatrix({
            projectDataPath,
            matrixId: typeof args.matrixId === 'string' && args.matrixId.trim() ? args.matrixId.trim() : undefined
          })) || { success: false, error: '未找到返修追踪矩阵。' }
        )
      case 'writing_validate_compliance_report':
        return JSON.stringify(
          validateComplianceReport({
            report: args.report,
            reportJson: typeof args.reportJson === 'string' ? args.reportJson : undefined,
            mode:
              args.mode === 'systematic_review' ||
              args.mode === 'evidence_synthesis' ||
              args.mode === 'other' ||
              args.mode === 'primary_research'
                ? args.mode
                : undefined
          })
        )

      // ---- 报告读取 ----
      case 'report_get_items':
        return JSON.stringify(await CrossModuleService.reportGetItems(projectId))
      case 'report_get_slides': {
        const slides = await CrossModuleService.reportGetSlides(args.itemId)
        logger.info('[TRACE_RPT_AI] tool_report_get_slides', {
          itemId: args.itemId,
          totalSlides: slides?.totalSlides || 0,
          listedSlides: Array.isArray(slides?.slides) ? slides.slides.length : 0
        })
        return JSON.stringify(slides)
      }
      case 'report_get_slide_details': {
        const pageNumbers = parseNumberListArg(args.pageNumbers)
        const slideIds = parseStringListArg(args.slideIds)
        const details = await CrossModuleService.reportGetSlideDetails(args.itemId, { pageNumbers, slideIds })
        logger.info('[TRACE_RPT_AI] tool_report_get_slide_details', {
          itemId: args.itemId,
          pageNumbersCount: pageNumbers.length,
          slideIdsCount: slideIds.length,
          success: !!details?.success,
          pageResultCount: Array.isArray(details?.pages) ? details.pages.length : 0
        })
        return JSON.stringify(details)
      }
      case 'report_get_styles': {
        return JSON.stringify(await CrossModuleService.reportGetStyles(args.itemId))
      }
      case 'report_get_deck': {
        return JSON.stringify(
          await CrossModuleService.reportGetDeck(String(args.itemId || '').trim(), {
            includeHtml: parseBooleanArg(args.includeHtml, false)
          })
        )
      }
      case 'report_validate_html_deck': {
        return JSON.stringify(
          await CrossModuleService.reportValidateHtmlDeck({
            itemId: args.itemId ? String(args.itemId).trim() : undefined,
            slides: normalizeReportDeckSlidesArg(args.slides),
            strict: parseBooleanArg(args.strict, false)
          })
        )
      }
      case 'report_get_template': {
        const styles = await CrossModuleService.reportGetStyles(args.itemId)
        return JSON.stringify({
          ...styles,
          deprecated: true,
          message: 'report_get_template 已迁移为 report_get_styles；模板现在只是风格提示，不再返回固定版式 HTML。'
        })
      }
      case 'report_get_annotations':
        return JSON.stringify(await CrossModuleService.reportGetAnnotations(args.itemId))
      case 'report_delete_annotations': {
        const annotationIds = parseStringListArg(args.annotationIds)
        const annotationId = String(args.annotationId || '').trim()
        if (annotationId) {
          annotationIds.push(annotationId)
        }
        return JSON.stringify(
          await CrossModuleService.reportDeleteAnnotations({
            itemId: String(args.itemId || '').trim(),
            annotationIds: Array.from(new Set(annotationIds)),
            slideIndex:
              args.slideIndex === undefined || args.slideIndex === null || String(args.slideIndex).trim() === ''
                ? undefined
                : Number(args.slideIndex),
            elementSelector: String(args.elementSelector || '').trim() || undefined,
            contentIncludes: String(args.contentIncludes || '').trim() || undefined
          })
        )
      }
      case 'report_get_speaker_notes':
        return JSON.stringify(await CrossModuleService.reportGetSpeakerNotes(args.itemId))

      // ---- 灵感修改 ----
      case 'idea_add_node': {
        const normalizedLabel = normalizeIdeaText(args.label)
        const normalizedDescription = normalizeIdeaText(args.description)
        const normalizedBlocks = normalizeIdeaBlocks(args.blocks)
        const hasBlocks = Boolean(normalizedBlocks?.length)
        if (!normalizedLabel.trim() && !normalizedDescription.trim() && !hasBlocks) {
          return JSON.stringify({
            success: false,
            error:
              '节点标题、描述或 blocks 至少需要提供一项有效内容。请重新调用 idea_add_node，并传入非空 label/description，或传入真实 blocks 数组。'
          })
        }
        const newId = await CrossModuleService.ideaAddNode(args.mapId, args.parentId, {
          label: args.label,
          description: args.description,
          blocks: args.blocks,
          relatedPapers: args.relatedPapers
        })
        return JSON.stringify({
          success: !!newId,
          newNodeId: newId,
          hasBlocks,
          ...(!newId
            ? {
                error: '节点创建失败。请检查 mapId、parentId 以及节点内容是否有效。'
              }
            : {}),
          ...(!hasBlocks && newId
            ? {
                blocksReminder:
                  'No blocks argument was received. If this was intended as a research direction / brainstorm / structured aggregate node, immediately call idea_edit_node with a real blocks array.'
              }
            : {})
        })
      }
      case 'idea_edit_node': {
        const ok = await CrossModuleService.ideaEditNode(args.mapId, args.nodeId, {
          label: args.label,
          description: args.description,
          annotation: args.annotation,
          blocks: args.blocks,
          relatedPapers: args.relatedPapers
        })
        return JSON.stringify({ success: ok })
      }
      case 'idea_split_block': {
        return JSON.stringify(await CrossModuleService.ideaSplitBlock(args.mapId, args.nodeId, args.blockId))
      }
      case 'idea_delete_node': {
        const ok = await CrossModuleService.ideaDeleteNode(args.mapId, args.nodeId)
        return JSON.stringify({ success: ok })
      }

      // ---- 编程修改 ----
      case 'coding_generate_and_verify': {
        const normalizedContent = String(args.content || '').trim()
        const requestedFileName = sanitizeGeneratedFileName(args.fileName)

        if (!isLikelySourceCode(normalizedContent)) {
          return JSON.stringify({
            success: false,
            error:
              'coding_generate_and_verify 现已改为纯工具，不再接受自然语言需求，也不会在工具内部再次调用 AI。请先由 AI 自己生成完整源码，再把源码通过 content 传入，或直接使用 coding_create_file / coding_edit_file / terminal_* 工具。'
          })
        }

        const finalCode = unwrapMarkdownCodeFence(normalizedContent)
        const finalFileName = requestedFileName

        const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)
        throwIfCrossToolAborted(abortSignal)
        await CodingWorkspaceGateway.ensureWorkspaceRoot(projectId, projectDataPath).catch(() => {})

        const writeResult = await CrossModuleService.codingCreateFile(
          projectId,
          projectDataPath,
          finalFileName,
          finalCode
        )
        if (!writeResult.success) {
          return JSON.stringify({
            ...writeResult,
            error: writeResult.error || `代码文件写入失败: ${finalFileName}`
          })
        }

        const requestText = normalizedContent
        throwIfCrossToolAborted(abortSignal)
        const initialVerificationResult = await runCodingVerification(finalFileName, requestText, context)
        const verification = initialVerificationResult.verification
        const verificationPassed = initialVerificationResult.passed

        return JSON.stringify({
          success: verificationPassed !== false,
          fileName: writeResult.fileName || finalFileName,
          filePath: writeResult.filePath || `${workspace.rootPath}/${finalFileName}`,
          graphUpdated: writeResult.graphUpdated,
          graphStatus: writeResult.graphStatus,
          affectedNodes: writeResult.affectedNodes,
          graphUpdateError: writeResult.graphUpdateError,
          initialVerification: initialVerificationResult.verification,
          verification,
          verificationPassed
        })
      }
      case 'coding_graph_analyze':
        return JSON.stringify(
          await CrossModuleService.codingGraphAnalyze(projectId, projectDataPath, {
            force: parseBooleanArg(args.force, false)
          })
        )
      case 'coding_create_file':
        return JSON.stringify(
          await CrossModuleService.codingCreateFile(projectId, projectDataPath, args.fileName, args.content)
        )
      case 'coding_edit_file':
        return JSON.stringify(
          await CrossModuleService.codingEditFile(projectId, projectDataPath, args.filePath, {
            content: typeof args.content === 'string' ? args.content : undefined,
            newContent: typeof args.newContent === 'string' ? args.newContent : undefined,
            oldContent: typeof args.oldContent === 'string' ? args.oldContent : undefined,
            replaceEntireFile: parseBooleanArg(args.replaceEntireFile, false)
          })
        )
      case 'coding_graph_patch_files':
        return JSON.stringify(
          await CrossModuleService.codingGraphPatchFiles(projectId, projectDataPath, {
            files: normalizeStringListArg(args.files),
            mutation: String(args.mutation || '').trim() as any
          })
        )
      case 'coding_graph_apply_semantics':
        return JSON.stringify(
          await CrossModuleService.codingGraphApplySemantics(projectId, projectDataPath, {
            nodes: normalizeStructuredArrayArg(args.nodes, args.nodesJson),
            layers: normalizeStructuredArrayArg(args.layers, args.layersJson),
            tour: normalizeStructuredArrayArg(args.tour, args.tourJson),
            source: 'opencode'
          })
        )
      case 'coding_graph_delete':
        return JSON.stringify(await CrossModuleService.codingGraphDelete(projectId, projectDataPath))

      // ---- 写作修改 ----
      case 'writing_generate_and_compile':
        return JSON.stringify({
          success: false,
          deprecated: true,
          error:
            'writing_generate_and_compile 已废弃。请先调用 writing_get_items 获取 mainTexPath，再使用 file_create / file_append / file_replace 分段写入 main.tex，最后单独调用 writing_compile_latex。'
        })
      case 'writing_update_content':
        return JSON.stringify({
          success: false,
          deprecated: true,
          error:
            'writing_update_content 已废弃。请先调用 writing_get_items 获取 mainTexPath，再使用 file_create / file_append / file_replace 分段写入 main.tex。'
        })
      case 'writing_save_revision_matrix':
        return JSON.stringify(
          await saveRevisionMatrix({
            projectId,
            projectDataPath,
            matrixId: typeof args.matrixId === 'string' && args.matrixId.trim() ? args.matrixId.trim() : undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            items: args.items,
            itemsJson: typeof args.itemsJson === 'string' ? args.itemsJson : undefined
          })
        )
      case 'writing_check_citation_integrity':
        return JSON.stringify(await runCitationIntegrityCheck(args, { projectId, projectDataPath }))
      case 'writing_export_research_document':
        return JSON.stringify(await runExportResearchDocument(args, { projectId, projectDataPath }))
      case 'references_export_bibtex':
        return JSON.stringify(await runExportLibraryBibtex(args, { projectId, projectDataPath }))
      case 'writing_check_format':
        return JSON.stringify(await runFormatCheck(args, { projectId, projectDataPath }))
      case 'writing_split_reviewer_comments':
        return JSON.stringify(await runSplitReviewerComments(args, { projectId, projectDataPath }))
      case 'writing_export_response_letter':
        return JSON.stringify(await runExportResponseLetter(args, { projectId, projectDataPath }))
      case 'writing_set_template': {
        const item = await db.writing_items.get(args.itemId)
        if (!item) {
          return JSON.stringify({ success: false, error: `写作子项不存在: ${args.itemId}` })
        }

        const templateId = String(args.templateId || '').trim()
        if (!templateId) {
          return JSON.stringify({ success: false, error: 'templateId 不能为空' })
        }

        await db.writing_items.update(item.id, { templateId })

        if (args.replaceContent) {
          const builtinTemplate = LATEX_TEMPLATES[templateId as keyof typeof LATEX_TEMPLATES]
          const templateContent = builtinTemplate?.content?.trim()
          if (templateContent && item.filePath) {
            await window.api.file.mkdir(item.filePath).catch(() => {})
            await window.api.file.write(`${item.filePath}/main.tex`, templateContent)
          } else if (templateId.startsWith('custom:') && item.filePath) {
            const availableTemplates = (await window.api.latex
              .scanTemplates(projectDataPath)
              .catch(() => [])) as LatexTemplateOption[]
            const customTemplate = availableTemplates.find(
              (template) => template.id === templateId && template.source === 'custom'
            )

            if (!customTemplate) {
              return JSON.stringify({ success: false, error: `未找到自定义模板: ${templateId}` })
            }

            await window.api.file.mkdir(item.filePath).catch(() => {})
            await materializeCustomLatexTemplate(customTemplate, item.filePath)
          }
        }

        return JSON.stringify({
          success: true,
          itemId: item.id,
          templateId,
          replacedContent: Boolean(args.replaceContent)
        })
      }
      case 'writing_request_template_switch': {
        return await executeCrossTool(
          'writing_set_template',
          {
            itemId: args.itemId,
            templateId: args.templateId,
            replaceContent: parseBooleanArg(args.replaceContent, false)
          },
          context
        )
      }
      case 'writing_compile_latex': {
        const item = await db.writing_items.get(args.itemId)
        if (!item?.filePath) {
          return JSON.stringify({ success: false, error: `写作子项不存在或缺少 filePath: ${args.itemId}` })
        }

        const mainTexPath = `${item.filePath}/main.tex`
        const templateRecipe = item.templateId
          ? LATEX_TEMPLATES[item.templateId as keyof typeof LATEX_TEMPLATES]?.recipe
          : undefined
        const recipe = String(args.recipe || templateRecipe || 'pdflatex')
        const compileResult = await window.api.latex.compile(mainTexPath, recipe)
        const rawLog = compileResult.log || (await window.api.latex.getLog(mainTexPath).catch(() => ''))
        const logPreview = truncateCrossResult(rawLog || '', 4000)
        const errorSamples = sampleCrossMessages(compileResult.errors || [], 8)
        const warningSamples = sampleCrossMessages(compileResult.warnings || [], 12)
        // 这些结构性告警说明"编译过了但产出不对"（参考文献没接进来 / 章节被 \end{document} 截断在 PDF 外），
        // 即使 success=true 也要让 AI 关注并修复，不能当成功草草收尾。
        const hasStructuralWarning = (compileResult.warnings || []).some(
          (w) => String(w).includes('[参考文献未生效]') || String(w).includes('[章节未进入PDF]')
        )
        const attentionRequired =
          !compileResult.success ||
          compileResult.timedOut === true ||
          Boolean(compileResult.diagnosisMessage) ||
          hasStructuralWarning
        const pdfGenerated = Boolean(compileResult.pdfPath)
        const summary = buildLatexCompileSummary({
          success: compileResult.success,
          pdfGenerated,
          diagnosisMessage: compileResult.diagnosisMessage,
          timedOut: compileResult.timedOut === true,
          errorSamples,
          warningSamples
        })
        const focusRequest = {
          projectId,
          itemId: item.id,
          pdfPath: compileResult.pdfPath || null,
          showPdfPreview: pdfGenerated,
          showCompileLog: attentionRequired
        }

        WritingWorkspaceFocusService.requestFocus(focusRequest)
        NavigationService.navigate?.(`/project/${projectId}/writing`)

        return JSON.stringify({
          attentionRequired,
          summary,
          success: compileResult.success,
          pdfGenerated,
          itemId: item.id,
          templateId: item.templateId || 'plain',
          recipe,
          pdfPath: compileResult.pdfPath,
          errorCount: compileResult.errors?.length || 0,
          warningCount: compileResult.warnings?.length || 0,
          errors: errorSamples,
          warnings: warningSamples,
          timedOut: compileResult.timedOut === true,
          timeoutMs: compileResult.timeoutMs,
          diagnosisCode: compileResult.diagnosisCode,
          diagnosisMessage: compileResult.diagnosisMessage,
          diagnostics: compileResult.diagnostics || [],
          logPreview,
          openedWorkspace: true,
          openedFilePath: mainTexPath,
          openedPdfPath: compileResult.pdfPath || null
        })
      }
      case 'writing_commit_pdf_annotation_changes': {
        const item = await db.writing_items.get(String(args.itemId || '').trim())
        if (!item?.filePath) {
          return JSON.stringify({
            success: false,
            error: `写作子项不存在或缺少 filePath: ${String(args.itemId || '')}`
          })
        }

        const pdfPath = String(args.pdfPath || '').trim()
        if (!pdfPath) {
          return JSON.stringify({ success: false, error: 'pdfPath 不能为空' })
        }

        const rawChanges = Array.isArray(args.changes)
          ? args.changes
          : parseJsonPayload<PdfAnnotationCommitChange[]>(String(args.changesJson || args.changes || ''))
        const changes = Array.isArray(rawChanges)
          ? rawChanges
              .map((change) => ({
                annotationId: String(change?.annotationId || '').trim(),
                summary: String(change?.summary || '').trim(),
                details: String(change?.details || '').trim() || undefined
              }))
              .filter((change) => change.annotationId && change.summary)
          : []

        if (!changes.length) {
          return JSON.stringify({
            success: false,
            error: 'changes 不能为空，且每项都必须包含 annotationId 和 summary'
          })
        }

        const nextAnnotations = parsePdfAnnotationsJson(item.pdfAnnotationsJson)
        const nextAiChanges = parsePdfAiChangesJson(item.pdfAiChangesJson)
        const commitResult = commitPdfAnnotationChanges({
          annotations: nextAnnotations,
          aiChanges: nextAiChanges,
          pdfPath,
          changes
        })

        await db.writing_items.update(item.id, {
          pdfAnnotationsJson: serializePdfAnnotations(commitResult.annotations),
          pdfAiChangesJson: serializePdfAiChanges(commitResult.aiChanges)
        })

        WritingWorkspaceFocusService.requestFocus({
          projectId,
          itemId: item.id,
          pdfPath,
          showPdfPreview: true
        })
        NavigationService.navigate?.(`/project/${projectId}/writing`)

        return JSON.stringify({
          success: true,
          itemId: item.id,
          pdfPath,
          committedAnnotationIds: commitResult.committedAnnotationIds,
          aiChangeCount: commitResult.aiChanges.length
        })
      }
      case 'writing_docx_save_revision': {
        const rawReplacementText = String(args.replacementText || '').trim()
        if (!rawReplacementText) {
          return JSON.stringify({ success: false, error: 'replacementText 不能为空' })
        }

        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        return enqueueDocxSaveRevisionForFile(filePath, async () => {
          // offline_get_structure locators are paragraph-relative ({paraId|paragraphIndex, range}):
          // turn them into live plain-text offsets (the range stays a disambiguation hint for sourceText)
          const rawLocator =
            typeof args.locator === 'string' ? parseJsonPayload<Record<string, unknown>>(args.locator) : args.locator
          if (
            rawLocator &&
            typeof rawLocator === 'object' &&
            (rawLocator.paraId || Number.isFinite(Number(rawLocator.paragraphIndex)))
          ) {
            const paragraphRange =
              rawLocator.range && typeof rawLocator.range === 'object'
                ? (rawLocator.range as { end: number; start: number })
                : undefined
            const absolute = await session.resolveLocatorRange({
              paraId: typeof rawLocator.paraId === 'string' ? rawLocator.paraId : undefined,
              paragraphIndex: Number.isFinite(Number(rawLocator.paragraphIndex))
                ? Number(rawLocator.paragraphIndex)
                : undefined,
              range: paragraphRange
            })
            args.locator = absolute
              ? { ...rawLocator, paragraphRange, range: absolute }
              : { ...rawLocator, paragraphRange, range: undefined }
          }
          const activeOfflineTransaction = await getActiveDocxOfflineTransactionForTool({ filePath, session })
          if (activeOfflineTransaction) {
            return JSON.stringify(
              buildDocxSaveRevisionBlockedByOfflineTransactionResponse(filePath, activeOfflineTransaction)
            )
          }
          const preferredKinds = parseStringListArg(args.selectedKinds)
            .map((item) => normalizeDocxReviewKind(item))
            .filter((item): item is WritingDocxReviewKind => Boolean(item))
          const normalizedKind = normalizeDocxReviewKind(args.kind)
          const workflowKind = normalizeDocxWorkflowKind(args.workflowKind)
          const hasTargetId = Boolean(String(args.targetId || '').trim())
          const hasExplicitSaveLocator = hasDocxSaveRevisionLocatorArgs(args)
          const target =
            (await findDocxTarget(session, args.targetId)) ||
            (hasTargetId || hasExplicitSaveLocator
              ? undefined
              : await chooseCurrentDocxTarget(
                  session,
                  preferredKinds.length ? preferredKinds : normalizedKind ? [normalizedKind] : []
                ))
          if (hasTargetId && !target) {
            return JSON.stringify({ success: false, error: `未找到 DOCX 审阅目标: ${String(args.targetId)}` })
          }
          // 批量模式（未指定 targetId、未给显式 locator/range）下，若所有审阅目标都已生成候选批注，
          // 直接返回“已全部完成”，避免 chooseCurrentDocxTarget 返回空后落入“重新读取 get_context”的死循环。
          if (!hasTargetId && !target && !hasExplicitSaveLocator) {
            const progress = summarizeDocxTargetProgress(
              await listAllDocxTargets(session),
              normalizedKind ? [normalizedKind] : undefined
            )
            if (progress.done) {
              return JSON.stringify({
                success: true,
                filePath,
                candidateCreated: false,
                summary: progress,
                allDone: true,
                nextStep:
                  '所有审阅目标都已生成候选批注预览，没有需要继续处理的目标。请停止并向用户汇报，等待用户在 EasyIdea 中采纳或放弃。'
              })
            }
          }
          const reviewKind = normalizedKind || target?.kind || preferredKinds[0]
          if (!reviewKind) {
            return JSON.stringify({
              success: false,
              candidateCreated: false,
              error:
                'writing_docx_save_revision 缺少 kind。无 targetId 时必须显式传 kind:"polish"、"plagiarism" 或 "ai_rate"。',
              nextStep:
                '全文/每段固定审阅润色预览请逐段调用 writing_docx_save_revision({ filePath, kind:"polish", locator 或 range, replacementText })，每批最多 20 个候选。'
            })
          }
          if (workflowKind === 'direct_edit') {
            return JSON.stringify(
              buildDocxSaveRevisionBlockedForDirectEditResponse(
                filePath,
                target?.id || String(args.targetId || '').trim() || null
              )
            )
          }

          const snapshot = target?.selectionSnapshot
          const allowPlainTextFallback = parseBooleanArg(args.allowPlainTextFallback, false)
          const explicitSaveRange = getDocxSaveRevisionExplicitRange(args)
          const hasExplicitRange = Boolean(explicitSaveRange)
          const canUseSnapshot = isDocxSelectionSnapshotCompatibleWithTarget(snapshot, target)
          let liveSelectionForStructure: Awaited<ReturnType<WordDocxEditorSessionApi['getSelectionContext']>> | null =
            null
          let range = explicitSaveRange || (canUseSnapshot ? snapshot?.range : undefined) || target?.range || null
          if (range && (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start)) {
            return JSON.stringify({ success: false, error: 'start/end 范围无效' })
          }

          let explicitSourceText: string | undefined =
            target?.metadata?.rewriteScopeReady === true && typeof target.metadata.rewriteText === 'string'
              ? target.metadata.rewriteText
              : canUseSnapshot
                ? snapshot?.text
                : target?.text
          let rewriteBefore = (canUseSnapshot ? snapshot?.before : undefined) || target?.before
          let rewriteAfter = (canUseSnapshot ? snapshot?.after : undefined) || target?.after
          let resolvedLocatorSource: string | undefined
          let resolvedLocatorDiagnostics: Record<string, unknown> | undefined
          // 内容匹配失败时按锚点兜底命中的现有目标（方向1）；其 runtimeSelectionId 用于直接写回。
          let recoveredAnchorTarget: WritingDocxReviewTarget | undefined
          const targetRangeMatchesExplicit =
            hasExplicitRange &&
            target?.range &&
            range &&
            target.range.start === range.start &&
            target.range.end === range.end
          const canUseCachedRewriteScope = Boolean(
            target &&
              range &&
              target.text &&
              (!shouldExpandDocxTargetScope(target) ||
                target.metadata?.rewriteScopeVersion === DOCX_REWRITE_SCOPE_VERSION ||
                targetRangeMatchesExplicit) &&
              (target.metadata?.rewriteScopeReady === true || targetRangeMatchesExplicit)
          )
          // 每写一条候选（修订 + 批注）都会改变后续段落的 plain-text offset，存储的 target.range 可能已过期。
          // 保存前先用 refreshTargetAnchor 按目标在编辑器中的 live 锚点（批注范围或运行时锚点）重算最新 range/text；
          // 仅当刷新结果与 stored range 不同（确已漂移）时才覆盖，新鲜目标不受影响。
          let targetNativeRefreshed = false
          let refreshedTargetRange: { end: number; start: number } | undefined
          if (target?.id) {
            const refreshed = await session.refreshTargetAnchor(target.id).catch(() => null)
            const r = refreshed?.range
            if (r && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start) {
              refreshedTargetRange = { end: r.end, start: r.start }
              if (!(target.range && target.range.start === r.start && target.range.end === r.end)) {
                range = refreshedTargetRange
                explicitSourceText = refreshed?.text || explicitSourceText
                rewriteBefore = refreshed?.before || rewriteBefore
                rewriteAfter = refreshed?.after || rewriteAfter
                resolvedLocatorSource = 'targetAnchorRefreshed'
                targetNativeRefreshed = true
              }
            }
          }
          // 备用：JS plainText 内容锚定（注意 JS offset 与原生 offset 在有批注后会分叉，仅在原生刷新未改变 range 时兜底）。
          let targetContentAnchored = false
          if (
            !targetNativeRefreshed &&
            target?.text &&
            normalizeDocxSaveRevisionComparableText(target.text).length >= 8
          ) {
            const plainText = await session.getPlainText()
            const stillMatchesRange =
              range && range.end <= plainText.length
                ? areComparableTextsCompatible(plainText.slice(range.start, range.end), target.text)
                : false
            if (!stillMatchesRange) {
              const anchored = resolveDocxSaveRevisionLocator(plainText, {
                sourceText: target.text,
                originalText: target.text,
                range: range || target.range,
                contextBefore: target.before,
                contextAfter: target.after
              })
              if (anchored.ok) {
                range = anchored.range
                explicitSourceText = anchored.sourceText
                rewriteBefore = anchored.before
                rewriteAfter = anchored.after
                resolvedLocatorSource = `target:${anchored.locatorSource}`
                targetContentAnchored = true
              }
            }
          }
          if (targetNativeRefreshed || targetContentAnchored) {
            // 已用原生刷新（或 JS 内容锚定）拿到当前真实区间，跳过下面会复用 stale range / stale snapshot 的分支。
          } else if (
            canUseSnapshot &&
            target?.metadata?.rewriteScopeReady !== true &&
            snapshot?.text?.trim() &&
            snapshot.range?.end > snapshot.range.start
          ) {
            range = snapshot.range
            explicitSourceText = snapshot.text
            rewriteBefore = snapshot.before
            rewriteAfter = snapshot.after
          } else if (target && range && canUseCachedRewriteScope) {
            explicitSourceText = target.text
            rewriteBefore = target.before
            rewriteAfter = target.after
          } else if (target && range) {
            const plainText = await session.getPlainText()
            const scope = expandDocxRewriteScope(plainText, range, shouldExpandDocxTargetScope(target))
            range = scope.range
            explicitSourceText = scope.text || target.text
            rewriteBefore = plainText.slice(Math.max(0, scope.range.start - 900), scope.range.start)
            rewriteAfter = plainText.slice(scope.range.end, Math.min(plainText.length, scope.range.end + 900))
          } else if (!target && range) {
            const plainText = await session.getPlainText()
            const locatorResolution = resolveDocxSaveRevisionLocator(plainText, args)
            if (!locatorResolution.ok) {
              // 方向1：内容匹配失败时，先按锚点在现有目标里兜底命中（绕过引用标记字符差异），命中则改走锚点写回。
              recoveredAnchorTarget = await recoverDocxSaveRevisionTargetByAnchor(
                session,
                getSourceTextHint(args),
                reviewKind
              )
              if (!recoveredAnchorTarget) {
                return JSON.stringify({
                  success: false,
                  candidateCreated: false,
                  code: locatorResolution.code,
                  error: locatorResolution.error,
                  range: locatorResolution.range || range,
                  candidates: locatorResolution.candidates,
                  diagnostics: locatorResolution.diagnostics,
                  nextStep:
                    locatorResolution.code === 'docx_save_revision_locator_ambiguous'
                      ? '请用 offline_get_structure 返回的同一 paragraph locator，同时传 sourceText/contextBefore/contextAfter 后重试；不要要求用户先选一段。'
                      : '请重新读取 writing_docx_offline_get_structure 的 paragraphs[].locator/range/text/contextBefore/contextAfter 后重试；不要退回要求用户选择一段。'
                })
              }
              range = recoveredAnchorTarget.range || range
              explicitSourceText = recoveredAnchorTarget.text
              rewriteBefore = recoveredAnchorTarget.before
              rewriteAfter = recoveredAnchorTarget.after
              resolvedLocatorSource = 'recoveredTargetAnchor'
            } else {
              range = locatorResolution.range
              explicitSourceText = locatorResolution.sourceText
              rewriteBefore = locatorResolution.before
              rewriteAfter = locatorResolution.after
              resolvedLocatorSource = locatorResolution.locatorSource
              resolvedLocatorDiagnostics = locatorResolution.diagnostics
            }
          } else if (!target && !range && hasExplicitSaveLocator) {
            const plainText = await session.getPlainText()
            const locatorResolution = resolveDocxSaveRevisionLocator(plainText, args)
            if (!locatorResolution.ok) {
              // 方向1：同上，内容匹配失败时按锚点兜底。
              recoveredAnchorTarget = await recoverDocxSaveRevisionTargetByAnchor(
                session,
                getSourceTextHint(args),
                reviewKind
              )
              if (!recoveredAnchorTarget) {
                return JSON.stringify({
                  success: false,
                  candidateCreated: false,
                  code: locatorResolution.code,
                  error: locatorResolution.error,
                  range: locatorResolution.range || null,
                  candidates: locatorResolution.candidates,
                  diagnostics: locatorResolution.diagnostics,
                  nextStep:
                    locatorResolution.code === 'docx_save_revision_locator_ambiguous'
                      ? '请用 offline_get_structure 返回的同一 paragraph locator，同时传 sourceText/contextBefore/contextAfter 后重试；不要要求用户先选一段。'
                      : '请重新读取 writing_docx_offline_get_structure 的 paragraphs[].locator/range/text/contextBefore/contextAfter 后重试；不要退回要求用户选择一段。'
                })
              }
              range = recoveredAnchorTarget.range || range
              explicitSourceText = recoveredAnchorTarget.text
              rewriteBefore = recoveredAnchorTarget.before
              rewriteAfter = recoveredAnchorTarget.after
              resolvedLocatorSource = 'recoveredTargetAnchor'
            } else {
              range = locatorResolution.range
              explicitSourceText = locatorResolution.sourceText
              rewriteBefore = locatorResolution.before
              rewriteAfter = locatorResolution.after
              resolvedLocatorSource = locatorResolution.locatorSource
              resolvedLocatorDiagnostics = locatorResolution.diagnostics
            }
          } else if (!target && !range) {
            const selection = await session.getSelectionContext()
            if (selection?.text?.trim() && selection.range?.end > selection.range.start) {
              liveSelectionForStructure = selection
              range = selection.range
              explicitSourceText = selection.text
              rewriteBefore = selection.before
              rewriteAfter = selection.after
            }
          }
          const structureSource = getDocxStructureGuardSource(
            canUseSnapshot ? snapshot : undefined,
            target?.selectionSnapshot,
            liveSelectionForStructure
          )
          if (isDocxComplexContentKind(structureSource?.contentKind) && !allowPlainTextFallback) {
            return JSON.stringify(
              buildDocxStructuredRevisionBlockResponse({
                allowPlainTextFallback,
                filePath,
                range,
                runtimeSelectionId:
                  getDocxTargetRuntimeSelectionId(target) || liveSelectionForStructure?.anchor?.runtimeSelectionId,
                source: structureSource,
                targetId: target?.id || String(args.targetId || '').trim() || null
              })
            )
          }
          if (!target && !range && !recoveredAnchorTarget) {
            return JSON.stringify({
              success: false,
              error:
                '当前 DOCX 没有可写回的 live 目标、targetId、start/end、range、locator 或唯一 sourceText。全文/每段固定审阅润色预览请传 offline_get_structure paragraphs[].locator/range，而不是要求用户先选一段。'
            })
          }
          // 幂等去重：显式 locator/range 批量路径没有 targetId，下游 insertTrackedChange 会新铸 id，
          // 模型重读结构/重试时对同一段再调一次就会新增一条重复批注。按“同 kind + 规范化 sourceText 完全相等”
          // 在现有目标里查：已存在候选则跳过重复创建；否则复用其 id/commentId 写入而不新建。
          let dedupeTargetId: string | undefined
          let dedupeCommentId: string | undefined
          if (!target && explicitSourceText) {
            const normalizedSource = normalizeDocxSaveRevisionComparableText(explicitSourceText)
            if (normalizedSource.length >= 8) {
              const existingTargets = await listAllDocxTargets(session)
              const matched = existingTargets.find(
                (item) =>
                  item.kind === reviewKind &&
                  normalizeDocxSaveRevisionComparableText(item.text || item.sourceExcerpt || '') === normalizedSource
              )
              if (matched) {
                if (docxTargetHasCandidate(matched)) {
                  const progress = summarizeDocxTargetProgress(existingTargets, reviewKind ? [reviewKind] : undefined)
                  return JSON.stringify({
                    success: true,
                    filePath,
                    targetId: matched.id,
                    candidateCreated: false,
                    duplicateSkipped: true,
                    summary: progress,
                    allDone: progress.done,
                    nextStep: progress.done
                      ? '该段已存在候选批注，已跳过重复创建；所有目标都已完成，请停止并向用户汇报。'
                      : `该段已存在候选批注，已跳过重复创建。还有 ${progress.remaining}/${progress.total} 个目标未处理，请处理“尚无候选批注”的其它段落，不要重复同一段。`
                  })
                }
                dedupeTargetId = matched.id
                dedupeCommentId = matched.commentId
              }
            }
          }
          const replacementText = normalizeDocxProposalReplacement(
            rawReplacementText,
            explicitSourceText || target?.text || ''
          )

          // 引用保护：润色/改写常会把原文里的引用角标（如 [29]、[15-17]、[42]）顺手丢掉。这里做确定性校验——
          // 若 replacementText 缺少了原文中的引用编号，直接拒绝并要求按原位置补回后重写，而不是生成一个丢引用的候选。
          {
            const missingCitations = findMissingDocxCitations(
              String(explicitSourceText || target?.text || ''),
              replacementText
            )
            if (missingCitations.length) {
              const missingPreview = missingCitations.join('、')
              return JSON.stringify({
                success: false,
                candidateCreated: false,
                code: 'docx_save_revision_missing_citations',
                error: `replacementText 丢失了原文的引用角标：${missingPreview}。润色/改写必须一字不差保留原文所有引用编号（如 [29]、[15-17]、[42]），按其原来的句中位置补回后重试，不要删除、合并或改写任何引用编号。`,
                missingCitations: missingPreview,
                nextStep: '把缺失的引用角标按原位置补回 replacementText 后，对同一 targetId 重新调用 save_revision。'
              })
            }
          }

          const saved = await session.insertTrackedChange(range, replacementText, {
            ...target?.metadata,
            anchor: target?.anchor || snapshot?.anchor || recoveredAnchorTarget?.anchor,
            after: rewriteAfter,
            before: rewriteBefore,
            contextAfter: rewriteAfter,
            contextBefore: rewriteBefore,
            commentId: target?.commentId || dedupeCommentId || recoveredAnchorTarget?.commentId,
            locator: args.locator,
            locatorResolved: Boolean(resolvedLocatorSource),
            locatorResolutionDiagnostics: resolvedLocatorDiagnostics,
            locatorSource: resolvedLocatorSource,
            originalText: explicitSourceText || target?.text,
            proposalText: replacementText,
            revisionId: target?.revisionId,
            runtimeSelectionId:
              target?.anchor?.runtimeSelectionId ||
              snapshot?.anchor?.runtimeSelectionId ||
              recoveredAnchorTarget?.anchor?.runtimeSelectionId,
            selectionAnchorId:
              target?.anchor?.runtimeSelectionId ||
              snapshot?.anchor?.runtimeSelectionId ||
              recoveredAnchorTarget?.anchor?.runtimeSelectionId,
            selectionSnapshot: snapshot,
            allowPlainTextFallback,
            contentKind: structureSource?.contentKind,
            equationContext: structureSource?.equationContext,
            forbiddenActions: structureSource?.forbiddenActions,
            recommendedAction: structureSource?.recommendedAction,
            rewriteRange: target?.metadata?.rewriteRange || range,
            rewriteScopeReady: target?.metadata?.rewriteScopeReady,
            rewriteScopeVersion: target?.metadata?.rewriteScopeVersion,
            rewriteText: explicitSourceText || target?.metadata?.rewriteText,
            rewriteUnit: target?.metadata?.rewriteUnit,
            sourceText: explicitSourceText || target?.text,
            structureWarnings: structureSource?.structureWarnings,
            tableContext: structureSource?.tableContext,
            targetId:
              target?.id ||
              dedupeTargetId ||
              recoveredAnchorTarget?.id ||
              String(args.targetId || '').trim() ||
              undefined,
            kind: reviewKind,
            summary: String(args.summary || '').trim() || undefined,
            sourceExcerpt: target?.sourceExcerpt || explicitSourceText,
            text: explicitSourceText || target?.text
          })
          if (!saved) {
            const failedTarget = target?.id
              ? await findDocxTarget(session, target.id).catch(() => undefined)
              : undefined
            const liveError =
              session.getLastWriteError()?.trim() ||
              (typeof failedTarget?.metadata?.liveError === 'string' && failedTarget.metadata.liveError.trim()
                ? failedTarget.metadata.liveError.trim()
                : undefined)
            void appendSaveRevisionDebug(filePath, {
              ev: 'save-fail',
              targetId:
                target?.id || dedupeTargetId || recoveredAnchorTarget?.id || String(args.targetId || '').trim() || null,
              hasTarget: Boolean(target),
              targetContentAnchored,
              targetNativeRefreshed,
              refreshedTargetRange: refreshedTargetRange || null,
              recovered: Boolean(recoveredAnchorTarget),
              locatorSource: resolvedLocatorSource || null,
              finalRange: range,
              targetRange: target?.range || null,
              argRange: explicitSaveRange || null,
              liveData: failedTarget?.metadata?.liveData ?? null,
              srcLen: String(explicitSourceText || target?.text || '').length,
              srcPreview: String(explicitSourceText || target?.text || '').slice(0, 60),
              targetTextPreview: String(target?.text || '').slice(0, 60),
              liveError: liveError || null
            })
            return JSON.stringify({
              success: false,
              error: liveError
                ? `未能生成 DOCX 候选预览：${liveError}`
                : '未能生成 DOCX 候选预览。请确认目标文本仍存在，或先重新读取 writing_docx_get_context。',
              range,
              sourceLength: String(explicitSourceText || target?.text || '').length,
              targetId: target?.id || String(args.targetId || '').trim() || null
            })
          }
          void appendSaveRevisionDebug(filePath, {
            ev: 'save-ok',
            targetId: saved.id,
            hasTarget: Boolean(target),
            targetContentAnchored,
            targetNativeRefreshed,
            refreshedTargetRange: refreshedTargetRange || null,
            recovered: Boolean(recoveredAnchorTarget),
            locatorSource: resolvedLocatorSource || null,
            finalRange: range,
            targetRange: target?.range || null,
            savedRange: saved.range || null,
            srcLen: String(explicitSourceText || target?.text || '').length
          })

          const progress = summarizeDocxTargetProgress(
            await listAllDocxTargets(session),
            reviewKind ? [reviewKind] : undefined
          )
          return JSON.stringify({
            success: true,
            filePath,
            targetId: saved.id,
            range: saved.range,
            proposalSummary: saved.proposalSummary || String(args.summary || '').trim() || null,
            previewState: saved.previewState || 'pending',
            revisionState: saved.revisionState,
            candidateCreated: true,
            candidateCount: 1,
            createdCandidateTargetIds: [saved.id],
            proposalLength: replacementText.length,
            contentKind: structureSource?.contentKind || 'plainText',
            unsafeFallback: allowPlainTextFallback && isDocxComplexContentKind(structureSource?.contentKind),
            writeMode: 'live',
            reloaded: false,
            summary: progress,
            allDone: progress.done,
            nextStep: progress.done
              ? '所有审阅目标都已生成候选批注预览。请停止改写并向用户汇报，等待用户在 EasyIdea 中采纳或放弃，不要再调用 writing_docx_save_revision。'
              : progress.total > 0
                ? `已写入候选批注预览。还有 ${progress.remaining}/${progress.total} 个目标未处理；请处理下一个“尚无候选批注”的目标，targetId ${saved.id} 已完成、不要重复改写。`
                : '已写入 EasyIdea DOCX 候选批注预览。请停止继续改写同一目标，等待用户在 EasyIdea 中采纳或放弃。'
          })
        })
      }
      case 'writing_docx_replace_image': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const imagePath = String(args.imagePath || '').trim()
        const dataUrl = String(args.dataUrl || args.imageDataUrl || '').trim()
        if (!imagePath && !dataUrl) {
          return JSON.stringify({ success: false, error: 'imagePath 或 dataUrl 必须提供一个' })
        }
        if (dataUrl && !/^data:image\/[^;,]+;base64,/i.test(dataUrl)) {
          return JSON.stringify({ success: false, error: 'dataUrl 必须是 base64 data:image URL' })
        }
        const success = await session.replaceSelectedImage({
          dataUrl: dataUrl || undefined,
          height: Number.isFinite(Number(args.height)) ? Number(args.height) : undefined,
          imagePath: imagePath || undefined,
          imageSelectionAnchorId: String(args.imageSelectionAnchorId || args.runtimeImageSelectionId || '').trim(),
          replaceMode: String(args.replaceMode || 'replace').trim() || 'replace',
          runtimeImageSelectionId: String(args.runtimeImageSelectionId || args.imageSelectionAnchorId || '').trim(),
          width: Number.isFinite(Number(args.width)) ? Number(args.width) : undefined
        })
        return JSON.stringify({
          success,
          filePath,
          imagePath: imagePath || null,
          replaced: success,
          nextStep: success
            ? '已通过 EasyIdea DOCX Workbench live API 替换当前 DOCX 图片。请不要再创建独立 DOCX 或直接修改源文件。'
            : '未能替换 DOCX 图片。请让用户在 Word 中重新右键该图片并选择加入聊天后重试。'
        })
      }
      case 'writing_docx_insert_image': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const insertArgs = await buildDocxImageInsertArgsWithAssetHints(args)
        let targetId = String(args.targetId || '').trim()
        let target = await findDocxTarget(session, targetId)
        if (targetId && !target) {
          return JSON.stringify({ success: false, error: `未找到 DOCX 审阅目标: ${targetId}` })
        }
        let requestedRuntimeSelectionId = normalizeDocxTextRuntimeSelectionId(
          args.runtimeSelectionId || args.selectionAnchorId
        )
        if (isLikelyFakeRuntimeSelectionId(requestedRuntimeSelectionId)) {
          requestedRuntimeSelectionId = ''
        }
        if (requestedRuntimeSelectionId && !targetId && !target) {
          const targets = await listAllDocxTargets(session)
          target = targets.find((item) => getDocxTargetRuntimeSelectionId(item) === requestedRuntimeSelectionId)
          targetId = target?.id || ''
        }
        const targetRuntimeSelectionId = normalizeDocxTextRuntimeSelectionId(getDocxTargetRuntimeSelectionId(target))
        let runtimeSelectionId = requestedRuntimeSelectionId || targetRuntimeSelectionId
        const allowCurrentCursor = parseBooleanArg(args.allowCurrentCursor || args.allowCurrentCursorInsertion, false)
        let autoResolvedPosition: Awaited<ReturnType<typeof resolveDocxImageInsertPosition>> | null = null
        if (!target && !runtimeSelectionId && !allowCurrentCursor) {
          autoResolvedPosition = await resolveDocxImageInsertPosition({ args: insertArgs, filePath, session })
          target = autoResolvedPosition.target || undefined
          targetId = target?.id || ''
          runtimeSelectionId = normalizeDocxTextRuntimeSelectionId(getDocxTargetRuntimeSelectionId(target))
        }
        if (!target && !runtimeSelectionId && !allowCurrentCursor) {
          return JSON.stringify({
            success: false,
            error:
              '缺少可验证的 DOCX 插图位置，并且无法根据图号、图题、章节或附近文字自动确定位置。不要退回当前光标插入，除非用户明确确认使用当前光标。',
            candidates: autoResolvedPosition?.candidates.slice(0, 5) || [],
            nextStep:
              '请先用 writing_docx_resolve_insert_position 传入 figureLabel/title/caption/nearText/section/query；如果仍失败，再让用户在 Word 中选择插图位置并通过右键“加入聊天”锁定位置。'
          })
        }
        const imagePath = String(args.imagePath || '').trim()
        const dataUrl = String(args.dataUrl || args.imageDataUrl || '').trim()
        if (!imagePath && !dataUrl) {
          return JSON.stringify({ success: false, error: 'imagePath 或 dataUrl 必须提供一个' })
        }
        if (dataUrl && !/^data:image\/[^;,]+;base64,/i.test(dataUrl)) {
          return JSON.stringify({ success: false, error: 'dataUrl 必须是 base64 data:image URL' })
        }
        const success = await session.insertImage({
          dataUrl: dataUrl || undefined,
          height: Number.isFinite(Number(args.height)) ? Number(args.height) : undefined,
          imagePath: imagePath || undefined,
          insertPlacement: String(target?.metadata?.insertPlacement || insertArgs.insertPlacement || 'after'),
          replaceMode: String(args.replaceMode || 'fit').trim() || 'fit',
          runtimeSelectionId,
          selectionAnchorId: runtimeSelectionId,
          sourceExcerpt: target?.sourceExcerpt || target?.selectionSnapshot?.text || target?.text,
          targetId: target?.id || targetId || undefined,
          text: target?.selectionSnapshot?.text || target?.text,
          width: Number.isFinite(Number(args.width)) ? Number(args.width) : undefined
        })
        return JSON.stringify({
          success,
          filePath,
          imagePath: imagePath || null,
          inserted: success,
          autoResolved: Boolean(autoResolvedPosition?.target),
          insertPlacement: target?.metadata?.insertPlacement || null,
          runtimeSelectionId: runtimeSelectionId || null,
          targetId: target?.id || targetId || null,
          nextStep: success
            ? '已通过 EasyIdea DOCX Workbench live API 将图片以内联 Word 图片插入当前 DOCX 历史选区位置。请不要再创建独立 DOCX、直接修改源文件，或仅为图注调用 writing_docx_save_revision。'
            : targetId
              ? '未能插入 DOCX 图片。该历史选区锚点可能已失效，或自动定位文字在 Word 中未匹配。请先尝试提供更明确的 nearText/figureLabel/title。'
              : '未能插入 DOCX 图片。请先提供 figureLabel/title/caption/nearText/section/query 自动定位；仍失败时再让用户加入聊天锁定位置。'
        })
      }
      case 'writing_docx_import_report': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const reportPath = String(args.reportPath || '').trim()
        if (!reportPath) {
          return JSON.stringify({ success: false, error: 'reportPath 不能为空' })
        }
        const kind = normalizeDocxReviewKind(args.kind)
        if (kind !== 'ai_rate' && kind !== 'plagiarism') {
          return JSON.stringify({ success: false, error: 'kind 必须是 ai_rate 或 plagiarism' })
        }

        const result = await window.api.writingDocx.importReport({
          filePath,
          reportPath,
          kind,
          originalText: await session.getPlainText()
        })
        const targets = result.targets.map((target) => ({
          ...target,
          sourcePath: target.sourcePath || result.reportPath,
          metadata: {
            ...target.metadata,
            sourcePath: target.sourcePath || result.reportPath
          }
        }))
        const marked = targets.length
          ? await session.markTargets(targets, {
              activateFirst: true,
              quiet: true
            })
          : { failedCount: 0, successCount: 0, targetCount: 0, targets: [] }

        return JSON.stringify({
          success: true,
          filePath,
          reportPath: result.reportPath,
          reportKind: result.reportKind,
          count: marked.targets.length,
          nativeMarkFailedCount: marked.failedCount,
          nativeMarkSuccessCount: marked.successCount,
          targets: marked.targets,
          unmatchedBlocks: result.unmatchedBlocks,
          notes: result.notes
        })
      }
      case 'writing_docx_accept_target': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const targetId = String(args.targetId || '').trim()
        if (!targetId) return JSON.stringify({ success: false, error: 'targetId 不能为空' })
        const success = await session.acceptTarget(targetId)
        return JSON.stringify({ success, filePath, targetId, revisionState: success ? 'accepted' : 'pending' })
      }
      case 'writing_docx_reject_target': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const targetId = String(args.targetId || '').trim()
        if (!targetId) return JSON.stringify({ success: false, error: 'targetId 不能为空' })
        const success = await session.rejectTarget(targetId)
        return JSON.stringify({ success, filePath, targetId, revisionState: success ? 'rejected' : 'pending' })
      }
      case 'writing_docx_retry_target': {
        const resolved = requireDocxSession(args.filePath)
        if (typeof resolved === 'string') return resolved
        const { filePath, session } = resolved
        const targetId = String(args.targetId || '').trim()
        const notes = String(args.notes || '').trim()
        if (!targetId) return JSON.stringify({ success: false, error: 'targetId 不能为空' })
        if (!notes) return JSON.stringify({ success: false, error: 'notes 不能为空' })
        const target = await session.retryTarget(targetId, notes)
        return JSON.stringify({ success: Boolean(target), filePath, targetId, target })
      }
      case 'writing_eipaper_save_proposal': {
        const replacementText = String(args.replacementText || '').trim()
        if (!replacementText) {
          return JSON.stringify({ success: false, error: 'replacementText 不能为空' })
        }

        return await mutateEIPaperDocumentForTool(args.filePath, async (document, filePath) => {
          const targetId = String(args.targetId || '').trim()
          const now = new Date().toISOString()
          let savedTargetId = targetId
          let nextAnnotations: EIPaperAnnotation[]

          if (targetId) {
            const target = document.annotations.find((annotation) => annotation.id === targetId)
            if (!target) {
              return {
                document,
                result: JSON.stringify({ success: false, error: `未找到 EIPaper 标注: ${targetId}` })
              }
            }
            const splits = splitEIPaperProposalTextByBlocks({
              markdown: document.markdown,
              rangeEnd: target.end,
              rangeStart: target.start,
              replacementText
            })
            if (splits?.length) {
              const splitAnnotations = splits.map((split, index) => ({
                ...target,
                id: index === 0 ? target.id : uuidv4(),
                end: split.end,
                origin: target.origin || 'user',
                proposalText: split.replacementText,
                proposalSummary: String(args.summary || '').trim() || undefined,
                sourceExcerpt: split.sourceText,
                start: split.start,
                status: 'proposal' as const,
                updatedAt: now,
                ...(index === 0 ? {} : { createdAt: now })
              }))
              nextAnnotations = [
                ...document.annotations.filter((annotation) => annotation.id !== targetId),
                ...splitAnnotations
              ].sort((left, right) => left.start - right.start)
              savedTargetId = splitAnnotations[0]?.id || targetId
            } else {
              nextAnnotations = document.annotations.map((annotation) =>
                annotation.id === targetId
                  ? {
                      ...annotation,
                      origin: annotation.origin || 'user',
                      proposalText: replacementText,
                      proposalSummary: String(args.summary || '').trim() || undefined,
                      status: 'proposal',
                      updatedAt: now
                    }
                  : annotation
              )
            }
          } else {
            const start = Math.max(0, Number(args.start || 0))
            const end = Math.min(document.bodyText.length, Math.max(start, Number(args.end || start)))
            if (end <= start) {
              return {
                document,
                result: JSON.stringify({ success: false, error: 'start/end 范围无效' })
              }
            }
            const kind = normalizeEIPaperKind(args.kind) || 'plagiarism'
            const splits = splitEIPaperProposalTextByBlocks({
              markdown: document.markdown,
              rangeEnd: end,
              rangeStart: start,
              replacementText
            })
            const annotationsToAdd: EIPaperAnnotation[] = (
              splits || [
                {
                  end,
                  replacementText,
                  sourceText: document.bodyText.slice(start, end),
                  start
                }
              ]
            ).map((split) => ({
              id: uuidv4(),
              kind,
              origin: 'user',
              start: split.start,
              end: split.end,
              sectionId: null,
              riskLevel: 'low',
              score: null,
              sourceExcerpt: split.sourceText,
              status: 'proposal',
              proposalText: split.replacementText,
              proposalSummary: String(args.summary || '').trim() || undefined,
              createdAt: now,
              updatedAt: now
            }))
            savedTargetId = annotationsToAdd[0]?.id || uuidv4()
            nextAnnotations = [...document.annotations, ...annotationsToAdd]
          }

          const nextDocument: EIPaperDocument = {
            ...document,
            annotations: attachAnnotationSections(nextAnnotations, document.sections),
            uiState: {
              ...document.uiState,
              activeAnnotationId: savedTargetId
            }
          }

          return {
            document: nextDocument,
            targetId: savedTargetId,
            result: JSON.stringify({
              success: true,
              filePath,
              targetId: savedTargetId,
              proposalLength: replacementText.length
            })
          }
        })
      }

      // ---- 报告修改 ----
      case 'report_save_html_deck': {
        const requestedSlides = normalizeReportDeckSlidesArg(args.slides)
        const inlineHtmlLength = requestedSlides.reduce((total, slide) => total + String(slide.html || '').length, 0)
        if (!args.sourceDir && requestedSlides.length > 2 && inlineHtmlLength > 12000) {
          return JSON.stringify({
            success: false,
            error:
              '本次 report_save_html_deck 内联 HTML 参数过大，容易被 OpenCode 标记 Invalid。请改用 report_save_html_slide：第1页 mode="replace"，后续逐页 mode="append"；或对单页使用 htmlFilePath。',
            code: 'inline_deck_payload_too_large',
            recommendedTool: 'report_save_html_slide',
            requestedSlideCount: requestedSlides.length,
            inlineHtmlLength
          })
        }
        const slides = await resolveReportDeckSlidesForSave({
          slides: requestedSlides,
          sourceDir: args.sourceDir ? String(args.sourceDir).trim() : undefined
        })
        const assets = normalizeReportDeckAssetsArg(args.assets)
        return JSON.stringify(
          await CrossModuleService.reportSaveHtmlDeck({
            itemId: String(args.itemId || '').trim(),
            styleId: args.styleId ? String(args.styleId).trim() : undefined,
            customStylePrompt: args.customStylePrompt ? String(args.customStylePrompt).trim() : undefined,
            mode: args.mode === 'append' ? 'append' : 'replace',
            slides,
            assets
          })
        )
      }
      case 'report_save_html_slide': {
        const itemId = String(args.itemId || '').trim()
        const mode = args.mode === 'replace' ? 'replace' : 'append'
        const slide = await resolveReportDeckSingleSlideForSave(args)
        logger.info('[TRACE_RPT_AI] tool_report_save_html_slide_start', {
          itemId,
          mode,
          hasSlide: Boolean(slide),
          htmlLength: slide?.html?.length || 0
        })
        if (!itemId) return JSON.stringify({ success: false, error: 'itemId 不能为空' })
        if (!slide) {
          return JSON.stringify({
            success: false,
            error: '未读取到单页 HTML。请传 html，或传 htmlFilePath 指向一个真实的单页 HTML 文件。'
          })
        }
        const result = await CrossModuleService.reportSaveHtmlDeck({
          itemId,
          styleId: args.styleId ? String(args.styleId).trim() : undefined,
          customStylePrompt: args.customStylePrompt ? String(args.customStylePrompt).trim() : undefined,
          mode,
          slides: [slide]
        })
        logger.info('[TRACE_RPT_AI] tool_report_save_html_slide_done', {
          itemId,
          mode,
          success: result.success,
          slideCount: result.slideCount,
          error: result.error
        })
        if (!result.success) return JSON.stringify(result)
        return JSON.stringify({
          ...result,
          savedSlideTitle: slide.title,
          savedSlideId: slide.id,
          savedMode: mode
        })
      }
      case 'report_resync_html_deck_slides_json': {
        const result = await CrossModuleService.reportResyncHtmlDeckSlidesJson(String(args.itemId || '').trim())
        if (result.success) {
          try {
            const { useSlideDataStore } = await import('@renderer/pages/project/report/slideEditor/slideDataStore')
            const store = useSlideDataStore.getState()
            store.setSlides(result.slides, result.theme)
            store.updateSlideIndex(0)
          } catch {
            // store 更新失败不影响 resync 结果
          }
        }
        return JSON.stringify(result)
      }
      case 'report_export_deck': {
        const format = String(args.format || '')
          .trim()
          .toLowerCase()
        if (!['pptx', 'pdf', 'html'].includes(format)) {
          return JSON.stringify({ success: false, error: 'format 必须是 pptx / pdf / html' })
        }
        return JSON.stringify(
          await CrossModuleService.reportExportDeck({
            itemId: String(args.itemId || '').trim(),
            format: format as 'pptx' | 'pdf' | 'html',
            outputPath: args.outputPath ? String(args.outputPath).trim() : undefined
          })
        )
      }
      case 'report_save_ai_slides': {
        const result = await CrossModuleService.reportSaveAiSlides(args.itemId, args.aiSlidesJson)
        // 同步更新 Zustand store，使后续 report_update_slide_elements 能立即访问新幻灯片
        if (result.success) {
          try {
            const item = await db.report_items.get(args.itemId)
            if (item?.slidesJson) {
              const { useSlideDataStore } = await import('@renderer/pages/project/report/slideEditor/slideDataStore')
              const parsed = JSON.parse(item.slidesJson)
              const loadedSlides = parsed?.slides ?? []
              const loadedTheme = parsed?.theme
              if (loadedSlides.length > 0) {
                const store = useSlideDataStore.getState()
                store.setSlides(loadedSlides, loadedTheme)
                store.updateSlideIndex(0)
              }
            }
          } catch {
            // store 更新失败不影响保存结果
          }
        }
        return JSON.stringify(result)
      }
      case 'report_insert_slide': {
        try {
          logger.info('[TRACE_RPT_AI] tool_report_insert_slide_start', {
            itemId: args.itemId,
            insertIndex: args.insertIndex,
            slideJsonLen: String(args.slideJson || '').length
          })

          const normalizedItemId = String(args.itemId || '').trim()
          if (!normalizedItemId) {
            return JSON.stringify({ error: 'Missing itemId. Call report_get_items first.' })
          }

          const { useSlideDataStore } = await import('@renderer/pages/project/report/slideEditor/slideDataStore')
          const { useHistoryStore } = await import('@renderer/pages/project/report/slideEditor/historyStore')
          const store = useSlideDataStore.getState()

          const hydratedState = await hydrateReportSlidesFromItem(normalizedItemId, store)
          const item = hydratedState.reportItem
          if (!item) {
            return JSON.stringify({ error: 'Report item not found: ' + normalizedItemId })
          }

          const mapped = await CrossModuleService.mapSingleReportAiSlide(
            args.slideJson,
            item.slideTemplateId || undefined
          )
          if (!mapped.success) {
            logger.warn('[TRACE_RPT_AI] tool_report_insert_slide_mapping_failed', {
              itemId: normalizedItemId,
              error: mapped.error
            })
            return JSON.stringify({ error: mapped.error })
          }

          const slideType = String(mapped.aiSlide?.type || '').trim()
          if (
            ['cover', 'contents', 'end'].includes(slideType) &&
            store.slides.some((slide) => String(slide?.type || '').trim() === slideType)
          ) {
            return JSON.stringify({
              error: 'Slide type ' + slideType + ' already exists in the deck. Use report_replace_slide to rewrite it.',
              recommendedAction: 'replace_slide',
              slideType
            })
          }

          const insertIndexResult = resolveReportInsertIndex(store.slides, slideType, args.insertIndex)
          if (!insertIndexResult.ok) {
            return JSON.stringify({ error: insertIndexResult.error })
          }

          useHistoryStore.getState().pushSnapshot()
          const updatedSlides = [...store.slides]
          updatedSlides.splice(insertIndexResult.insertIndex, 0, mapped.mappedSlide)
          store.setSlides(updatedSlides, hydratedState.theme)

          await db.report_items.update(item.id, {
            slidesJson: JSON.stringify({ slides: updatedSlides, theme: store.theme })
          })

          logger.info('[TRACE_RPT_AI] tool_report_insert_slide_success', {
            itemId: item.id,
            insertIndex: insertIndexResult.insertIndex,
            slideType,
            slideCount: updatedSlides.length
          })
          return JSON.stringify({
            success: true,
            itemId: item.id,
            slideIndex: insertIndexResult.insertIndex,
            pageNumber: insertIndexResult.insertIndex + 1,
            slideType,
            slideCount: updatedSlides.length
          })
        } catch (error) {
          logger.error(
            '[TRACE_RPT_AI] tool_report_insert_slide_error',
            error instanceof Error ? error : new Error(String(error)),
            { itemId: args.itemId, insertIndex: args.insertIndex }
          )
          return JSON.stringify({ error: 'Insert slide failed: ' + String(error) })
        }
      }
      case 'report_save_html_from_file': {
        // 从文件读取HTML并保存到数据库和磁盘
        try {
          const htmlContent = await window.api.fs.readText(args.htmlFilePath)
          if (!htmlContent || htmlContent.trim().length === 0) {
            return JSON.stringify({ error: '文件内容为空，请确认文件路径正确且已写入内容' })
          }
          const success = await CrossModuleService.reportUpdateSlides(args.itemId, htmlContent)
          return JSON.stringify({
            success,
            message: success ? `已从文件导入 ${htmlContent.length} 字符的HTML内容` : '导入失败',
            htmlLength: htmlContent.length
          })
        } catch (error) {
          return JSON.stringify({ error: `读取文件失败: ${String(error)}` })
        }
      }
      case 'report_update_notes': {
        // Validate and parse speakerNotesJson - 支持增量合并
        try {
          let notesData: any[]
          const raw = args.speakerNotesJson

          // 尝试解析JSON
          try {
            notesData = JSON.parse(raw)
          } catch {
            // AI常见错误：单引号、未转义换行等
            const fixed = raw.replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/'/g, '"')
            notesData = JSON.parse(fixed)
          }

          // 验证格式
          if (!Array.isArray(notesData)) {
            return JSON.stringify({ error: 'speakerNotesJson必须是数组格式' })
          }

          // 验证每个元素
          const validNotes = notesData.filter((n) => {
            const raw = n as Record<string, unknown>
            const rawIndex = raw.slideIndex ?? raw.pageIndex ?? raw.pageNumber ?? raw.page
            const rawContent = raw.content ?? raw.speakerNotes ?? raw.notes ?? raw.note ?? raw.text ?? raw.remark
            return Number.isInteger(Number(rawIndex)) && String(rawContent || '').trim().length > 0
          })

          if (validNotes.length === 0) {
            return JSON.stringify({
              error: '没有有效的演讲稿内容',
              received: notesData.slice(0, 3), // 返回前3个供调试
              hint: '每个元素需要 slideIndex(number) 和 content(非空string)'
            })
          }

          let resolvedItemId = typeof args.itemId === 'string' ? args.itemId.trim() : ''
          const directItem = resolvedItemId ? await db.report_items.get(resolvedItemId) : null
          if (!directItem || directItem.projectId !== projectId) {
            const candidateItems = await db.report_items.where('projectId').equals(projectId).toArray()
            const sortedCandidates = candidateItems
              .filter((item) => item.htmlFilePath || item.slidesHtml || item.slidesJson)
              .sort((left, right) =>
                String(right.htmlDeckUpdatedAt || right.createdAt || '').localeCompare(
                  String(left.htmlDeckUpdatedAt || left.createdAt || '')
                )
              )
            if (sortedCandidates.length > 0) {
              resolvedItemId = sortedCandidates[0]?.id || candidateItems[0]?.id || ''
            }
          }
          if (!resolvedItemId) {
            return JSON.stringify({ success: false, error: '缺少有效的报告 itemId，无法保存演讲稿。' })
          }
          const deckForNotes = await CrossModuleService.reportGetDeck(resolvedItemId, { includeHtml: false }).catch(
            () => null
          )
          const notesSlideCount = deckForNotes?.success ? deckForNotes.slides?.length : undefined

          // 规范化新数据：兼容 slideIndex/pageNumber、content/speakerNotes/note/text，并在保存层按 deck 页数修正 1-based 页码。
          const normalizedNotes = normalizeReportSpeakerNotesInput(validNotes, notesSlideCount)

          // 读取现有演讲稿并增量合并（以slideIndex为键，新数据覆盖旧数据）
          const item = await db.report_items.get(resolvedItemId)
          let existingNotes: Array<{ slideIndex: number; content: string }> = []
          if (item?.speakerNotesJson) {
            try {
              const parsed = JSON.parse(item.speakerNotesJson)
              existingNotes = normalizeReportSpeakerNotesInput(parsed, notesSlideCount)
            } catch {
              // 现有数据解析失败，忽略
            }
          }

          // 合并：以slideIndex为键，新数据覆盖旧数据
          const notesMap = new Map<number, { slideIndex: number; content: string }>()
          existingNotes.forEach((n) => notesMap.set(n.slideIndex, n))
          normalizedNotes.forEach((n) => notesMap.set(n.slideIndex, n))

          // 转为数组并按slideIndex排序
          const mergedNotes = Array.from(notesMap.values()).sort((a, b) => a.slideIndex - b.slideIndex)

          const jsonStr = JSON.stringify(mergedNotes)
          const success = await CrossModuleService.reportUpdateNotes(resolvedItemId, jsonStr)

          // 同步到 slideDataStore 的 remark 字段（用于 PPTX 导出备注）
          try {
            const { useSlideDataStore } = await import('@renderer/pages/project/report/slideEditor/slideDataStore')
            const store = useSlideDataStore.getState()
            for (const note of mergedNotes) {
              const slide = store.slides[note.slideIndex]
              if (slide) {
                // remark 需要是 HTML 格式（含<p>标签），导出时用 DOMParser 解析
                const remarkHtml = `<p>${note.content.replace(/\n/g, '</p><p>')}</p>`
                store.updateSlide({ remark: remarkHtml }, slide.id)
              }
            }
          } catch {
            // slideDataStore 可能未初始化，忽略
          }

          return JSON.stringify({
            success,
            itemId: resolvedItemId,
            savedCount: mergedNotes.length,
            newNotesCount: normalizedNotes.length,
            mergedFromExisting: existingNotes.length,
            preview: mergedNotes.slice(0, 3).map((n) => ({
              slideIndex: n.slideIndex,
              contentPreview: n.content.substring(0, 50) + '...'
            }))
          })
        } catch (error) {
          return JSON.stringify({
            error: `解析演讲稿失败: ${String(error)}`,
            rawInput: String(args.speakerNotesJson).substring(0, 200)
          })
        }
      }
      case 'report_update_slide_elements': {
        // Modify individual elements in the slide editor store
        try {
          logger.info('[TRACE_RPT_AI] tool_report_update_slide_elements_start', {
            itemId: args.itemId,
            hasItemId: typeof args.itemId === 'string' && args.itemId.trim().length > 0,
            modificationsJsonLen: String(args.modificationsJson || '').length
          })
          const { useSlideDataStore } = await import('@renderer/pages/project/report/slideEditor/slideDataStore')
          const { useHistoryStore } = await import('@renderer/pages/project/report/slideEditor/historyStore')
          const { renderDiagramToSvg } = await import('@renderer/pages/project/report/slideEditor/ai/diagramRenderer')
          let modifications: any[]
          try {
            modifications = JSON.parse(args.modificationsJson)
          } catch {
            // AI常见错误：单引号JSON、未转义换行等，尝试修复
            let fixed = args.modificationsJson
              .replace(/\n/g, '\\n') // 未转义的换行
              .replace(/\t/g, '\\t') // 未转义的tab
            try {
              modifications = JSON.parse(fixed)
            } catch {
              // 尝试单引号→双引号（仅在非字符串值位置）
              fixed = args.modificationsJson.replace(/'/g, '"')
              modifications = JSON.parse(fixed)
            }
          }
          if (!Array.isArray(modifications)) {
            return JSON.stringify({ error: 'modificationsJson must be a JSON array' })
          }
          const store = useSlideDataStore.getState()
          if (store.slides.length === 0 && hasNonEmptyValue(args.itemId)) {
            await hydrateReportSlidesFromItem(String(args.itemId).trim(), store)
          }
          if (store.slides.length === 0) {
            return JSON.stringify({
              error:
                '幻灯片编辑器中没有幻灯片数据。新报告请先使用 report_save_html_slide 创建 HTML-first deck；历史会话可继续使用 report_save_ai_slides。',
              slideCount: 0
            })
          }
          useHistoryStore.getState().pushSnapshot()
          let modifiedCount = 0
          const errors: string[] = []
          const applied: Array<{
            slideIndex: number
            elementId: string
            elementType: string
            beforePreview: string
            afterPreview: string
          }> = []

          const elementPreview = (el: any) => {
            if (!el) return ''
            if (el.type === 'text')
              return String(el.content || '')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            if (el.type === 'shape') {
              return String(el?.text?.content || '')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            }
            if (el.type === 'latex') return String(el.latex || '')
            if (el.type === 'chart') return `chart:${el.chartType || 'unknown'}`
            if (el.type === 'table') return `table:${Array.isArray(el.data) ? el.data.length : 0}rows`
            return JSON.stringify(el).slice(0, 160)
          }
          for (const mod of modifications) {
            const { slideIndex, elementId, changes } = mod
            if (slideIndex !== undefined && elementId && changes) {
              const targetSlide = store.slides[slideIndex]
              if (!targetSlide) {
                errors.push(`slideIndex ${slideIndex} 不存在（共 ${store.slides.length} 页）`)
                continue
              }
              const targetElement = targetSlide.elements.find((el) => el.id === elementId)
              if (!targetElement) {
                errors.push(
                  `slideIndex ${slideIndex} 中未找到元素 ${elementId}，可用元素: ${targetSlide.elements.map((el) => el.id).join(', ')}`
                )
                continue
              }
              const beforePreview = elementPreview(targetElement)
              if (isSlideAssetBindingChange(changes)) {
                errors.push(
                  `element ${elementId} 的图片/资产替换请使用 report_bind_slide_asset，而不是 report_update_slide_elements`
                )
                continue
              }
              // Handle diagram → render to SVG image
              if (changes.diagram) {
                const svgString = renderDiagramToSvg(changes.diagram)
                const svgBase64 =
                  typeof btoa === 'function'
                    ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgString)))}`
                    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`
                const diagramProps = { ...changes, src: svgBase64, type: 'image' }
                delete diagramProps.diagram
                // Ensure reasonable position/size defaults for the diagram image
                if (!diagramProps.width) diagramProps.width = 580
                if (!diagramProps.height) diagramProps.height = 400
                if (diagramProps.left === undefined) diagramProps.left = 60
                if (diagramProps.top === undefined) diagramProps.top = 90
                store.updateElement({ id: elementId, props: diagramProps, slideId: targetSlide.id })
              } else if (targetElement.type === 'shape' && typeof changes.content === 'string') {
                // shape 的可见文字在 text.content，不能直接写入顶层 content
                const nextText = {
                  ...(targetElement as any).text,
                  ...(changes.text && typeof changes.text === 'object' ? changes.text : {}),
                  content: changes.content
                }
                const shapeProps: any = { ...changes, text: nextText }
                delete shapeProps.content
                store.updateElement({ id: elementId, props: shapeProps, slideId: targetSlide.id })
              } else {
                store.updateElement({ id: elementId, props: changes, slideId: targetSlide.id })
              }

              const latestSlide = store.slides[slideIndex]
              const latestElement = latestSlide?.elements.find((el) => el.id === elementId)
              const afterPreview = elementPreview(latestElement)
              if (latestElement && beforePreview !== afterPreview) {
                modifiedCount++
                applied.push({
                  slideIndex,
                  elementId,
                  elementType: latestElement.type,
                  beforePreview: beforePreview.slice(0, 100),
                  afterPreview: afterPreview.slice(0, 100)
                })
              } else {
                errors.push(`element ${elementId} 更新后内容未发生变化，请检查 changes 字段与元素类型是否匹配`)
              }
            }
          }

          // 关键修复：工具修改后立即落库，避免聊天结束触发重载时被旧数据覆盖
          let resolvedItemId = typeof args.itemId === 'string' && args.itemId.trim() ? args.itemId.trim() : ''
          if (!resolvedItemId) {
            const candidateItems = await db.report_items.where('projectId').equals(projectId).toArray()
            if (candidateItems.length === 1) {
              resolvedItemId = candidateItems[0].id
            } else if (candidateItems.length > 1) {
              const currentSlideIds = new Set(store.slides.map((s) => s.id))
              let bestMatch: { id: string; score: number } | null = null
              for (const candidate of candidateItems) {
                if (!candidate.slidesJson) continue
                try {
                  const parsed = JSON.parse(candidate.slidesJson)
                  const candidateSlides = Array.isArray(parsed?.slides) ? parsed.slides : []
                  if (candidateSlides.length === 0) continue
                  let overlapScore = 0
                  for (const slide of candidateSlides) {
                    if (currentSlideIds.has(String(slide?.id || ''))) overlapScore++
                  }
                  if (!bestMatch || overlapScore > bestMatch.score) {
                    bestMatch = { id: candidate.id, score: overlapScore }
                  }
                } catch {
                  // ignore invalid candidate slidesJson
                }
              }
              if (bestMatch && bestMatch.score > 0) {
                resolvedItemId = bestMatch.id
              }
            }
          }
          if (resolvedItemId) {
            try {
              const slidesJsonStr = JSON.stringify({ slides: store.slides, theme: store.theme })
              await db.report_items.update(resolvedItemId, { slidesJson: slidesJsonStr })
              logger.info('[TRACE_RPT_AI] tool_report_update_slide_elements_persisted', {
                itemId: resolvedItemId,
                modifiedCount,
                slideCount: store.slides.length
              })
            } catch (persistErr) {
              const msg = `数据库持久化失败: ${String(persistErr)}`
              errors.push(msg)
              logger.error(
                '[TRACE_RPT_AI] tool_report_update_slide_elements_persist_error',
                persistErr instanceof Error ? persistErr : new Error(String(persistErr)),
                { itemId: resolvedItemId }
              )
            }
          } else {
            const msg = '未能确定报告itemId，修改仅在当前会话内存中，刷新后可能丢失。请在 args 中传 itemId。'
            errors.push(msg)
            logger.warn('[TRACE_RPT_AI] tool_report_update_slide_elements_itemid_missing', {
              projectId,
              modifiedCount
            })
          }

          logger.info('[TRACE_RPT_AI] tool_report_update_slide_elements_done', {
            itemId: resolvedItemId || args.itemId || '',
            modifiedCount,
            warningCount: errors.length
          })
          return JSON.stringify({
            success: true,
            modifiedCount,
            applied,
            ...(errors.length > 0 ? { warnings: errors } : {})
          })
        } catch (error) {
          return JSON.stringify({ error: `修改元素失败: ${String(error)}` })
        }
      }

      case 'report_bind_slide_asset': {
        try {
          logger.info('[TRACE_RPT_AI] tool_report_bind_slide_asset_start', {
            itemId: args.itemId,
            slideIndex: args.slideIndex,
            elementId: args.elementId
          })
          if (!hasNonEmptyValue(args.itemId)) {
            return JSON.stringify({ error: '缺少 itemId' })
          }
          const slideIndex = Number(args.slideIndex)
          if (!Number.isInteger(slideIndex) || slideIndex < 0) {
            return JSON.stringify({ error: `slideIndex 非法: ${String(args.slideIndex || '')}` })
          }
          const elementId = String(args.elementId || '').trim()
          if (!elementId) {
            return JSON.stringify({ error: '缺少 elementId' })
          }
          const asset = resolveProjectAssetReference(args.asset)
          if (!asset?.absolutePath) {
            return JSON.stringify({
              error:
                'asset 无法解析为有效图片资源。请优先传 references_get_images / datahub_get_item 返回的标准 asset 对象。'
            })
          }

          const { useSlideDataStore } = await import('@renderer/pages/project/report/slideEditor/slideDataStore')
          const { useHistoryStore } = await import('@renderer/pages/project/report/slideEditor/historyStore')
          const store = useSlideDataStore.getState()
          const hydratedState = await hydrateReportSlidesFromItem(String(args.itemId).trim(), store)
          const reportItem = hydratedState.reportItem
          if (!reportItem) {
            return JSON.stringify({ error: `报告不存在: ${String(args.itemId).trim()}` })
          }
          const targetSlide = store.slides[slideIndex]
          if (!targetSlide) {
            return JSON.stringify({ error: `slideIndex ${slideIndex} 超出范围（共 ${store.slides.length} 页）` })
          }
          const elementPosition = targetSlide.elements.findIndex((el) => el.id === elementId)
          if (elementPosition < 0) {
            return JSON.stringify({
              error: `slideIndex ${slideIndex} 中未找到元素 ${elementId}`,
              availableElementIds: targetSlide.elements.map((el) => `${el.id}(${el.type})`)
            })
          }
          const targetElement = targetSlide.elements[elementPosition] as any
          if (!['text', 'shape', 'image'].includes(String(targetElement?.type || ''))) {
            return JSON.stringify({
              error: `元素 ${elementId} (${String(targetElement?.type || 'unknown')}) 不支持资产绑定，请改用 report_replace_slide`,
              recommendedAction: 'replace_slide',
              elementType: String(targetElement?.type || 'unknown')
            })
          }

          const fitMode = String(args.fitMode || 'cover').trim() || 'cover'
          const nextImageElement: any = {
            id: targetElement.id,
            type: 'image',
            left: Number(targetElement.left || 0),
            top: Number(targetElement.top || 0),
            width: Number(targetElement.width || 0),
            height: Number(targetElement.height || 0),
            rotate: Number(targetElement.rotate || 0),
            lock: targetElement.lock,
            groupId: targetElement.groupId,
            link: targetElement.link,
            name: targetElement.name,
            fixedRatio: fitMode !== 'stretch',
            src: asset.renderUri || toFileRenderUri(asset.absolutePath)
          }

          if (targetElement.type === 'image') {
            for (const key of [
              'outline',
              'filters',
              'clip',
              'flipH',
              'flipV',
              'shadow',
              'radius',
              'colorMask',
              'imageType'
            ]) {
              if (targetElement[key] !== undefined) {
                nextImageElement[key] = targetElement[key]
              }
            }
          }

          useHistoryStore.getState().pushSnapshot()
          const updatedSlides = [...store.slides]
          updatedSlides[slideIndex] = {
            ...targetSlide,
            elements: targetSlide.elements.map((element, index) =>
              index === elementPosition ? nextImageElement : element
            )
          }
          store.setSlides(updatedSlides)

          await db.report_items.update(reportItem.id, {
            slidesJson: JSON.stringify({ slides: updatedSlides, theme: store.theme })
          })

          const citation =
            parseBooleanArg(args.writeCitation, true) &&
            (asset.datahubId || (asset.sourceType === 'datahub' ? asset.sourceId : undefined))
              ? await upsertReportCitation(
                  reportItem.id,
                  slideIndex,
                  String(asset.datahubId || asset.sourceId || ''),
                  getReportSlideHeadline(updatedSlides[slideIndex])
                )
              : null

          logger.info('[TRACE_RPT_AI] tool_report_bind_slide_asset_success', {
            itemId: reportItem.id,
            slideIndex,
            elementId,
            assetId: asset.assetId,
            citationWritten: !!citation
          })
          return JSON.stringify({
            success: true,
            itemId: reportItem.id,
            slideIndex,
            elementId,
            fitMode,
            asset,
            citationWritten: !!citation,
            citation
          })
        } catch (error) {
          logger.error(
            '[TRACE_RPT_AI] tool_report_bind_slide_asset_error',
            error instanceof Error ? error : new Error(String(error)),
            { itemId: args.itemId, slideIndex: args.slideIndex, elementId: args.elementId }
          )
          return JSON.stringify({ error: `绑定幻灯片资产失败: ${String(error)}` })
        }
      }

      case 'report_patch_html_slide': {
        try {
          const itemId = String(args.itemId || '').trim()
          const slideIndex = Number(args.slideIndex)
          const operations = normalizeReportHtmlSlidePatchOperations(args.operationsJson ?? args.operations)
          logger.info('[TRACE_RPT_AI] tool_report_patch_html_slide_start', {
            itemId,
            slideIndex,
            operationCount: operations.length
          })
          if (!itemId) return JSON.stringify({ success: false, error: '缺少 itemId' })
          if (!Number.isInteger(slideIndex) || slideIndex < 0) {
            return JSON.stringify({ success: false, error: `slideIndex 非法: ${String(args.slideIndex || '')}` })
          }
          if (operations.length === 0) {
            return JSON.stringify({ success: false, error: 'operationsJson 不能为空或不是有效 JSON 数组' })
          }

          const deck = await CrossModuleService.reportGetDeck(itemId, { includeHtml: true })
          if (!deck.success || !deck.slides?.length) {
            return JSON.stringify({ success: false, error: deck.error || '当前报告没有可修改的 HTML deck' })
          }
          if (slideIndex >= deck.slides.length) {
            return JSON.stringify({
              success: false,
              error: `slideIndex ${slideIndex} 超出范围（共 ${deck.slides.length} 页）`
            })
          }
          const currentSlide = deck.slides[slideIndex]
          const currentHtml = String(currentSlide.html || '').trim()
          if (!currentHtml) return JSON.stringify({ success: false, error: `第 ${slideIndex + 1} 页缺少 HTML 真源` })

          const patched = applyReportHtmlSlidePatch(currentHtml, operations)
          const nextSlides = deck.slides.map((slide, index) =>
            index === slideIndex
              ? {
                  id: slide.id,
                  title: slide.title,
                  html: patched.html,
                  speakerNotes: slide.speakerNotes
                }
              : {
                  id: slide.id,
                  title: slide.title,
                  html: slide.html || '',
                  speakerNotes: slide.speakerNotes
                }
          )
          const result = await CrossModuleService.reportSaveHtmlDeck({
            itemId,
            styleId: deck.styleId,
            mode: 'replace',
            slides: nextSlides
          })
          logger.info('[TRACE_RPT_AI] tool_report_patch_html_slide_done', {
            itemId,
            slideIndex,
            success: !!result.success,
            applied: patched.applied
          })
          return JSON.stringify({
            ...result,
            slideIndex,
            patchedAs: 'html_deck',
            applied: patched.applied,
            warnings: [
              ...(Array.isArray((result as any).warnings) ? (result as any).warnings : []),
              ...patched.warnings
            ]
          })
        } catch (error) {
          logger.error(
            '[TRACE_RPT_AI] tool_report_patch_html_slide_error',
            error instanceof Error ? error : new Error(String(error)),
            { itemId: args.itemId, slideIndex: args.slideIndex }
          )
          return JSON.stringify({ success: false, error: `修改 HTML 幻灯片失败: ${String(error)}` })
        }
      }

      case 'report_replace_slide': {
        // Replace an entire slide at a given index with a new AI slide
        try {
          logger.info('[TRACE_RPT_AI] tool_report_replace_slide_start', {
            itemId: args.itemId,
            slideIndex: args.slideIndex,
            slideJsonLen: String(args.slideJson || '').length
          })
          const slideHtmlCandidate = String(args.slideHtml || '').trim()
          const slideJsonCandidate = String(args.slideJson || '').trim()
          const slideHtmlFilePath = String(args.htmlFilePath || '').trim()
          const slideHtmlFromFile = slideHtmlFilePath
            ? ((await window.api.fs.readText(slideHtmlFilePath).catch(() => '')) || '').trim()
            : ''
          const resolvedSlideHtmlCandidate = slideHtmlFromFile || slideHtmlCandidate
          const shouldReplaceHtml =
            !!resolvedSlideHtmlCandidate ||
            /^<!doctype html|^<html[\s>]|^<body[\s>]|^<section[\s>]|^<div[\s>]/i.test(slideJsonCandidate)
          if (shouldReplaceHtml) {
            const itemId = String(args.itemId || '').trim()
            const slideIndex = Number(args.slideIndex)
            if (!itemId) return JSON.stringify({ error: '缺少 itemId' })
            if (!Number.isInteger(slideIndex) || slideIndex < 0) {
              return JSON.stringify({ error: `slideIndex 非法: ${String(args.slideIndex || '')}` })
            }
            const deck = await CrossModuleService.reportGetDeck(itemId, { includeHtml: true })
            if (!deck.success || !deck.slides?.length) {
              return JSON.stringify({ error: deck.error || '当前报告没有可替换的 HTML deck' })
            }
            if (slideIndex >= deck.slides.length) {
              return JSON.stringify({ error: `slideIndex ${slideIndex} 超出范围（共 ${deck.slides.length} 页）` })
            }
            const nextSlides = deck.slides.map((slide, index) =>
              index === slideIndex
                ? {
                    id: slide.id,
                    title: slide.title,
                    html: resolvedSlideHtmlCandidate || slideJsonCandidate,
                    speakerNotes: slide.speakerNotes
                  }
                : {
                    id: slide.id,
                    title: slide.title,
                    html: slide.html || '',
                    speakerNotes: slide.speakerNotes
                  }
            )
            const result = await CrossModuleService.reportSaveHtmlDeck({
              itemId,
              styleId: deck.styleId,
              mode: 'replace',
              slides: nextSlides
            })
            return JSON.stringify({
              ...result,
              slideIndex,
              replacedAs: 'html_deck',
              htmlFilePath: slideHtmlFilePath || undefined
            })
          }
          const { useSlideDataStore } = await import('@renderer/pages/project/report/slideEditor/slideDataStore')
          const { useHistoryStore } = await import('@renderer/pages/project/report/slideEditor/historyStore')
          const store = useSlideDataStore.getState()
          if (store.slides.length === 0 && hasNonEmptyValue(args.itemId)) {
            await hydrateReportSlidesFromItem(String(args.itemId).trim(), store)
          }
          const slideIndex = args.slideIndex
          if (store.slides.length === 0) {
            logger.warn('[TRACE_RPT_AI] tool_report_replace_slide_no_slides', { itemId: args.itemId })
            return JSON.stringify({
              error:
                '幻灯片编辑器中没有幻灯片数据。新报告请先使用 report_save_html_slide 创建 HTML-first deck；历史会话可继续使用 report_save_ai_slides。'
            })
          }
          if (slideIndex < 0 || slideIndex >= store.slides.length) {
            logger.warn('[TRACE_RPT_AI] tool_report_replace_slide_index_out_of_range', {
              slideIndex,
              slideCount: store.slides.length
            })
            return JSON.stringify({ error: `slideIndex ${slideIndex} 超出范围（共 ${store.slides.length} 页）` })
          }
          // Get template ID from the report item
          const item = await db.report_items.get(args.itemId || '')
          const mapped = await CrossModuleService.mapSingleReportAiSlide(
            args.slideJson,
            item?.slideTemplateId || undefined
          )
          if (!mapped.success) {
            logger.warn('[TRACE_RPT_AI] tool_report_replace_slide_mapping_failed', {
              itemId: args.itemId,
              error: mapped.error
            })
            return JSON.stringify({ error: mapped.error })
          }
          useHistoryStore.getState().pushSnapshot()
          // Replace the slide at the given index, preserving the original slide's id
          const newSlide = { ...mapped.mappedSlide, id: store.slides[slideIndex].id }
          const updatedSlides = [...store.slides]
          updatedSlides[slideIndex] = newSlide
          store.setSlides(updatedSlides)
          // Also persist to DB
          if (item) {
            const slidesJsonStr = JSON.stringify({ slides: updatedSlides, theme: store.theme })
            await db.report_items.update(item.id, { slidesJson: slidesJsonStr })
          }
          logger.info('[TRACE_RPT_AI] tool_report_replace_slide_success', {
            itemId: args.itemId,
            slideIndex,
            elementCount: newSlide.elements.length
          })
          return JSON.stringify({
            success: true,
            slideIndex,
            newSlideType: mapped.aiSlide.type,
            elementCount: newSlide.elements.length,
            elementIds: newSlide.elements.map((el: any) => `${el.id}(${el.type})`)
          })
        } catch (error) {
          logger.error(
            '[TRACE_RPT_AI] tool_report_replace_slide_error',
            error instanceof Error ? error : new Error(String(error)),
            { itemId: args.itemId, slideIndex: args.slideIndex }
          )
          return JSON.stringify({ error: `替换幻灯片失败: ${String(error)}` })
        }
      }

      // ---- Office ----
      case 'office_docx_read': {
        const liveBlock = rejectLiveDocxSourceMutation(getDocxPathArg(args, ['filePath']), 'office_docx_read')
        if (liveBlock) return liveBlock
        return JSON.stringify(await window.api.office.docxRead(args as any))
      }
      case 'office_docx_create': {
        const liveBlock = rejectLiveDocxSourceMutation(getDocxPathArg(args, ['outputPath']), 'office_docx_create')
        if (liveBlock) return liveBlock
        return JSON.stringify(await window.api.office.docxCreate(args as any))
      }
      case 'office_docx_replace_text': {
        const liveBlock = rejectLiveDocxSourceMutationForArgs(
          args,
          ['inputPath', 'outputPath'],
          'office_docx_replace_text'
        )
        if (liveBlock) return liveBlock
        return JSON.stringify(await window.api.office.docxReplaceText(args as any))
      }
      case 'office_pdf_read':
        return JSON.stringify(await window.api.office.pdfRead(args as any))
      case 'office_pdf_transform':
        return JSON.stringify(await window.api.office.pdfTransform(args as any))
      case 'office_pptx_read':
        return JSON.stringify(await window.api.office.pptxRead(args as any))
      case 'office_pptx_create':
        return JSON.stringify(await window.api.office.pptxCreate(args as any))
      case 'office_pptx_export_report': {
        const format = String(args.format || 'pptx')
          .trim()
          .toLowerCase()
        if (!['pptx', 'pdf', 'html'].includes(format)) {
          return JSON.stringify({ success: false, error: 'format 必须是 pptx / pdf / html' })
        }
        return JSON.stringify(
          await CrossModuleService.reportExportDeck({
            itemId: String(args.itemId || '').trim(),
            format: format as 'pptx' | 'pdf' | 'html',
            outputPath: args.outputPath ? String(args.outputPath).trim() : undefined
          })
        )
      }
      case 'office_xlsx_read':
        return JSON.stringify(await window.api.office.xlsxRead(args as any))
      case 'office_xlsx_write':
        return JSON.stringify(await window.api.office.xlsxWrite(args as any))
      case 'office_xlsx_validate':
        return JSON.stringify(await window.api.office.xlsxValidate(args as any))

      // ---- 图表 ----
      case 'datahub_get_items':
        return JSON.stringify(await CrossModuleService.datahubGetItems(projectId))
      case 'datahub_get_item':
        if (!hasNonEmptyValue(args.itemId)) {
          return JSON.stringify({ error: '缺少 itemId，请先调用 datahub_get_items 获取条目列表，再传入明确 itemId' })
        }
        return JSON.stringify(await CrossModuleService.datahubGetItem(String(args.itemId).trim()))
      case 'datahub_canvas_status': {
        const itemId = String(args.itemId || '').trim()
        if (!itemId) return JSON.stringify({ error: 'itemId 不能为空' })
        return withCanvasLock(datahubCanvasLockKey(itemId), async () => {
          const context = await readDatahubCanvasContext(itemId, projectDataPath)
          const summary = context.xml ? canvasInspect(context.xml, 2000) : { cells: [], total: 0, truncated: false }
          return JSON.stringify({
            itemId,
            diagramXmlPath: context.diagramXmlPath,
            exists: Boolean(context.xml.trim()),
            vertices: summary.cells.filter((cell) => cell.type === 'vertex').length,
            edges: summary.cells.filter((cell) => cell.type === 'edge').length,
            totalCells: summary.total,
            supportedShapes: CANVAS_SHAPE_NAMES
          })
        })
      }
      case 'datahub_canvas_draw': {
        const itemId = String(args.itemId || '').trim()
        if (!itemId) return JSON.stringify({ error: 'itemId 不能为空' })
        const operations = Array.isArray(args.operations) ? args.operations : []
        if (operations.length === 0) return JSON.stringify({ error: 'operations 不能为空' })
        if (operations.length > CANVAS_DRAW_MAX_OPERATIONS) {
          return JSON.stringify({
            error: `单次最多 ${CANVAS_DRAW_MAX_OPERATIONS} 个操作（当前 ${operations.length}）；请分批绘制，便于用户观看`
          })
        }

        const stepDelayMs = Number.isFinite(Number(args.step_delay_ms))
          ? Number(args.step_delay_ms)
          : CANVAS_DRAW_DEFAULT_STEP_DELAY_MS
        return withCanvasLock(datahubCanvasLockKey(itemId), async () => {
          const context = await readDatahubCanvasContext(itemId, projectDataPath)
          let xml = context.xml
          const results: Array<Record<string, unknown>> = []

          for (let index = 0; index < operations.length; index += 1) {
            const operation = operations[index] as Record<string, any>
            const type = String(operation.type || '')
            try {
              if (type === 'shape') {
                const applied = canvasAddShape(xml, operation as any)
                xml = applied.xml
                results.push({ index, type, cell: applied.cell })
              } else if (type === 'edge') {
                const applied = canvasAddEdge(xml, operation as any)
                xml = applied.xml
                results.push({ index, type, cell: applied.cell })
              } else if (type === 'update') {
                const applied = canvasUpdateCell(xml, operation as any)
                xml = applied.xml
                results.push({ index, type, cell: applied.cell })
              } else if (type === 'image') {
                // 混合重绘/混合生成：把插画贴入画布。图片来源二选一：
                // - sourceImagePath：任意本地图片（如 datahub_image_generate saveMode:"draft" 生成的小插画），crop 可省略（默认整图）
                // - 省略 sourceImagePath：从条目当前主图（参考图）裁剪，此时 crop 必填
                const crop = operation.crop as { x: number; y: number; width: number; height: number } | undefined
                const hasValidCrop =
                  !!crop &&
                  Number.isFinite(Number(crop.x)) &&
                  Number.isFinite(Number(crop.y)) &&
                  Number(crop.width) > 0 &&
                  Number(crop.height) > 0
                const explicitSourcePath = String(operation.sourceImagePath || '').trim()
                let sourceImagePath = explicitSourcePath
                if (!sourceImagePath) {
                  if (!hasValidCrop) {
                    throw new Error(
                      `image 操作缺少有效 crop（相对参考图的归一化 x/y/width/height）；插入 AI 生成的插画请传 sourceImagePath，index ${index}`
                    )
                  }
                  sourceImagePath = resolveSourceImagePathFromItem(context.item)
                  if (!sourceImagePath) {
                    throw new Error('当前条目没有主图，无法裁剪附图；插入 AI 生成的插画请传 sourceImagePath')
                  }
                }
                const effectiveCrop = hasValidCrop ? crop! : { x: 0, y: 0, width: 1, height: 1 }
                const cropped = await cropDatahubImageRegion(sourceImagePath, effectiveCrop)
                const assetsDir = `${context.itemDir}/assets`
                await window.api.file.mkdir(assetsDir).catch(() => {})
                const safeCellId = String(operation.id || `img_${index}`).replace(/[^A-Za-z0-9_-]/g, '_')
                const croppedPath = `${assetsDir}/crop_${safeCellId}_${Date.now().toString(36)}.png`
                await window.api.file.write(croppedPath, cropped.bytes)
                const { imageSource } = await resolveDrawioImageSource(croppedPath, 'image/png', {
                  width: cropped.width,
                  height: cropped.height
                })
                // AI 给的目标宽高比常与裁剪实际比例不符：把请求框当作边界框，
                // 按裁剪像素比例适配并居中，确定性防变形（不依赖模型算准比例）
                const requestedX = Number(operation.x) || 0
                const requestedY = Number(operation.y) || 0
                const requestedW = Math.max(1, Number(operation.width) || 1)
                const requestedH = Math.max(1, Number(operation.height) || 1)
                const cropAspect = cropped.width / cropped.height
                let fittedW = requestedW
                let fittedH = requestedH
                if (fittedW / fittedH > cropAspect) {
                  fittedW = fittedH * cropAspect
                } else {
                  fittedH = fittedW / cropAspect
                }
                const applied = canvasAddImage(xml, {
                  ...(operation as any),
                  imageSource,
                  x: Math.round(requestedX + (requestedW - fittedW) / 2),
                  y: Math.round(requestedY + (requestedH - fittedH) / 2),
                  width: Math.round(fittedW),
                  height: Math.round(fittedH)
                })
                xml = applied.xml
                results.push({ index, type, cell: applied.cell, croppedImagePath: croppedPath })
              } else if (type === 'align') {
                xml = canvasAlign(xml, { ids: operation.ids, align: operation.align }).xml
                results.push({ index, type, ids: operation.ids, align: operation.align })
              } else if (type === 'distribute') {
                xml = canvasDistribute(xml, { ids: operation.ids, axis: operation.axis }).xml
                results.push({ index, type, ids: operation.ids, axis: operation.axis })
              } else if (type === 'z_order') {
                xml = canvasZOrder(xml, { id: String(operation.id || ''), action: operation.action }).xml
                results.push({ index, type, id: operation.id, action: operation.action })
              } else if (type === 'wait') {
                const ms = Number(operation.ms ?? stepDelayMs)
                await canvasSleep(ms)
                results.push({ index, type, waited_ms: ms })
                continue
              } else {
                throw new Error(`Unsupported operation type at index ${index}: ${type || '(missing)'}`)
              }
            } catch (error) {
              // 已应用的操作保留在画布上，返回错误让 AI 修正后续操作。
              await writeDatahubCanvasXml({ itemId, ...context, xml })
              return JSON.stringify({
                success: false,
                error: error instanceof Error ? error.message : String(error),
                failedIndex: index,
                operationsApplied: results.length,
                results
              })
            }

            // 每步落盘并推送，编辑页画布实时出现新图元。
            await writeDatahubCanvasXml({ itemId, ...context, xml })
            await canvasSleep(stepDelayMs)
          }

          return JSON.stringify({
            success: true,
            operationsApplied: results.length,
            diagramXmlPath: context.diagramXmlPath,
            results,
            next: '继续分批绘制；每完成一个区块调用 datahub_canvas_audit + datahub_canvas_snapshot 自检（audit 有 hard 发现先修正），全部完成后再调用 datahub_update_item({itemId, editorType:"drawio", diagramXmlPath}) 生成预览图。'
          })
        })
      }
      case 'datahub_canvas_clear': {
        const itemId = String(args.itemId || '').trim()
        if (!itemId) return JSON.stringify({ error: 'itemId 不能为空' })
        if (args.confirm !== true) return JSON.stringify({ error: '必须传 confirm=true 才能清空画布' })
        return withCanvasLock(datahubCanvasLockKey(itemId), async () => {
          const context = await readDatahubCanvasContext(itemId, projectDataPath)
          const cleared = canvasClear(context.xml)
          await writeDatahubCanvasXml({ itemId, ...context, xml: cleared.xml, mode: 'replace' })
          return JSON.stringify({ success: true, removed: cleared.removed })
        })
      }
      case 'datahub_canvas_inspect': {
        const itemId = String(args.itemId || '').trim()
        if (!itemId) return JSON.stringify({ error: 'itemId 不能为空' })
        const maxCells = Math.max(1, Math.min(Number(args.maxCells) || 500, 2000))
        // 读操作也排队：保证读到的是已完成的绘制结果，而不是绘制到一半的中间态
        return withCanvasLock(datahubCanvasLockKey(itemId), async () => {
          const context = await readDatahubCanvasContext(itemId, projectDataPath)
          if (!context.xml.trim()) {
            return JSON.stringify({ cells: [], total: 0, truncated: false, diagramXmlPath: context.diagramXmlPath })
          }
          return JSON.stringify({ ...canvasInspect(context.xml, maxCells), diagramXmlPath: context.diagramXmlPath })
        })
      }
      case 'datahub_canvas_audit': {
        const itemId = String(args.itemId || '').trim()
        if (!itemId) return JSON.stringify({ error: 'itemId 不能为空' })
        const pageWidth = Number(args.pageWidth)
        const pageHeight = Number(args.pageHeight)
        const pageBounds =
          pageWidth > 0 && pageHeight > 0
            ? { x: Number(args.pageX) || 0, y: Number(args.pageY) || 0, width: pageWidth, height: pageHeight }
            : undefined
        return withCanvasLock(datahubCanvasLockKey(itemId), async () => {
          const context = await readDatahubCanvasContext(itemId, projectDataPath)
          if (!context.xml.trim()) {
            return JSON.stringify({ error: '画布还没有内容，无法审计' })
          }
          const audit = canvasAudit(context.xml, { pageBounds, maxFindings: Number(args.maxFindings) || undefined })
          return JSON.stringify({
            ...audit,
            diagramXmlPath: context.diagramXmlPath,
            next: audit.passed
              ? '没有 hard 发现；逐条复核 warning，并用 datahub_canvas_snapshot + read 做视觉复核（语义、配色、对齐仍需人工判断）。'
              : '先按 findings 的 correction 用 datahub_canvas_draw 的 update/edge 操作修正 hard 发现，再重新 audit；同一区块修正不超过 2 轮，仍未解决的在最终回复中如实列出。'
          })
        })
      }
      case 'datahub_canvas_snapshot': {
        const itemId = String(args.itemId || '').trim()
        if (!itemId) return JSON.stringify({ error: 'itemId 不能为空' })
        return withCanvasLock(datahubCanvasLockKey(itemId), async () => {
          const context = await readDatahubCanvasContext(itemId, projectDataPath)
          if (!context.xml.trim()) {
            return JSON.stringify({ error: '画布还没有内容，无法生成审阅图' })
          }
          const { pngBytes } = await exportDrawioXmlAssets(context.xml)
          const reviewPath = `${context.itemDir}/canvas-review.png`
          await window.api.file.mkdir(context.itemDir).catch(() => {})
          await window.api.file.write(reviewPath, pngBytes)
          return JSON.stringify({
            success: true,
            reviewImagePath: reviewPath,
            hint: '用 read 工具查看该 PNG，与参考图对比自检；确认无误后调用 datahub_update_item 生成正式预览。'
          })
        })
      }
      case 'datahub_image_get_quota': {
        const runtime = getConfiguredDatahubImageModel()
        if (!runtime.managed) {
          return JSON.stringify({
            success: true,
            managed: false,
            modelId: runtime.model.id,
            providerId: runtime.model.provider,
            modelName: getImageModelDisplayName(runtime.model),
            message: '当前使用自定义生图模型，费用由模型服务商控制，EasyIdea 不参与计费。'
          })
        }

        // 生图不再有独立额度：托管模型按次计费，每次从通用额度扣除固定金额
        const base = {
          success: true,
          managed: true,
          billing: 'per-image' as const,
          pricePerImageCny: IMAGE_GENERATION_PRICE_CNY,
          modelId: runtime.model.id,
          providerId: runtime.model.provider,
          modelName: getImageModelDisplayName(runtime.model)
        }

        if (String(runtime.model.provider || '').includes('enterprise')) {
          return JSON.stringify({
            ...base,
            sufficient: null,
            message: `企业版按次计费：每次生图从企业通用额度扣除 ${IMAGE_GENERATION_PRICE_CNY} 元，余额由企业账户统一管理。`
          })
        }

        const summary = await BillingService.getSummary(true)
        if (!summary) {
          return JSON.stringify({
            ...base,
            sufficient: null,
            message: '未能获取账户额度信息，请确认已登录 EasyIdea。'
          })
        }
        const remainingCny =
          summary.accessStatus === 'day_card' && summary.dayCardQuota
            ? summary.dayCardQuota.remainingCny
            : Math.max((summary.displayLimitCny || 0) - (summary.displayUsedCny || 0), 0)
        const sufficient = !!summary.canUseEasyIdea && remainingCny >= IMAGE_GENERATION_PRICE_CNY
        return JSON.stringify({
          ...base,
          remainingCny: Math.round(remainingCny * 100) / 100,
          sufficient,
          message: sufficient
            ? `通用额度剩余约 ${remainingCny.toFixed(2)} 元，足够生成（每次扣 ${IMAGE_GENERATION_PRICE_CNY} 元）。`
            : `通用额度剩余约 ${remainingCny.toFixed(2)} 元，不足一次生图（每次扣 ${IMAGE_GENERATION_PRICE_CNY} 元），请提示用户充值或升级套餐后再试。`
        })
      }
      case 'datahub_image_generate': {
        const runtime = getConfiguredDatahubImageModel()
        const prompt = resolveDatahubImagePrompt(args)
        if (!prompt) {
          return JSON.stringify({
            success: false,
            error: 'prompt 不能为空；必须由 OpenCode 根据 Skill 编译后传入顶层 prompt，或至少放入 promptPlan.prompt。'
          })
        }

        const outputFormat = normalizeImageOutputFormat(args.outputFormat)
        const payload = await callConfiguredImageApi('generations', runtime, {
          prompt,
          size: hasNonEmptyValue(args.size) ? String(args.size).trim() : undefined,
          quality: hasNonEmptyValue(args.quality) ? String(args.quality).trim() : undefined,
          output_format: outputFormat
        })
        const result = await persistEasyIdeaGeneratedImage({
          projectId,
          projectDataPath,
          targetItemId: hasNonEmptyValue(args.targetItemId) ? String(args.targetItemId).trim() : undefined,
          name: hasNonEmptyValue(args.name) ? String(args.name).trim() : undefined,
          description: hasNonEmptyValue(args.description) ? String(args.description).trim() : undefined,
          saveMode: normalizeImageSaveMode(args.saveMode, args.targetItemId ? 'replace_item' : 'create_item'),
          outputFormat,
          payload,
          prompt,
          promptPlan: args.promptPlan,
          operation: 'generate',
          model: runtime.model,
          managedModel: runtime.managed
        })
        return JSON.stringify(result)
      }
      case 'datahub_image_edit': {
        const runtime = getConfiguredDatahubImageModel()
        const prompt = resolveDatahubImagePrompt(args)
        if (!prompt) {
          return JSON.stringify({
            success: false,
            error: 'prompt 不能为空；必须由 OpenCode 根据 Skill 编译后传入顶层 prompt，或至少放入 promptPlan.prompt。'
          })
        }

        let sourceImagePath = String(args.sourceImagePath || '').trim()
        const sourceItemId = String(args.sourceItemId || '').trim()
        if (!sourceImagePath && sourceItemId) {
          const sourceItem = await db.datahub_items.get(sourceItemId)
          sourceImagePath = resolveSourceImagePathFromItem(sourceItem)
        }
        if (!sourceImagePath) {
          return JSON.stringify({ success: false, error: '缺少 sourceImagePath；也可以传 sourceItemId 自动解析。' })
        }

        const sourceImage = await window.api.file.base64ExternalImage(sourceImagePath)
        const maskImagePath = String(args.maskImagePath || '').trim()
        const maskImage = maskImagePath ? await window.api.file.base64ExternalImage(maskImagePath) : null
        const outputFormat = normalizeImageOutputFormat(args.outputFormat)
        const payload = await callConfiguredImageApi('edits', runtime, {
          prompt,
          image: sourceImage.data,
          mask: maskImage?.data,
          size: hasNonEmptyValue(args.size) ? String(args.size).trim() : undefined,
          quality: hasNonEmptyValue(args.quality) ? String(args.quality).trim() : undefined,
          output_format: outputFormat
        })
        const result = await persistEasyIdeaGeneratedImage({
          projectId,
          projectDataPath,
          targetItemId: hasNonEmptyValue(args.targetItemId)
            ? String(args.targetItemId).trim()
            : sourceItemId || undefined,
          name: hasNonEmptyValue(args.name) ? String(args.name).trim() : undefined,
          description: hasNonEmptyValue(args.description) ? String(args.description).trim() : undefined,
          saveMode: normalizeImageSaveMode(
            args.saveMode,
            args.targetItemId || sourceItemId ? 'replace_item' : 'create_item'
          ),
          outputFormat,
          payload,
          prompt,
          promptPlan: args.promptPlan,
          operation: 'edit',
          model: runtime.model,
          managedModel: runtime.managed
        })
        return JSON.stringify(result)
      }
      case 'datahub_image_commit': {
        const itemId = String(args.itemId || '').trim()
        const imagePath = String(args.imagePath || '').trim()
        if (!itemId) {
          return JSON.stringify({ success: false, error: 'itemId 不能为空' })
        }
        if (!imagePath) {
          return JSON.stringify({ success: false, error: 'imagePath 不能为空' })
        }

        const item = await db.datahub_items.get(itemId)
        if (!item) {
          return JSON.stringify({ success: false, error: `图表条目不存在: ${itemId}` })
        }

        const success = await CrossModuleService.datahubUpdateItem(
          itemId,
          {
            description: hasNonEmptyValue(args.description) ? String(args.description).trim() : item.description,
            editorType: 'legacy_html',
            renderedImagePath: imagePath
          },
          { versionSource: 'ai_generate' }
        )
        const renderedAsset = createDatahubAssetReference(item, 'rendered', imagePath)
        const displayImageUrl = renderedAsset?.renderUri || toFileRenderUri(imagePath)
        return JSON.stringify({
          success,
          itemId,
          versionId: hasNonEmptyValue(args.versionId) ? String(args.versionId).trim() : undefined,
          imagePath,
          displayImageUrl,
          displayImages: displayImageUrl ? [displayImageUrl] : [],
          displayImagePaths: imagePath ? [imagePath] : [],
          renderedAsset,
          preferredReportAsset: renderedAsset
        })
      }
      case 'search_papers': {
        const currentYear = new Date().getFullYear()
        const query = String(args.query || '').trim()
        const limit = Math.max(1, Math.min(Number(args.limit || 8), 20))
        const yearFrom = Number(args.yearFrom || currentYear - 2)
        const yearTo = Number(args.yearTo || currentYear)
        const papers = await AcademicSearchService.search({
          query,
          limit,
          yearFrom,
          yearTo,
          sortByCitations: args.sortByCitations !== false
        })

        return JSON.stringify({
          query,
          yearFrom,
          yearTo,
          total: papers.length,
          results: papers.map((paper) => ({
            title: paper.title,
            authors: paper.authors,
            year: paper.year,
            venue: paper.venue,
            abstract: paper.abstract,
            citationCount: paper.citationCount,
            url: paper.url,
            source: paper.externalIds?.ArXiv ? 'arxiv' : 'openalex',
            sourceUrl: paper.externalIds?.ArXiv ? `https://arxiv.org/abs/${paper.externalIds.ArXiv}` : paper.url,
            pdfUrl:
              paper.pdfUrl ||
              (paper.externalIds?.ArXiv ? `https://arxiv.org/pdf/${paper.externalIds.ArXiv}.pdf` : null),
            doi: paper.externalIds?.DOI ? `https://doi.org/${paper.externalIds.DOI}` : null,
            arxiv: paper.externalIds?.ArXiv ? `https://arxiv.org/abs/${paper.externalIds.ArXiv}` : null,
            arxivId: paper.externalIds?.ArXiv || null
          })),
          message: papers.length === 0 ? 'No relevant papers found. Please try another query.' : undefined
        })
      }
      case 'datahub_add_item': {
        const usePlotly = hasNonEmptyValue(args.plotlySpecJson) || hasNonEmptyValue(args.plotlySpec)
        const newId = await CrossModuleService.datahubAddItem(projectId, {
          type: args.type,
          name: args.name,
          description: args.description,
          editorType: usePlotly ? 'drawio' : args.editorType,
          diagramXmlPath: args.diagramXmlPath,
          previewSvgPath: args.previewSvgPath,
          renderedImagePath: args.renderedImagePath,
          sourceHtmlPath: args.sourceHtmlPath,
          dataFilePathsJson: args.dataFilePathsJson,
          citationsJson: args.citationsJson
        })

        let drawioAssets: Awaited<ReturnType<typeof autoRenderDrawioAssets>> = null
        let csvTableAssets: Awaited<ReturnType<typeof autoRenderCsvTableAssets>> = null
        let plotlyAssets: Awaited<ReturnType<typeof autoRenderPlotlyAssets>> | null = null
        let warning = ''
        const editorType = String(
          (usePlotly ? 'drawio' : args.editorType) || (args.sourceHtmlPath ? 'legacy_html' : 'drawio')
        )
        if (usePlotly) {
          try {
            plotlyAssets = await autoRenderPlotlyAssets({
              itemId: newId,
              projectDataPath,
              name: args.name,
              description: args.description,
              diagramXmlPath: args.diagramXmlPath,
              previewSvgPath: args.previewSvgPath,
              renderedImagePath: args.renderedImagePath,
              plotlySpecJson: args.plotlySpecJson,
              plotlySpec: args.plotlySpec,
              plotlyChartId: args.plotlyChartId,
              plotlyTitle: args.plotlyTitle,
              plotlySummary: args.plotlySummary
            })
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error)
            logger.warn('Auto render Plotly assets after datahub_add_item failed', error as Error)
          }
        } else if (editorType !== 'legacy_html' && String(args.diagramXmlPath || '').trim()) {
          try {
            drawioAssets = await autoRenderDrawioAssets({
              itemId: newId,
              projectDataPath,
              diagramXmlPath: args.diagramXmlPath,
              previewSvgPath: args.previewSvgPath,
              renderedImagePath: args.renderedImagePath
            })
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error)
            logger.warn('Auto render draw.io assets after datahub_add_item failed', error as Error)
          }
        } else if (
          String(args.type || '') === 'table' &&
          resolveFirstCsvDataFilePath(args.dataFilePathsJson) &&
          !String(args.previewSvgPath || '').trim() &&
          !String(args.renderedImagePath || '').trim() &&
          !String(args.sourceHtmlPath || '').trim() &&
          !String(args.diagramXmlPath || '').trim()
        ) {
          try {
            csvTableAssets = await autoRenderCsvTableAssets({
              itemId: newId,
              projectDataPath,
              name: args.name,
              description: args.description,
              dataFilePathsJson: args.dataFilePathsJson,
              previewSvgPath: args.previewSvgPath,
              renderedImagePath: args.renderedImagePath
            })
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error)
            logger.warn('Auto render CSV table assets after datahub_add_item failed', error as Error)
          }
        }

        return JSON.stringify({
          success: true,
          newItemId: newId,
          datahubDir: `${projectDataPath}/datahub/${newId}`,
          diagramXmlPath: plotlyAssets?.diagramXmlPath || String(args.diagramXmlPath || ''),
          previewSvgPath:
            plotlyAssets?.previewSvgPath ||
            drawioAssets?.previewSvgPath ||
            csvTableAssets?.previewSvgPath ||
            String(args.previewSvgPath || ''),
          renderedImagePath:
            plotlyAssets?.renderedImagePath ||
            drawioAssets?.renderedImagePath ||
            csvTableAssets?.renderedImagePath ||
            String(args.renderedImagePath || ''),
          csvPreviewDataPath: csvTableAssets?.csvPath,
          plotlyManifestPath: plotlyAssets?.plotlyManifestPath,
          plotlySpecPath: plotlyAssets?.specPath,
          plotlySvgPath: plotlyAssets?.svgPath,
          plotlyPngPath: plotlyAssets?.pngPath,
          plotlyChartId: plotlyAssets?.chartId,
          plotlyChartType: plotlyAssets?.chartType,
          warning: warning || undefined
        })
      }
      case 'datahub_update_item': {
        const hasValue = (value: unknown) => {
          if (value === undefined || value === null) return false
          if (typeof value === 'string' && value.trim() === '') return false
          return true
        }
        const usePlotly = hasValue(args.plotlySpecJson) || hasValue(args.plotlySpec)
        const currentItem = await db.datahub_items.get(args.itemId)
        const updates: {
          name?: string
          description?: string
          editorType?: 'drawio' | 'legacy_html'
          diagramXmlPath?: string
          previewSvgPath?: string
          renderedImagePath?: string
          sourceHtmlPath?: string
          dataFilePathsJson?: string
          citationsJson?: string
        } = {}
        if (hasValue(args.name)) updates.name = args.name
        if (hasValue(args.description)) updates.description = args.description
        if (usePlotly) updates.editorType = 'drawio'
        else if (hasValue(args.editorType)) updates.editorType = args.editorType
        if (hasValue(args.diagramXmlPath)) updates.diagramXmlPath = args.diagramXmlPath
        if (hasValue(args.previewSvgPath)) updates.previewSvgPath = args.previewSvgPath
        if (hasValue(args.renderedImagePath)) updates.renderedImagePath = args.renderedImagePath
        if (hasValue(args.sourceHtmlPath)) updates.sourceHtmlPath = args.sourceHtmlPath
        if (hasValue(args.dataFilePathsJson)) updates.dataFilePathsJson = args.dataFilePathsJson
        if (hasValue(args.citationsJson)) updates.citationsJson = args.citationsJson

        const success = await CrossModuleService.datahubUpdateItem(args.itemId, updates)
        const latestItem = success ? await db.datahub_items.get(args.itemId) : currentItem
        let drawioAssets: Awaited<ReturnType<typeof autoRenderDrawioAssets>> = null
        let csvTableAssets: Awaited<ReturnType<typeof autoRenderCsvTableAssets>> = null
        let plotlyAssets: Awaited<ReturnType<typeof autoRenderPlotlyAssets>> | null = null
        let warning = ''

        const nextEditorType = String(
          updates.editorType || latestItem?.editorType || currentItem?.editorType || 'drawio'
        )
        const nextDiagramXmlPath = String(
          updates.diagramXmlPath || latestItem?.diagramXmlPath || currentItem?.diagramXmlPath || ''
        )
        const nextDataFilePathsJson =
          updates.dataFilePathsJson || latestItem?.dataFilePathsJson || currentItem?.dataFilePathsJson || ''
        const shouldAutoRender =
          success &&
          nextEditorType !== 'legacy_html' &&
          !!nextDiagramXmlPath &&
          (hasValue(args.diagramXmlPath) ||
            !String(latestItem?.previewSvgPath || '').trim() ||
            !String(latestItem?.renderedImagePath || '').trim())
        const shouldAutoRenderCsvTable =
          success &&
          !usePlotly &&
          !shouldAutoRender &&
          String(latestItem?.type || currentItem?.type || '') === 'table' &&
          !!resolveFirstCsvDataFilePath(nextDataFilePathsJson) &&
          !hasValue(args.previewSvgPath) &&
          !hasValue(args.renderedImagePath) &&
          !hasValue(args.sourceHtmlPath) &&
          !hasValue(args.diagramXmlPath) &&
          (hasValue(args.dataFilePathsJson) ||
            !String(latestItem?.previewSvgPath || '').trim() ||
            !String(latestItem?.renderedImagePath || '').trim())

        if (success && usePlotly) {
          try {
            plotlyAssets = await autoRenderPlotlyAssets({
              itemId: args.itemId,
              projectDataPath,
              name: String(args.name || latestItem?.name || currentItem?.name || ''),
              description: String(args.description || latestItem?.description || currentItem?.description || ''),
              diagramXmlPath: nextDiagramXmlPath,
              previewSvgPath: String(args.previewSvgPath || latestItem?.previewSvgPath || ''),
              renderedImagePath: String(args.renderedImagePath || latestItem?.renderedImagePath || ''),
              plotlySpecJson: args.plotlySpecJson,
              plotlySpec: args.plotlySpec,
              plotlyChartId: args.plotlyChartId,
              plotlyTitle: args.plotlyTitle,
              plotlySummary: args.plotlySummary
            })
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error)
            logger.warn('Auto render Plotly assets after datahub_update_item failed', error as Error)
          }
        } else if (shouldAutoRender) {
          try {
            drawioAssets = await autoRenderDrawioAssets({
              itemId: args.itemId,
              projectDataPath,
              diagramXmlPath: nextDiagramXmlPath,
              previewSvgPath: String(args.previewSvgPath || latestItem?.previewSvgPath || ''),
              renderedImagePath: String(args.renderedImagePath || latestItem?.renderedImagePath || '')
            })
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error)
            logger.warn('Auto render draw.io assets after datahub_update_item failed', error as Error)
          }
        } else if (shouldAutoRenderCsvTable) {
          try {
            csvTableAssets = await autoRenderCsvTableAssets({
              itemId: args.itemId,
              projectDataPath,
              name: String(args.name || latestItem?.name || currentItem?.name || ''),
              description: String(args.description || latestItem?.description || currentItem?.description || ''),
              dataFilePathsJson: nextDataFilePathsJson,
              previewSvgPath: String(args.previewSvgPath || latestItem?.previewSvgPath || ''),
              renderedImagePath: String(args.renderedImagePath || latestItem?.renderedImagePath || '')
            })
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error)
            logger.warn('Auto render CSV table assets after datahub_update_item failed', error as Error)
          }
        }

        // AI 写入了画布 XML 但自动渲染失败时，必须仍然真正建版本存档画布快照：
        // 只对齐指针会让新画布内容不存在于任何版本快照中，用户一旦回滚到其他版本，
        // diagram.drawio 被覆写、新内容永久丢失（AI 还会声称"已存档"）。
        if (success && hasValue(args.diagramXmlPath) && !drawioAssets && !plotlyAssets && !csvTableAssets) {
          const alignedItem = await db.datahub_items.get(args.itemId)
          const currentUserImage = String(alignedItem?.userReplacedImagePath || '').trim()
          const currentRenderedImage = String(alignedItem?.renderedImagePath || '').trim()
          if (alignedItem && (currentUserImage || currentRenderedImage)) {
            await CrossModuleService.datahubUpdateItem(
              args.itemId,
              currentUserImage
                ? { userReplacedImagePath: currentUserImage }
                : { renderedImagePath: currentRenderedImage },
              { versionSource: 'canvas_render', versionNote: '渲染失败，存档当前画布快照' }
            )
          } else if (
            alignedItem?.currentVersionId &&
            alignedItem.canvasSyncedVersionId !== alignedItem.currentVersionId
          ) {
            await CrossModuleService.datahubUpdateItem(args.itemId, {
              canvasSyncedVersionId: alignedItem.currentVersionId
            })
          }
        }

        const returnedDiagramXmlPath =
          plotlyAssets?.diagramXmlPath || nextDiagramXmlPath || String(latestItem?.diagramXmlPath || '')
        return JSON.stringify({
          success,
          diagramXmlPath: returnedDiagramXmlPath,
          editableCanvasUpdated: success && (usePlotly || hasValue(args.diagramXmlPath)) && !!returnedDiagramXmlPath,
          previewSvgPath:
            plotlyAssets?.previewSvgPath ||
            drawioAssets?.previewSvgPath ||
            csvTableAssets?.previewSvgPath ||
            String(latestItem?.previewSvgPath || ''),
          renderedImagePath:
            plotlyAssets?.renderedImagePath ||
            drawioAssets?.renderedImagePath ||
            csvTableAssets?.renderedImagePath ||
            String(latestItem?.renderedImagePath || ''),
          csvPreviewDataPath: csvTableAssets?.csvPath,
          plotlyManifestPath: plotlyAssets?.plotlyManifestPath,
          plotlySpecPath: plotlyAssets?.specPath,
          plotlySvgPath: plotlyAssets?.svgPath,
          plotlyPngPath: plotlyAssets?.pngPath,
          plotlyChartId: plotlyAssets?.chartId,
          plotlyChartType: plotlyAssets?.chartType,
          warning: warning || undefined
        })
      }
      case 'datahub_render_svg_png': {
        const item = await db.datahub_items.get(args.itemId)
        if (!item) {
          return JSON.stringify({ error: `图表条目不存在: ${args.itemId}` })
        }
        const svgContent = String(args.svgContent || '').trim()
        if (!svgContent) {
          return JSON.stringify({ error: 'svgContent 不能为空' })
        }

        const itemDir = `${projectDataPath}/datahub/${args.itemId}`
        const previewSvgPath = String(args.previewSvgPath || `${itemDir}/preview.svg`)
        const renderedImagePath = resolveSafeRenderTargetPath(args.renderedImagePath, itemDir)

        await window.api.file.mkdir(itemDir).catch(() => {})
        await window.api.file.write(previewSvgPath, svgContent)
        const pngBytes = await renderSvgToPngBytes(svgContent)
        await window.api.file.write(renderedImagePath, pngBytes)

        const updates: {
          previewSvgPath: string
          renderedImagePath: string
          description?: string
          citationsJson?: string
          editorType: 'drawio'
        } = {
          previewSvgPath,
          renderedImagePath,
          editorType: 'drawio'
        }

        if (typeof args.description === 'string' && args.description.trim()) {
          updates.description = args.description
        }
        if (typeof args.citationsJson === 'string' && args.citationsJson.trim()) {
          updates.citationsJson = args.citationsJson
        }

        await CrossModuleService.datahubUpdateItem(args.itemId, updates, { versionSource: 'canvas_render' })
        return JSON.stringify({
          success: true,
          itemId: args.itemId,
          previewSvgPath,
          renderedImagePath,
          diagramXmlPath: item.diagramXmlPath || '',
          editableCanvasUpdated: false,
          warning:
            'datahub_render_svg_png 只更新 preview.svg/final.png，不更新 diagramXmlPath 或左侧 draw.io 可编辑画布；结构化编辑任务请写入 diagram.drawio 后调用 datahub_update_item({ itemId, editorType:"drawio", diagramXmlPath })。'
        })
      }
      case 'datahub_upsert_citation': {
        const item = await db.datahub_items.get(args.itemId)
        if (!item) {
          return JSON.stringify({ error: `图表条目不存在: ${args.itemId}` })
        }

        const nextCitation: DatahubCitation = {
          module: args.module,
          filePath: String(args.filePath || ''),
          lineNumber: args.lineNumber !== undefined ? Number(args.lineNumber) : undefined,
          firstLineContent: typeof args.firstLineContent === 'string' ? args.firstLineContent : undefined,
          description: typeof args.description === 'string' ? args.description : undefined
        }

        if (!nextCitation.filePath.trim()) {
          return JSON.stringify({ error: 'filePath 不能为空' })
        }

        let citations: DatahubCitation[] = []
        try {
          citations = JSON.parse(item.citationsJson || '[]')
        } catch {
          citations = []
        }

        const index = citations.findIndex(
          (citation) =>
            citation.module === nextCitation.module &&
            citation.filePath === nextCitation.filePath &&
            Number(citation.lineNumber || 0) === Number(nextCitation.lineNumber || 0)
        )

        if (index >= 0) {
          citations[index] = {
            ...citations[index],
            ...nextCitation
          }
        } else {
          citations.push(nextCitation)
        }

        await CrossModuleService.datahubUpdateItem(args.itemId, {
          citationsJson: JSON.stringify(citations)
        })

        return JSON.stringify({
          success: true,
          itemId: args.itemId,
          citationCount: citations.length,
          citation: nextCitation
        })
      }
      case 'datahub_delete_item':
        return JSON.stringify({ success: await CrossModuleService.datahubDeleteItem(args.itemId) })

      // ---- 核心文献 ----
      case 'references_get_all':
        return JSON.stringify(await CrossModuleService.referencesGetAll(projectId))
      case 'references_get_item': {
        const item = await CrossModuleService.referencesGetItem(args.refId, projectId)
        return JSON.stringify(
          item || {
            success: false,
            error: `未找到文献：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_get_markdown': {
        const markdown = await CrossModuleService.referencesGetMarkdown(args.refId, projectId)
        return JSON.stringify(
          markdown || {
            success: false,
            error: `未找到文献 Markdown：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_read_markdown': {
        const content = await CrossModuleService.referencesReadMarkdown(
          args.refId,
          { startLine: args.startLine, endLine: args.endLine },
          projectId
        )
        return JSON.stringify(
          content || {
            success: false,
            error: `未找到文献 Markdown：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_get_images':
        return JSON.stringify(await CrossModuleService.referencesGetImages(args.refId, projectId))
      case 'references_search_passages':
        return JSON.stringify(
          await searchReferenceLibraryPassages({
            projectId,
            question: args.question,
            refIds: args.refIds,
            topK: args.topK
          })
        )
      case 'references_grounded_answer':
        return JSON.stringify(
          buildReferenceGroundedAnswer({
            projectId,
            retrievalId: args.retrievalId,
            question: args.question,
            answer: args.answer,
            evidence: args.evidence
          })
        )
      case 'notes_list': {
        const scopeValue = String(args.scope || '').trim()
        const scope =
          scopeValue === 'global' || scopeValue === 'project' || scopeValue === 'reference' ? scopeValue : undefined
        return JSON.stringify(
          await CrossModuleService.notesList({
            scope,
            projectId: String(args.projectId || projectId || '').trim() || undefined,
            referenceId: String(args.referenceId || args.refId || '').trim() || undefined,
            includeDeleted: parseBooleanArg(args.includeDeleted, false)
          })
        )
      }
      case 'notes_get': {
        const note = await CrossModuleService.notesGet(String(args.noteId || '').trim())
        return JSON.stringify(note || { success: false, error: '未找到笔记。' })
      }
      case 'notes_create': {
        const scopeValue = String(args.scope || '').trim()
        const blockLinks = Array.isArray(args.blockLinks)
          ? args.blockLinks
          : parseJsonPayload<any[]>(String(args.blockLinksJson || '')) || []
        const sourceValue = String(args.source || '').trim()
        return JSON.stringify(
          await CrossModuleService.notesCreate({
            scope:
              scopeValue === 'global' || scopeValue === 'project' || scopeValue === 'reference'
                ? scopeValue
                : 'project',
            projectId: String(args.projectId || projectId || '').trim() || undefined,
            referenceId: String(args.referenceId || args.refId || '').trim() || undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            markdown: typeof args.markdown === 'string' ? args.markdown : undefined,
            blockLinks,
            source: sourceValue === 'ai' ? 'ai' : 'user'
          })
        )
      }
      case 'notes_update': {
        const blockLinks =
          Array.isArray(args.blockLinks) || args.blockLinksJson != null
            ? Array.isArray(args.blockLinks)
              ? args.blockLinks
              : parseJsonPayload<any[]>(String(args.blockLinksJson || '')) || []
            : undefined
        const sourceValue = String(args.source || '').trim()
        return JSON.stringify(
          await CrossModuleService.notesUpdate(String(args.noteId || '').trim(), {
            title: typeof args.title === 'string' ? args.title : undefined,
            markdown: typeof args.markdown === 'string' ? args.markdown : undefined,
            blockLinks,
            source: sourceValue === 'ai' || sourceValue === 'user' ? sourceValue : undefined
          })
        )
      }
      case 'notes_delete':
        return JSON.stringify(await CrossModuleService.notesDelete(String(args.noteId || '').trim()))
      case 'notes_link_blocks': {
        const blockLinks = Array.isArray(args.blockLinks)
          ? args.blockLinks
          : parseJsonPayload<any[]>(String(args.blockLinksJson || '')) || []
        return JSON.stringify(await CrossModuleService.notesLinkBlocks(String(args.noteId || '').trim(), blockLinks))
      }
      case 'notes_get_reference_overview':
        return JSON.stringify(
          await CrossModuleService.notesGetReferenceOverview(String(args.referenceId || args.refId || '').trim())
        )
      case 'references_reader_get_outline': {
        const outline = await CrossModuleService.referencesReaderGetOutline(args.refId, projectId)
        return JSON.stringify(
          outline || {
            success: false,
            error: `未找到文献解读大纲：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_reader_get_paragraphs': {
        const paragraphs = await CrossModuleService.referencesReaderGetParagraphs(
          args.refId,
          {
            anchorIds: Array.isArray(args.anchorIds) ? args.anchorIds : undefined,
            pageNumbers: Array.isArray(args.pageNumbers) ? args.pageNumbers : undefined
          },
          projectId
        )
        return JSON.stringify(
          paragraphs || {
            success: false,
            error: `未找到文献解读段落：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_reader_generate_outline': {
        const outline = await CrossModuleService.referencesReaderGenerateOutline(args.refId, projectId)
        return JSON.stringify(
          outline || {
            success: false,
            error: `未能生成文献解读大纲：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_reader_generate_summaries': {
        const summaries = await CrossModuleService.referencesReaderGenerateSummaries(
          args.refId,
          {
            anchorIds: Array.isArray(args.anchorIds) ? args.anchorIds : undefined,
            pageNumbers: Array.isArray(args.pageNumbers) ? args.pageNumbers : undefined
          },
          projectId
        )
        return JSON.stringify(
          summaries || {
            success: false,
            error: `未能生成段落总结：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_reader_generate_translations': {
        return buildNestedAiToolBlockedResult('references_reader_generate_translations')
      }
      case 'references_reader_get_context_payload': {
        const payload = await CrossModuleService.referencesReaderGetContextPayload(
          args.refId,
          Array.isArray(args.anchorIds) ? args.anchorIds : [],
          projectId
        )
        return JSON.stringify(
          payload || {
            success: false,
            error: `未找到文献引用上下文：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_reader_get_job_state': {
        const state = await CrossModuleService.referencesReaderGetJobState(args.refId, projectId)
        return JSON.stringify(
          state || {
            success: false,
            error: `未找到文献 reader 任务状态：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_reader_start_job': {
        return buildNestedAiToolBlockedResult('references_reader_start_job')
      }
      case 'references_reader_get_outline_seed': {
        const outline = await CrossModuleService.referencesReaderGetOutlineSeed(args.refId, projectId)
        return JSON.stringify(
          outline || {
            success: false,
            error: `未能读取 reader 大纲种子：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可传受管 PDF 文件名或文献标题。'
          }
        )
      }
      case 'references_reader_get_section_window': {
        const sectionWindow = await CrossModuleService.referencesReaderGetSectionWindow(
          args.refId,
          String(args.anchorId || '').trim(),
          projectId
        )
        return JSON.stringify(
          sectionWindow || {
            success: false,
            error: `未能读取 reader 章节窗口：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId，并传入有效的 anchorId。'
          }
        )
      }
      case 'references_reader_apply_outline': {
        const outlinePayload = Array.isArray(args.outline)
          ? args.outline
          : parseJsonPayload<any[]>(String(args.outlineJson || '')) || []
        const outline = await CrossModuleService.referencesReaderApplyOutline(args.refId, outlinePayload, projectId)
        return JSON.stringify(
          outline || {
            success: false,
            error: `未能写入 reader 大纲：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId，并传入 outline / outlineJson。'
          }
        )
      }
      case 'references_reader_apply_section_summaries': {
        const summariesPayload = Array.isArray(args.summaries)
          ? args.summaries
          : parseJsonPayload<any[]>(String(args.summariesJson || '')) || []
        const summaries = await CrossModuleService.referencesReaderApplySectionSummaries(
          args.refId,
          summariesPayload,
          projectId
        )
        return JSON.stringify(
          summaries || {
            success: false,
            error: `未能写入章节总结：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId，并传入 summaries / summariesJson。'
          }
        )
      }
      case 'references_reader_apply_study_markdown': {
        const markdown = String(args.markdown || args.markdownText || '').trim()
        const result = await CrossModuleService.referencesReaderApplyStudyMarkdown(
          args.refId,
          markdown,
          {
            mergeAnchors: Array.isArray(args.mergeAnchors) ? args.mergeAnchors : undefined
          },
          projectId
        )
        return JSON.stringify(
          result || {
            success: false,
            error: `未能写入 AI 精读 Markdown：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId，并传入 markdown / markdownText。'
          }
        )
      }
      case 'references_reader_translate_segments': {
        return buildNestedAiToolBlockedResult('references_reader_translate_segments')
      }
      case 'references_reader_apply_translations': {
        const translationsPayload = Array.isArray(args.translations)
          ? args.translations
          : parseJsonPayload<any[]>(String(args.translationsJson || '')) || []
        const translations = await CrossModuleService.referencesReaderApplyTranslations(
          args.refId,
          translationsPayload,
          projectId
        )
        return JSON.stringify(
          translations || {
            success: false,
            error: `未能写入 reader 翻译：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId，并传入 translations / translationsJson。'
          }
        )
      }
      case 'references_reader_finalize_job': {
        const finalized = await CrossModuleService.referencesReaderFinalizeJob(
          args.refId,
          {
            error: typeof args.error === 'string' ? args.error : undefined,
            jobId: typeof args.jobId === 'string' ? args.jobId : undefined
          },
          projectId
        )
        return JSON.stringify(
          finalized || {
            success: false,
            error: `未能结束 reader 任务：${String(args.refId || '').trim() || '(空参数)'}`,
            hint: '请优先使用 slash 引用上下文中的 refId；也可附带 error / jobId。'
          }
        )
      }
      case 'references_add': {
        const newId = await CrossModuleService.referencesAdd(projectId, {
          title: args.title,
          authorsJson: args.authorsJson,
          abstract: args.abstract,
          importance: args.importance,
          year: args.year,
          venue: args.venue,
          doi: args.doi,
          keywords: Array.isArray(args.keywords) ? args.keywords : undefined,
          bibtex: args.bibtex,
          sourceUrl: args.sourceUrl,
          aiSummary: args.aiSummary
        })

        let downloadResult: Record<string, any> | null = null
        if (parseBooleanArg(args.autoDownloadPdf, false)) {
          downloadResult = await CrossModuleService.referencesDownloadPdf(
            newId,
            {
              doi: args.doi,
              title: args.title,
              sourceUrl: args.sourceUrl,
              pdfUrl: args.pdfUrl,
              force: parseBooleanArg(args.force, false)
            },
            projectId
          )
        }

        return JSON.stringify({ success: true, newRefId: newId, downloadResult })
      }
      case 'references_import_local_pdf':
        return JSON.stringify({
          success: true,
          ...(await CrossModuleService.referencesImportLocalPdf(projectId, {
            filePath: String(args.filePath || args.path || '').trim(),
            title: args.title,
            importance: typeof args.importance === 'number' ? args.importance : undefined
          }))
        })
      case 'references_download_pdf':
        return JSON.stringify(
          await CrossModuleService.referencesDownloadPdf(
            String(args.refId || args.referenceId || args.title || '').trim(),
            {
              doi: args.doi,
              title: args.title,
              sourceUrl: args.sourceUrl,
              pdfUrl: args.pdfUrl,
              force: parseBooleanArg(args.force, false)
            },
            projectId
          )
        )
      case 'references_fetch_web_markdown':
        return JSON.stringify(
          await CrossModuleService.referencesFetchWebMarkdown(
            String(args.refId || args.referenceId || args.title || '').trim(),
            {
              doi: args.doi,
              title: args.title,
              sourceUrl: args.sourceUrl,
              pdfUrl: args.pdfUrl
            },
            projectId
          )
        )
      case 'references_parse_pdf_with_paddleocr':
        return JSON.stringify(
          await CrossModuleService.referencesParsePdfWithPaddleOcr(
            String(args.refId || args.referenceId || args.title || '').trim(),
            projectId,
            parseBooleanArg(args.force, true)
          )
        )
      case 'references_update':
        return JSON.stringify({
          success: await CrossModuleService.referencesUpdate(args.refId, {
            title: args.title,
            authorsJson: args.authorsJson,
            abstract: args.abstract,
            importance: args.importance,
            year: args.year,
            venue: args.venue,
            doi: args.doi,
            keywords: Array.isArray(args.keywords) ? args.keywords : undefined,
            bibtex: args.bibtex,
            sourceUrl: args.sourceUrl,
            aiSummary: args.aiSummary
          })
        })
      case 'references_delete':
        return JSON.stringify({ success: await CrossModuleService.referencesDelete(args.refId) })
      case 'references_reader_regenerate':
        return buildNestedAiToolBlockedResult('references_reader_regenerate')
      case 'references_discover_sync_results': {
        const normalizedInput = normalizeReferenceDiscoverSyncInput(
          args.resultsJson ? parseJsonPayload<unknown>(String(args.resultsJson || '')) : args.results
        )
        const resultsPayload = normalizedInput.results
        const parsedQuery = typeof args.query === 'string' && args.query.trim() ? args.query : normalizedInput.query
        if (resultsPayload.length === 0) {
          return JSON.stringify({
            success: false,
            ignored: true,
            reason: 'no_parsable_results',
            query: parsedQuery || ''
          })
        }
        const syncState = applyReferencesDiscoverSyncState(projectId, {
          query: parsedQuery,
          replace: parseBooleanArg(args.replace, true),
          statusText:
            typeof args.statusText === 'string' && resultsPayload.length > 0
              ? args.statusText
              : resultsPayload.length > 0
                ? `AI 已同步 ${resultsPayload.length} 篇候选论文到左侧，可继续筛选、导入或交叉对比。`
                : '',
          error: undefined,
          results: resultsPayload
        })
        return JSON.stringify({
          success: true,
          query: syncState.query,
          total: syncState.results.length,
          statusText: syncState.statusText,
          error: syncState.error
        })
      }
      case 'references_import_corpus_preview': {
        const sourceType = String(args.sourceType || '').trim() as CorpusImportSourceType
        if (!['zotero_json', 'pdf_folder'].includes(sourceType)) {
          return JSON.stringify({
            success: false,
            error: 'sourceType 必须是 zotero_json 或 pdf_folder。'
          })
        }
        const sourcePath = String(args.sourcePath || '').trim()
        if (!sourcePath) {
          return JSON.stringify({ success: false, error: '缺少 sourcePath。' })
        }
        const batch = await previewReferenceCorpusImport({
          projectId,
          projectDataPath,
          sourceType,
          sourcePath
        })
        return JSON.stringify({ success: true, batchId: batch.id, ...batch })
      }
      case 'references_import_corpus_commit': {
        const selectedCandidateIds = parseStringListArg(args.selectedCandidateIds).length
          ? parseStringListArg(args.selectedCandidateIds)
          : parseStringListArg(args.selectedCandidateIdsJson)
        const result = await commitReferenceCorpusImport({
          projectId,
          projectDataPath,
          batchId: String(args.batchId || '').trim(),
          selectedCandidateIds: selectedCandidateIds.length ? selectedCandidateIds : undefined,
          parsePdf: parseBooleanArg(args.parsePdf, false),
          overwriteExisting: parseBooleanArg(args.overwriteExisting, false)
        })
        return JSON.stringify({ success: true, ...result })
      }
      case 'references_get_corpus_import_batch':
        return JSON.stringify(
          (await getReferenceCorpusImportBatch({
            projectDataPath,
            batchId: typeof args.batchId === 'string' && args.batchId.trim() ? args.batchId.trim() : undefined
          })) || { success: false, error: '未找到批量导入 batch。' }
        )
      case 'references_export_corpus_rejection_log':
        return JSON.stringify(
          await exportReferenceCorpusRejectionLog({
            projectDataPath,
            batchId: typeof args.batchId === 'string' && args.batchId.trim() ? args.batchId.trim() : undefined,
            outputPath:
              typeof args.outputPath === 'string' && args.outputPath.trim() ? args.outputPath.trim() : undefined
          })
        )

      // ---- 期刊智能匹配 ----
      case 'journals_get_innovation_context': {
        const targetProjectId = String(args.projectId || projectId || '').trim()
        if (!targetProjectId) {
          return JSON.stringify({ success: false, error: '缺少 projectId，无法读取期刊创新内容。' })
        }

        const context = await collectJournalInnovationContext(targetProjectId)
        return JSON.stringify(
          context
            ? { success: true, ...context }
            : {
                success: true,
                source: 'none',
                sourceLabel: '未找到可用模块内容',
                summary: '未在一秒写作、一秒灵感、一秒编程中找到足够的研究内容。',
                content: '',
                checkedSources: ['一秒写作', '一秒灵感', '一秒编程'],
                needsUserInput: true,
                userPromptSuggestion: '请补充你的研究主题、核心方法、应用场景或关键词，我再继续智能匹配期刊。'
              }
        )
      }
      case 'journals_ai_disclosure_checklist':
        return JSON.stringify(
          buildAiDisclosureChecklist({
            venue: typeof args.venue === 'string' ? args.venue : undefined,
            policyText: typeof args.policyText === 'string' ? args.policyText : undefined,
            manuscriptType: typeof args.manuscriptType === 'string' ? args.manuscriptType : undefined,
            aiUsage: args.aiUsage,
            accessDate: typeof args.accessDate === 'string' ? args.accessDate : undefined
          })
        )
      case 'journals_external_search': {
        const queries = Array.isArray(args.queries)
          ? args.queries.map((item) => String(item || '').trim()).filter(Boolean)
          : []
        if (queries.length === 0) {
          return JSON.stringify({ success: false, error: '缺少 queries，无法执行期刊外部检索。' })
        }

        const result = await searchJournalExternalEvidence(
          queries,
          Math.max(1, Math.min(Number(args.perQuery || 6), 10))
        )
        return JSON.stringify({ success: true, ...result })
      }
      case 'journals_search_official_site': {
        const journalName = String(args.journalName || args.journal || args.name || '').trim()
        if (!journalName) {
          return JSON.stringify({ success: false, error: '缺少 journalName，无法搜索期刊官网。' })
        }

        const result = await searchJournalOfficialSite({
          journalName,
          issn: typeof args.issn === 'string' ? args.issn : undefined,
          query: typeof args.query === 'string' && args.query.trim() ? args.query.trim() : undefined,
          maxResults: Number.isFinite(Number(args.maxResults)) ? Number(args.maxResults) : undefined
        })
        return JSON.stringify(result, null, 2)
      }
      case 'journals_resolve_recommendations': {
        const candidatesPayload = Array.isArray(args.candidates)
          ? args.candidates
          : parseJsonPayload<JournalRecommendationCandidate[]>(String(args.candidatesJson || '')) || []
        const normalizedCandidates = candidatesPayload
          .map((item) => normalizeJournalRecommendationCandidateInput(item))
          .filter((item): item is JournalRecommendationCandidate => Boolean(item))
        const result = await resolveJournalRecommendations(normalizedCandidates)
        return JSON.stringify({ success: true, ...result })
      }
      case 'journals_apply_smart_match_results': {
        const matchedPayload = normalizeJournalSmartMatchItems(
          Array.isArray(args.matched) || args.matched != null
            ? args.matched
            : parseJsonPayload<unknown>(String(args.matchedJson || '')) || []
        )
        const directRecords = matchedPayload
          .filter(isJournalRecordLike)
          .map((item) => applyJournalRecommendationFields(item, item))
        const idHydrationPayload = matchedPayload.filter((item) => {
          if (isJournalRecordLike(item)) {
            return false
          }
          if (typeof item === 'string') {
            return true
          }
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return false
          }
          return Boolean(
            String((item as Record<string, unknown>).journalId || (item as Record<string, unknown>).id || '').trim()
          )
        })
        const hydratedMatches =
          idHydrationPayload.length > 0
            ? await Promise.all(
                idHydrationPayload.map(async (item) => {
                  const journalId = getJournalSmartMatchRecordId(item)
                  if (!journalId) {
                    return { item, record: null }
                  }

                  const cached = projectId ? getCachedJournalRecord(projectId, journalId) : null
                  try {
                    const detail = await getJournalDetail(journalId)
                    return {
                      item,
                      record: applyJournalRecommendationFields(mergeJournalRecommendationFields(detail, cached), item)
                    }
                  } catch (error) {
                    if (cached) {
                      return { item, record: applyJournalRecommendationFields(cached, item) }
                    }
                    logger.warn('Failed to hydrate smart-match journal by id', {
                      journalId,
                      projectId,
                      error: error instanceof Error ? error.message : String(error)
                    })
                    return { item, record: null }
                  }
                })
              )
            : []
        const hydratedMatchedFromIds = hydratedMatches
          .map((item) => item.record)
          .filter((item): item is JournalRecord => Boolean(item))
        const idHydrationItems = new Set(idHydrationPayload)
        const failedHydrationItems = hydratedMatches.filter((item) => !item.record).map((item) => item.item)
        const candidatePayload = [
          ...matchedPayload.filter((item) => !isJournalRecordLike(item) && !idHydrationItems.has(item)),
          ...failedHydrationItems
        ]
        const normalizedCandidates = candidatePayload
          .map((item) => normalizeJournalRecommendationCandidateInput(item))
          .filter((item): item is JournalRecommendationCandidate => Boolean(item))
        const resolvedPayload =
          normalizedCandidates.length > 0 ? await resolveJournalRecommendations(normalizedCandidates) : null
        const matchedRecords = mergeJournalRecordsById([
          ...directRecords,
          ...hydratedMatchedFromIds,
          ...(resolvedPayload?.matched || [])
        ])
        const missingFromArgs = Array.isArray(args.missing)
          ? args.missing.map((item) => String(item || '').trim()).filter(Boolean)
          : []
        const synced = applyJournalsSmartMatchSync(projectId, {
          contextLabel: typeof args.contextLabel === 'string' ? args.contextLabel : null,
          matched: matchedRecords,
          missing:
            missingFromArgs.length > 0 ? missingFromArgs : resolvedPayload?.missing.map((item) => item.journal) || [],
          resultTotal: Number.isFinite(Number(args.resultTotal))
            ? Number(args.resultTotal)
            : matchedRecords.length || resolvedPayload?.matched.length || null
        })
        const officialLinksMarkdown = formatJournalOfficialLinksMarkdown(synced.results)
        return JSON.stringify(
          {
            success: true,
            resultMode: synced.resultMode,
            resultTotal: synced.resultTotal,
            syncedCount: synced.results.length,
            matchedInputCount: matchedPayload.length,
            smartMatchContextLabel: synced.smartMatchContextLabel,
            smartMatchMissing: synced.smartMatchMissing,
            loadError: synced.loadError,
            matchedOfficialLinks: synced.results
              .filter((item) => Array.isArray(item.officialLinks) && item.officialLinks.length > 0)
              .map((item) => ({
                journalId: item.journalId,
                journal: item.journal,
                officialLinks: item.officialLinks
              })),
            officialLinksMarkdown
          },
          null,
          2
        )
      }

      // ---- 作者列表 ----
      case 'authors_get_all':
        return JSON.stringify(await CrossModuleService.authorsGetAll(projectId))
      case 'authors_add': {
        const newId = await CrossModuleService.authorsAdd(projectId, {
          name: args.name,
          nameEn: args.nameEn,
          affiliation: args.affiliation,
          affiliationEn: args.affiliationEn,
          email: args.email,
          orcid: args.orcid,
          isCorresponding: args.isCorresponding,
          isSelf: args.isSelf
        })
        return JSON.stringify({ success: true, newAuthorId: newId })
      }
      case 'authors_update':
        return JSON.stringify({
          success: await CrossModuleService.authorsUpdate(args.authorId, {
            name: args.name,
            nameEn: args.nameEn,
            affiliation: args.affiliation,
            affiliationEn: args.affiliationEn,
            email: args.email,
            orcid: args.orcid,
            isCorresponding: args.isCorresponding
          })
        })
      case 'authors_delete':
        return JSON.stringify({ success: await CrossModuleService.authorsDelete(args.authorId) })

      // ---- 文件操作 ----
      case 'file_read':
        return await window.api.fs.readText(args.filePath)
      case 'file_read_lines': {
        const content = await window.api.fs.readText(args.filePath)
        const lines = content.split('\n')
        const start = Math.max(1, args.startLine || 1)
        const end = Math.min(lines.length, args.endLine || start + 100)
        const slice = lines.slice(start - 1, end)
        const numbered = slice.map((line: string, i: number) => `${start + i}: ${line}`).join('\n')
        return `文件: ${args.filePath} (共 ${lines.length} 行，显示第 ${start}-${end} 行)\n\n${numbered}`
      }
      case 'file_touch': {
        const liveBlock = rejectLiveDocxSourceMutation(args.filePath, 'file_touch')
        if (liveBlock) return liveBlock
        const dir = args.filePath.substring(0, args.filePath.lastIndexOf('/'))
        if (dir) await window.api.file.mkdir(dir).catch(() => {})
        await window.api.file.write(args.filePath, '')
        return JSON.stringify({ success: true, message: '空文件已创建，请用 file_append 逐段追加内容' })
      }
      case 'file_create': {
        const liveBlock = rejectLiveDocxSourceMutation(args.filePath, 'file_create')
        if (liveBlock) return liveBlock
        const writeContent = args.content || ''
        const lineCount = writeContent.split('\n').length
        if (lineCount > FILE_CREATE_APPEND_MAX_LINES) {
          return JSON.stringify({
            error: `文件内容过大（${lineCount}行），禁止一次性写入！请先用 file_create 写前${FILE_CREATE_APPEND_MAX_LINES}行以内骨架，再用 file_append 逐段追加，每次不超过${FILE_CREATE_APPEND_MAX_LINES}行。`,
            blocked: true,
            lineCount
          })
        }
        await window.api.file.write(args.filePath, writeContent)
        const persistedContent = await window.api.fs.readText(args.filePath).catch(() => '')
        const normalize = (value: string) =>
          String(value || '')
            .replace(/\r\n/g, '\n')
            .trimEnd()
        const verified = normalize(persistedContent) === normalize(writeContent)
        return JSON.stringify(
          verified
            ? { success: true, verified: true, lineCount }
            : { success: false, verified: false, lineCount, error: '文件写入后校验失败，请改为更小分块重试。' }
        )
      }
      case 'file_append': {
        const liveBlock = rejectLiveDocxSourceMutation(args.filePath, 'file_append')
        if (liveBlock) return liveBlock
        const existing = await window.api.fs.readText(args.filePath).catch(() => '')
        const appendContent = args.content || ''
        const appendLineCount = appendContent.split('\n').length
        if (appendLineCount > FILE_CREATE_APPEND_MAX_LINES) {
          return JSON.stringify({
            error: `追加内容过大（${appendLineCount}行），每次追加不超过${FILE_CREATE_APPEND_MAX_LINES}行！请拆分为多次 file_append 调用。`,
            blocked: true,
            lineCount: appendLineCount
          })
        }
        const newContent = existing + appendContent
        await window.api.file.appendText(args.filePath, appendContent)
        const persistedContent = await window.api.fs.readText(args.filePath).catch(() => '')
        const normalize = (value: string) =>
          String(value || '')
            .replace(/\r\n/g, '\n')
            .trimEnd()
        const verified = normalize(persistedContent) === normalize(newContent)
        return JSON.stringify(
          verified
            ? { success: true, verified: true, totalLength: newContent.length, appendedLines: appendLineCount }
            : {
                success: false,
                verified: false,
                totalLength: newContent.length,
                appendedLines: appendLineCount,
                error: '追加后文件校验失败，请改为更小分块重试。'
              }
        )
      }
      case 'file_mkdir':
        await window.api.file.mkdir(args.dirPath)
        return JSON.stringify({ success: true })
      case 'file_delete': {
        const liveBlock = rejectLiveDocxSourceMutation(args.filePath, 'file_delete')
        if (liveBlock) return liveBlock
        await window.api.file.deleteExternalFile(args.filePath)
        return JSON.stringify({ success: true })
      }
      case 'file_list': {
        const tree = await window.api.file.getDirectoryStructureAll(args.dirPath)
        return JSON.stringify(tree?.slice(0, 100) || [])
      }
      case 'file_replace': {
        const liveBlock = rejectLiveDocxSourceMutation(args.filePath, 'file_replace')
        if (liveBlock) return liveBlock
        const oldLines = (args.oldContent || '').split('\n').length
        const newLines = (args.newContent || '').split('\n').length
        if (oldLines > 80 || newLines > 80) {
          return JSON.stringify({
            error: `替换内容过大（oldContent ${oldLines}行, newContent ${newLines}行），每次替换的 oldContent 和 newContent 都不应超过80行！请拆分为多次小范围 file_replace 调用，每次只替换一小段。`,
            blocked: true,
            oldLines,
            newLines
          })
        }
        const content = await window.api.fs.readText(args.filePath)
        if (!content.includes(args.oldContent)) {
          return JSON.stringify({ error: '未找到要替换的内容，请确认 oldContent 精确匹配文件中的内容' })
        }
        const newContent = content.replace(args.oldContent, args.newContent)
        await window.api.file.write(args.filePath, newContent)
        const persistedContent = await window.api.fs.readText(args.filePath).catch(() => '')
        const normalize = (value: string) =>
          String(value || '')
            .replace(/\r\n/g, '\n')
            .trimEnd()
        const verified = normalize(persistedContent) === normalize(newContent)
        return JSON.stringify(
          verified
            ? {
                success: true,
                verified: true,
                replacedChars: args.oldContent.length,
                newChars: args.newContent.length
              }
            : {
                success: false,
                verified: false,
                replacedChars: args.oldContent.length,
                newChars: args.newContent.length,
                error: '替换后文件校验失败，请改为更小范围重试。'
              }
        )
      }

      // ---- 终端工具 ----
      case 'terminal_exec': {
        const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)
        const terminalAdapter = CodingWorkspaceGateway.createTerminalAdapter(projectId, projectDataPath)
        const cwd = workspace.rootPath
        const isRemoteTerminal = workspace.kind === 'remote'
        if (!_crossActiveTerminalId) {
          const id = `cross-term-${Date.now()}`
          await terminalAdapter.create({ id, cwd })
          _crossActiveTerminalId = id
        }
        const existingSessions = await terminalAdapter.list()
        if (!existingSessions.find((session) => session.id === _crossActiveTerminalId)) {
          const id = `cross-term-${Date.now()}`
          await terminalAdapter.create({ id, cwd })
          _crossActiveTerminalId = id
        }
        const terminalStartedAtMs = Date.now()
        const result = await terminalAdapter.execInPty(_crossActiveTerminalId, args.command, {
          timeoutMs: args.timeout || 30000,
          cwd
        })
        // 实验记录：本地终端面板的退出码不可靠（只有超时 124 可信），远程的可信
        void recordExperimentRun({
          projectDataPath,
          workspaceRoot: isRemoteTerminal ? undefined : cwd,
          isRemote: isRemoteTerminal,
          source: 'assistant-terminal',
          command: String(args.command || ''),
          cwd,
          startedAtMs: terminalStartedAtMs,
          endedAtMs: Date.now(),
          exitCode: isRemoteTerminal || result.exitCode === 124 ? result.exitCode : null,
          output: [result.stdout, result.stderr].filter(Boolean).join('\n')
        })
        const parts: string[] = []
        parts.push(`[exit_code: ${result.exitCode}]`)
        if (result.stdout) parts.push(`[stdout]\n${result.stdout}`)
        if (result.stderr) parts.push(`[stderr]\n${result.stderr}`)
        if (!result.stdout && !result.stderr) parts.push('(no output)')
        return truncateCrossResult(parts.join('\n'))
      }
      case 'terminal_exec_background': {
        const workspace = await CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath)
        const terminalAdapter = CodingWorkspaceGateway.createTerminalAdapter(projectId, projectDataPath)
        const cwd = workspace.rootPath
        if (!_crossActiveTerminalId) {
          const id = `cross-term-${Date.now()}`
          await terminalAdapter.create({ id, cwd })
          _crossActiveTerminalId = id
        }
        const existingSessions = await terminalAdapter.list()
        if (!existingSessions.find((session) => session.id === _crossActiveTerminalId)) {
          const id = `cross-term-${Date.now()}`
          await terminalAdapter.create({ id, cwd })
          _crossActiveTerminalId = id
        }
        const result = await terminalAdapter.execInPty(_crossActiveTerminalId, args.command, {
          timeoutMs: 8000,
          background: true,
          cwd
        })
        const parts: string[] = []
        parts.push('[background] 命令已在后台启动')
        if (result.stdout) parts.push(`[initial_output]\n${result.stdout}`)
        parts.push('使用 terminal_read 查看最新输出，使用 terminal_kill 停止命令。')
        return truncateCrossResult(parts.join('\n'))
      }
      case 'terminal_read': {
        const termId = _crossActiveTerminalId
        if (!termId) return '没有活跃的终端会话，请先使用 terminal_exec 执行命令。'
        const terminalAdapter = CodingWorkspaceGateway.createTerminalAdapter(projectId, projectDataPath)
        const list = await terminalAdapter.list()
        const found = list.find((t: any) => t.id === termId)
        if (!found) return `终端 ${termId} 不存在或已退出。`
        const output = await terminalAdapter.readBufferClean(termId, args.lastN || 3000)
        return `终端 ${termId} (PID: ${found.pid})\n[recent_output]\n${output || '(no output)'}`
      }
      case 'terminal_kill': {
        const termId = _crossActiveTerminalId
        if (!termId) return '没有活跃的终端会话。'
        const terminalAdapter = CodingWorkspaceGateway.createTerminalAdapter(projectId, projectDataPath)
        await terminalAdapter.kill(termId)
        _crossActiveTerminalId = null
        return JSON.stringify({ success: true, killed: termId })
      }

      // ---- Git 检查点 ----
      case 'git_status': {
        if (!projectDataPath) return JSON.stringify({ success: false, error: '缺少项目路径' })
        const repoInfo = await window.api.git.getRepoInfo(projectDataPath)
        if (!repoInfo.isRepo) {
          return JSON.stringify({
            success: true,
            isRepo: false,
            hint: '当前项目还不是 Git 仓库，可用 git_commit_checkpoint 自动初始化并提交。'
          })
        }
        const statusFiles = await window.api.git.statusDetailed(projectDataPath)
        return JSON.stringify({
          success: true,
          isRepo: true,
          currentBranch: repoInfo.currentBranch,
          upstream: repoInfo.upstream,
          ahead: repoInfo.ahead,
          behind: repoInfo.behind,
          hasRemote: (repoInfo.remotes || []).length > 0,
          dirtyCount: statusFiles.length,
          files: statusFiles.map((f) => ({ path: f.path, summary: f.summary, staged: f.staged, unstaged: f.unstaged }))
        })
      }
      case 'git_log': {
        if (!projectDataPath) return JSON.stringify({ success: false, error: '缺少项目路径' })
        const depth = typeof args.depth === 'number' && args.depth > 0 ? Math.min(args.depth, 200) : 20
        const entries = await window.api.git.log(projectDataPath, depth)
        // 给用户看的只用 7 位短 ID；完整 oid 留给回滚等工具参数
        return JSON.stringify({
          success: true,
          commits: entries.map((entry) => ({ ...entry, shortOid: entry.oid.slice(0, 7) }))
        })
      }
      case 'git_commit_checkpoint': {
        if (!projectDataPath) return JSON.stringify({ success: false, error: '缺少项目路径' })
        const message = typeof args.message === 'string' ? args.message.trim() : ''
        if (!message) {
          return JSON.stringify({ success: false, error: '缺少 message（提交信息）' })
        }
        let repoInfo = await window.api.git.getRepoInfo(projectDataPath)
        if (!repoInfo.isRepo) {
          // 自动初始化仓库并写入 .gitignore（排除数据集/依赖/大文件）
          await window.api.git.init(projectDataPath)
          repoInfo = await window.api.git.getRepoInfo(projectDataPath)
        }
        const statusBefore = await window.api.git.statusDetailed(projectDataPath)
        if (statusBefore.length === 0) {
          return JSON.stringify({ success: true, committed: false, reason: '没有需要提交的改动（工作区干净）' })
        }
        await window.api.git.addAll(projectDataPath)
        let oid = ''
        try {
          oid = await window.api.git.commit(projectDataPath, message)
        } catch (commitError) {
          return JSON.stringify({
            success: false,
            error: `提交失败：${commitError instanceof Error ? commitError.message : String(commitError)}。可能未配置 Git 用户名/邮箱。`
          })
        }
        // 可选推送：仅当已配置远程时
        let pushed = false
        let pushError: string | null = null
        const hasRemote = (repoInfo.remotes || []).length > 0
        if (args.push && hasRemote) {
          try {
            const branch = repoInfo.currentBranch || undefined
            await window.api.git.push(projectDataPath, 'origin', branch, !repoInfo.upstream)
            pushed = true
          } catch (e) {
            pushError = e instanceof Error ? e.message : String(e)
          }
        }
        return JSON.stringify({
          success: true,
          committed: true,
          oid,
          // 回复用户时只写 shortOid（7 位），完整 oid 只在调用回滚等工具时使用
          shortOid: oid.slice(0, 7),
          message,
          pushed,
          pushSkippedReason: args.push && !hasRemote ? '项目未配置远程仓库，已仅本地提交' : undefined,
          pushError
        })
      }
      case 'git_push': {
        if (!projectDataPath) return JSON.stringify({ success: false, error: '缺少项目路径' })
        const repoInfo = await window.api.git.getRepoInfo(projectDataPath)
        if (!repoInfo.isRepo) return JSON.stringify({ success: false, error: '当前项目不是 Git 仓库' })
        if ((repoInfo.remotes || []).length === 0) {
          return JSON.stringify({ success: false, error: '项目未配置远程仓库，无法推送（本地提交已可用于回滚）' })
        }
        try {
          const branch = repoInfo.currentBranch || undefined
          await window.api.git.push(projectDataPath, 'origin', branch, !repoInfo.upstream)
          return JSON.stringify({ success: true, pushed: true, branch })
        } catch (e) {
          return JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) })
        }
      }

      default:
        return JSON.stringify({ error: `未知工具: ${toolName}` })
    }
  } catch (error) {
    if (
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && (error.name === 'AbortError' || error.message.includes('aborted')))
    ) {
      throw error
    }

    return JSON.stringify({ error: `工具执行失败: ${String(error)}` })
  }
}
