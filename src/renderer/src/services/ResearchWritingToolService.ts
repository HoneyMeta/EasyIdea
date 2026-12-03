/**
 * 研究写作流程的确定性域工具实现（投稿前自查 / 审稿回复 / 模拟审稿 / 文献综述 / 格式检查）。
 * crossGenerateTools 只负责参数转发；这里不调用 AI，判断全部留给会话里的模型。
 */
import { db } from '@renderer/databases'
import {
  checkLatexProjectCitations,
  mergeGengFindings,
  toGengFindings
} from '@shared/researchWriting/citationIntegrity'
import { loadLatexProject } from '@shared/researchWriting/latexSource'
import { buildLibraryBibtex } from '@shared/researchWriting/libraryBibtex'
import {
  buildResponseLetterMarkdown,
  checkResponseCoverage,
  type ResponseEntry,
  type ReviewerCommentSplit,
  splitReviewerComments
} from '@shared/researchWriting/reviewerComments'
import {
  BUILTIN_FORMAT_PROFILES,
  checkLatexFormat,
  checkPlainTextFormat,
  resolveFormatRules
} from '@shared/researchWriting/thesisFormatCheck'

import { saveRevisionMatrix } from './ResearchComplianceArtifactService'
import {
  exportResearchDocument,
  getResearchDocumentDir,
  isResearchDocumentKind,
  joinProjectPath,
  normalizeResearchDocumentFormats,
  RESEARCH_DOCUMENT_KINDS
} from './ResearchDocumentExportService'

export interface ResearchWritingToolContext {
  projectId: string
  projectDataPath: string
}

type ToolArgs = Record<string, any>

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    if (trimmed.startsWith('[')) {
      try {
        return toStringList(JSON.parse(trimmed))
      } catch {
        // 按逗号拆
      }
    }
    return trimmed
      .split(/[,\n]/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

/** texPath 优先；否则按 itemId 或项目里的主写作子项定位 main.tex */
export async function resolveMainTexPath(args: ToolArgs, context: ResearchWritingToolContext): Promise<string> {
  const explicit = String(args.texPath || args.mainTexPath || '').trim()
  if (explicit) return explicit
  const itemId = String(args.itemId || '').trim()
  if (itemId) {
    const item = await db.writing_items.get(itemId)
    if (!item?.filePath) throw new Error(`写作子项不存在或没有文件夹: ${itemId}`)
    return `${item.filePath}/main.tex`
  }
  const items = await db.writing_items.where('projectId').equals(context.projectId).toArray()
  const main = items.filter((item) => item.filePath).sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0))
  const picked = main.find((item) => item.itemType === 'main') || main[0]
  if (!picked?.filePath) throw new Error('当前项目没有 LaTeX 写作子项；请传 texPath（主 .tex 的绝对路径）')
  return `${picked.filePath}/main.tex`
}

const readText = (filePath: string) => window.api.fs.readText(filePath)

export async function runCitationIntegrityCheck(args: ToolArgs, context: ResearchWritingToolContext) {
  const mainTexPath = await resolveMainTexPath(args, context)
  const source = await loadLatexProject(mainTexPath, readText, toStringList(args.bibPaths))
  if (source.files.length === 0) {
    return { success: false, error: `读不到主 .tex：${mainTexPath}` }
  }
  const report = checkLatexProjectCitations(source)

  let mergedInto: string | null = null
  const findingsPath = String(args.findingsPath || '').trim()
  if (findingsPath) {
    const existingText = await readText(findingsPath).catch(() => '')
    let existing: unknown = {}
    if (existingText.trim()) {
      try {
        existing = JSON.parse(existingText)
      } catch {
        return { success: false, error: `findingsPath 不是合法 JSON：${findingsPath}` }
      }
    }
    const merged = mergeGengFindings(existing, toGengFindings(report.issues, 'cite'), 'cite')
    await window.api.file.write(findingsPath, JSON.stringify(merged, null, 2))
    mergedInto = findingsPath
  }

  const issueLimit = 200
  return {
    success: true,
    mainTexPath: source.mainPath,
    texFiles: source.files.map((file) => file.path),
    bibFiles: source.bibFiles.map((file) => file.path),
    missingFiles: source.missingFiles,
    summary: {
      citationCount: report.citationCount,
      citedKeyCount: report.citedKeyCount,
      bibEntryCount: report.bibEntryCount,
      usesNociteAll: report.usesNociteAll,
      undefinedKeys: report.undefinedKeys,
      unusedKeyCount: report.unusedKeys.length,
      issueCount: report.issues.length
    },
    issues: report.issues.slice(0, issueLimit),
    issuesTruncated: report.issues.length > issueLimit,
    verifyRecords: report.verifyRecords,
    mergedInto,
    nextStep:
      '这些是确定性的本地检查。文献是否真实存在、DOI 与标题/年份是否一致：把 verifyRecords 按每批 ≤50 条交给 citation-qa 的 citation_verify_bundle（工具可见时）在线核对；没有 DOI 的条目用 search_papers 按标题核对。核对结果只写"一致/不一致/查不到"，不要补造缺失信息。'
  }
}

export async function runExportResearchDocument(args: ToolArgs, context: ResearchWritingToolContext) {
  const kind = String(args.kind || '').trim()
  if (!isResearchDocumentKind(kind)) {
    return { success: false, error: `kind 必须是 ${RESEARCH_DOCUMENT_KINDS.join(' / ')}` }
  }
  const result = await exportResearchDocument({
    projectDataPath: context.projectDataPath,
    kind,
    title: typeof args.title === 'string' ? args.title : undefined,
    markdown: typeof args.markdown === 'string' ? args.markdown : undefined,
    htmlPath: typeof args.htmlPath === 'string' && args.htmlPath.trim() ? args.htmlPath.trim() : undefined,
    latex: typeof args.latex === 'string' && args.latex.trim() ? args.latex : undefined,
    formats: args.formats === undefined ? undefined : normalizeResearchDocumentFormats(args.formats, []),
    fileStem: typeof args.fileStem === 'string' ? args.fileStem : undefined
  })
  return result
}

// ---------------- 审稿意见回复 ----------------

const DOCUMENT_TEXT_LIMIT = 400_000

/** 读取 txt / md / docx / pdf 的纯文本（docx、pdf 走 office 工具的确定性文本抽取） */
export async function readDocumentText(filePath: string): Promise<{ text: string; truncated: boolean }> {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.docx') || lower.endsWith('.doc') || lower.endsWith('.pdf')) {
    const request = { filePath, maxChars: DOCUMENT_TEXT_LIMIT }
    const result = (await (lower.endsWith('.pdf')
      ? window.api.office.pdfRead(request)
      : window.api.office.docxRead(request))) as {
      success?: boolean
      error?: string
      preview?: { text?: string; truncated?: boolean }
    }
    if (result?.success === false) throw new Error(result.error || `读取失败：${filePath}`)
    return { text: String(result?.preview?.text || ''), truncated: Boolean(result?.preview?.truncated) }
  }
  return { text: await window.api.fs.readText(filePath), truncated: false }
}

function timestampStem(): string {
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export async function runSplitReviewerComments(args: ToolArgs, context: ResearchWritingToolContext) {
  const filePath = String(args.filePath || '').trim()
  let text = typeof args.text === 'string' ? args.text : ''
  let truncated = false
  if (!text.trim() && filePath) {
    const read = await readDocumentText(filePath)
    text = read.text
    truncated = read.truncated
  }
  if (!text.trim()) {
    return { success: false, error: '请提供审稿意见原文 text，或 txt/md/docx/pdf 文件的绝对路径 filePath' }
  }

  const split = splitReviewerComments(text)
  const outputDir = getResearchDocumentDir(context.projectDataPath, 'response_letter')
  const commentsPath = joinProjectPath(outputDir, `reviewer-comments-${timestampStem()}.json`)
  await window.api.file.mkdir(outputDir).catch(() => undefined)
  await window.api.file.write(
    commentsPath,
    JSON.stringify({ source: filePath || 'pasted text', createdAt: new Date().toISOString(), ...split }, null, 2)
  )

  const warnings = [...split.warnings]
  if (truncated) warnings.push(`原文超过 ${DOCUMENT_TEXT_LIMIT} 字，只拆分了前面部分。`)
  return {
    success: true,
    commentsPath,
    commentCount: split.comments.length,
    reviewers: split.sections.map((section) => ({
      reviewer: section.reviewer,
      reviewerIndex: section.reviewerIndex,
      commentCount: section.commentCount,
      intro: section.intro
    })),
    preamble: split.preamble,
    comments: split.comments,
    warnings,
    nextStep:
      '把拆分结果给用户核对（尤其是 warnings、preamble 与各审稿人的 intro 里是否还有需要回应的意见）；拆错时让用户指出，或把修正后的原文重新传入。之后起草每条回复，用 writing_export_response_letter 按 id 提交回复，意见原文由工具从 commentsPath 逐字填入。'
  }
}

function parseResponses(value: unknown): ResponseEntry[] {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const record = item as Record<string, unknown>
      const changes = Array.isArray(record.changes)
        ? (record.changes as Array<Record<string, unknown>>)
            .map((change) => ({
              location: String(change?.location || '').trim(),
              text: typeof change?.text === 'string' ? change.text : undefined
            }))
            .filter((change) => change.location)
        : []
      const status = String(record.status || '').trim()
      return {
        id: String(record.id || record.commentId || '').trim(),
        response: String(record.response || ''),
        changes,
        status: ['addressed', 'declined', 'needs_author', 'planned'].includes(status)
          ? (status as ResponseEntry['status'])
          : undefined
      }
    })
    .filter((entry) => entry.id)
}

export async function runExportResponseLetter(args: ToolArgs, context: ResearchWritingToolContext) {
  const commentsPath = String(args.commentsPath || '').trim()
  if (!commentsPath) return { success: false, error: 'commentsPath 不能为空（来自 writing_split_reviewer_comments）' }
  let split: ReviewerCommentSplit
  try {
    split = JSON.parse(await window.api.fs.readText(commentsPath)) as ReviewerCommentSplit
  } catch (error) {
    return { success: false, error: `读不到拆分结果：${error instanceof Error ? error.message : String(error)}` }
  }
  const responses = parseResponses(args.responses ?? args.responsesJson)
  const coverage = checkResponseCoverage(split.comments || [], responses)
  const allowMissing = args.allowMissing === true || args.allowMissing === 'true'
  if (!allowMissing && (coverage.missing.length || coverage.empty.length || coverage.unknown.length)) {
    return {
      success: false,
      error:
        '还有意见没有回复，或回复里有拆分结果中不存在的 id。补齐后再导出；确实要先导出草稿时传 allowMissing=true（缺的会标【待回复】）。',
      coverage
    }
  }

  const language = args.language === 'zh' ? 'zh' : 'en'
  const markdown = buildResponseLetterMarkdown({
    comments: split.comments || [],
    sections: split.sections,
    responses,
    title: typeof args.title === 'string' ? args.title : undefined,
    manuscriptTitle: typeof args.manuscriptTitle === 'string' ? args.manuscriptTitle : undefined,
    manuscriptId: typeof args.manuscriptId === 'string' ? args.manuscriptId : undefined,
    opening: typeof args.opening === 'string' ? args.opening : undefined,
    closing: typeof args.closing === 'string' ? args.closing : undefined,
    language
  })

  const exported = await exportResearchDocument({
    projectDataPath: context.projectDataPath,
    kind: 'response_letter',
    title: typeof args.title === 'string' && args.title.trim() ? args.title : undefined,
    markdown,
    formats: normalizeResearchDocumentFormats(args.formats, ['docx', 'tex', 'md']),
    fileStem: typeof args.fileStem === 'string' ? args.fileStem : undefined
  })

  let matrixPath: string | null = null
  if (args.saveMatrix !== false && args.saveMatrix !== 'false') {
    const byId = new Map(responses.map((entry) => [entry.id, entry]))
    const matrix = await saveRevisionMatrix({
      projectId: context.projectId,
      projectDataPath: context.projectDataPath,
      matrixId: typeof args.matrixId === 'string' && args.matrixId.trim() ? args.matrixId.trim() : undefined,
      title: typeof args.title === 'string' && args.title.trim() ? args.title : 'Response to reviewers',
      items: (split.comments || []).map((comment) => {
        const entry = byId.get(comment.id)
        const locations = (entry?.changes || []).map((change) => change.location).join('; ')
        return {
          commentId: comment.id,
          reviewer: comment.reviewer,
          comment: comment.text,
          actionPlan: entry?.response || '',
          changedLocation: locations || (entry ? 'no change' : ''),
          responseStatus: entry?.status || (entry?.response?.trim() ? 'addressed' : 'todo'),
          verificationStatus: 'not_checked'
        }
      })
    })
    matrixPath = matrix.path
  }

  return { ...exported, coverage, matrixPath }
}

// ---------------- 文献综述 ----------------

export async function runExportLibraryBibtex(args: ToolArgs, context: ResearchWritingToolContext) {
  const refIds = new Set(toStringList(args.refIds))
  const all = await db.references.where('projectId').equals(context.projectId).toArray()
  const selected = refIds.size ? all.filter((reference) => refIds.has(reference.id)) : all
  const unknownRefIds = [...refIds].filter((id) => !all.some((reference) => reference.id === id))
  if (selected.length === 0) {
    return { success: false, error: '文献库里没有可导出的文献（或 refIds 都不在本项目文献库中）', unknownRefIds }
  }

  let outputPath = String(args.outputPath || '').trim()
  if (!outputPath) {
    const texPath = await resolveMainTexPath(args, context).catch(() => '')
    const folder = texPath ? texPath.replace(/[\\/][^\\/]*$/, '') : ''
    outputPath = folder
      ? `${folder}/literature_review.bib`
      : joinProjectPath(getResearchDocumentDir(context.projectDataPath, 'literature_review'), 'literature_review.bib')
  }
  if (!/\.bib$/i.test(outputPath)) return { success: false, error: 'outputPath 必须是 .bib 文件' }

  const entries = buildLibraryBibtex(
    selected.map((reference) => ({
      id: reference.id,
      title: reference.title,
      authorsJson: reference.authorsJson,
      year: reference.year,
      venue: reference.venue,
      doi: reference.doi,
      sourceUrl: reference.sourceUrl,
      bibtex: reference.bibtex
    }))
  )
  await window.api.file.mkdir(outputPath.replace(/[\\/][^\\/]*$/, '')).catch(() => undefined)
  await window.api.file.write(outputPath, `${entries.map((entry) => entry.text).join('\n\n')}\n`)

  const byId = new Map(selected.map((reference) => [reference.id, reference]))
  return {
    success: true,
    bibPath: outputPath,
    count: entries.length,
    unknownRefIds,
    entries: entries.map((entry) => {
      const reference = byId.get(entry.refId)
      return {
        refId: entry.refId,
        key: entry.key,
        title: entry.title,
        year: entry.year,
        venue: reference?.venue || '',
        source: entry.source,
        hasFullText: Boolean(reference?.parsedMarkdownPath || reference?.parsedTextPath),
        hasAbstract: Boolean(String(reference?.abstract || '').trim())
      }
    }),
    nextStep:
      '综述里只能用这些 key 引用（\\cite{key}）。hasFullText=false 的文献只能依据摘要与元数据写，比较表里取不到的项填"未报告"。写完后用 writing_check_citation_integrity（texPath=综述 .tex，bibPaths=[bibPath]）确认没有未定义的引用。'
  }
}

// ---------------- 学位论文格式检查 ----------------

const FORMAT_RULES_FILENAME = 'format-rules.json'

function parseRulesObject(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  return undefined
}

export async function runFormatCheck(args: ToolArgs, context: ResearchWritingToolContext) {
  const profile = typeof args.profile === 'string' ? args.profile.trim() : ''
  if (profile && !BUILTIN_FORMAT_PROFILES[profile] && !args.rules && !args.rulesPath) {
    return {
      success: false,
      error: `未知的规则集：${profile}。内置：${Object.keys(BUILTIN_FORMAT_PROFILES).join(' / ')}；学校规则请用 rulesPath 或 rules 传入。`
    }
  }

  // 规则来源：rules 参数 > rulesPath > 项目 papers/format-rules.json > 内置 profile
  const projectRulesPath = joinProjectPath(context.projectDataPath, 'papers', FORMAT_RULES_FILENAME)
  let rulesSource = profile || '内置默认'
  let override: Record<string, unknown> | undefined
  try {
    override = parseRulesObject(args.rules)
    if (override) rulesSource = 'rules 参数'
    const rulesPath = String(args.rulesPath || '').trim()
    if (!override && rulesPath) {
      override = parseRulesObject(await window.api.fs.readText(rulesPath))
      rulesSource = rulesPath
    }
    if (!override && !profile) {
      const projectRules = await window.api.fs.readText(projectRulesPath).catch(() => '')
      if (projectRules.trim()) {
        override = parseRulesObject(projectRules)
        rulesSource = projectRulesPath
      }
    }
  } catch (error) {
    return { success: false, error: `规则 JSON 无法解析：${error instanceof Error ? error.message : String(error)}` }
  }
  const rules = resolveFormatRules(profile || undefined, override)

  let rulesFileWritten: string | null = null
  if (args.writeRulesTemplate === true || args.writeRulesTemplate === 'true') {
    const existing = await window.api.fs.readText(projectRulesPath).catch(() => '')
    // 已有学校规则文件时不覆盖
    if (!existing.trim()) {
      await window.api.file.write(projectRulesPath, `${JSON.stringify(rules, null, 2)}\n`)
      rulesFileWritten = projectRulesPath
    }
  }

  const docxPath = String(args.docxPath || '').trim()
  if (docxPath) {
    const { text, truncated } = await readDocumentText(docxPath)
    if (!text.trim()) return { success: false, error: `没有从 ${docxPath} 读到文本` }
    const report = checkPlainTextFormat(text, rules)
    return { success: true, target: docxPath, rulesSource, rulesFileWritten, truncated, ...report }
  }

  const mainTexPath = await resolveMainTexPath(args, context)
  const source = await loadLatexProject(mainTexPath, readText, toStringList(args.bibPaths))
  if (source.files.length === 0) return { success: false, error: `读不到主 .tex：${mainTexPath}` }
  const report = checkLatexFormat(source, rules)
  return {
    success: true,
    target: source.mainPath,
    texFiles: source.files.map((file) => file.path),
    rulesSource,
    rulesFileWritten,
    projectRulesPath,
    ...report
  }
}
