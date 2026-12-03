/**
 * 把研究流程产出的文档（投稿前自查、审稿回复信、模拟审稿、文献综述、格式检查）
 * 确定性地写到项目 papers/ 下的固定子文件夹，可同时导出 .md / .docx / .tex / .pdf。
 * 不调用 AI：内容由会话里的模型写好后传进来。
 */
import { loggerService } from '@logger'
import { markdownToDocxBlocks } from '@shared/researchWriting/markdownToDocx'
import { markdownToLatexDocument } from '@shared/researchWriting/markdownToLatex'
import MarkdownIt from 'markdown-it'

const logger = loggerService.withContext('ResearchDocumentExportService')

export type ResearchDocumentKind =
  | 'presubmission_check'
  | 'response_letter'
  | 'mock_review'
  | 'literature_review'
  | 'format_check'

export type ResearchDocumentFormat = 'md' | 'docx' | 'tex' | 'pdf'

/** 子文件夹名不能以写作子项类型（main/response/cover_letter…）开头，否则会被一秒写作当成新的写作子项 */
export const RESEARCH_DOCUMENT_FOLDERS: Record<ResearchDocumentKind, string> = {
  presubmission_check: 'presubmission-check',
  response_letter: 'review-response',
  mock_review: 'mock-review',
  literature_review: 'literature-review',
  format_check: 'format-check'
}

const DEFAULT_TITLES: Record<ResearchDocumentKind, string> = {
  presubmission_check: '投稿前自查报告',
  response_letter: 'Response to Reviewers',
  mock_review: '模拟审稿报告',
  literature_review: '文献综述',
  format_check: '格式检查报告'
}

export const RESEARCH_DOCUMENT_KINDS = Object.keys(RESEARCH_DOCUMENT_FOLDERS) as ResearchDocumentKind[]

export function isResearchDocumentKind(value: unknown): value is ResearchDocumentKind {
  return typeof value === 'string' && value in RESEARCH_DOCUMENT_FOLDERS
}

function getPathSeparator(filePath: string): string {
  return filePath.includes('\\') ? '\\' : '/'
}

export function joinProjectPath(basePath: string, ...segments: string[]): string {
  const sep = getPathSeparator(basePath)
  const normalizedBase = String(basePath || '').replace(/[\\/]+$/, '')
  const normalizedSegments = segments
    .map((segment) =>
      String(segment || '')
        .replace(/[\\/]+/g, sep)
        .replace(/^[/\\]+|[/\\]+$/g, '')
    )
    .filter(Boolean)
  return normalizedSegments.length ? `${normalizedBase}${sep}${normalizedSegments.join(sep)}` : normalizedBase
}

export function getResearchDocumentDir(projectDataPath: string, kind: ResearchDocumentKind): string {
  return joinProjectPath(projectDataPath, 'papers', RESEARCH_DOCUMENT_FOLDERS[kind])
}

function formatTimestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`
}

export function sanitizeFileStem(value: string): string {
  return (
    String(value || '')
      .replace(/[\\/:*?"<>|\r\n\t]+/g, '-')
      .replace(/\s+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 80) || 'document'
  )
}

const markdownRenderer = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false })

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function buildResearchDocumentHtml(markdown: string, title: string): string {
  const body = markdownRenderer.render(String(markdown || ''))
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "SimSun", sans-serif; font-size: 10.5pt; line-height: 1.6; color: #111; }
  h1 { font-size: 18pt; margin: 0 0 12pt; }
  h2 { font-size: 14pt; margin: 16pt 0 8pt; border-bottom: 1px solid #999; padding-bottom: 2pt; }
  h3 { font-size: 12pt; margin: 12pt 0 6pt; }
  blockquote { margin: 6pt 0 6pt 0; padding: 4pt 10pt; border-left: 3px solid #888; background: #f4f4f4; font-style: italic; }
  table { border-collapse: collapse; width: 100%; margin: 8pt 0; font-size: 9pt; }
  th, td { border: 1px solid #999; padding: 3pt 5pt; vertical-align: top; text-align: left; }
  th { background: #eee; }
  code { font-family: Consolas, monospace; font-size: 9pt; }
  pre { white-space: pre-wrap; background: #f6f6f6; padding: 6pt; }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${body}
</body>
</html>`
}

export interface ExportResearchDocumentRequest {
  projectDataPath: string
  kind: ResearchDocumentKind
  title?: string
  markdown?: string
  /** 已有的 HTML 报告（如 geng_check.py 在缺 reportlab 时降级生成的 report.html），只转 PDF */
  htmlPath?: string
  formats?: ResearchDocumentFormat[]
  fileStem?: string
  /** 可选：已写好的 LaTeX 全文，优先于从 Markdown 转换 */
  latex?: string
}

export interface ExportResearchDocumentResult {
  success: boolean
  outputDir: string
  files: Partial<Record<ResearchDocumentFormat, string>>
  errors: Array<{ format: ResearchDocumentFormat; error: string }>
}

export function normalizeResearchDocumentFormats(value: unknown, fallback: ResearchDocumentFormat[]) {
  const list = Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? value.split(/[,\s]+/) : []
  const formats = list
    .map((item) => String(item).trim().toLowerCase().replace(/^\./, ''))
    .filter((item): item is ResearchDocumentFormat => ['md', 'docx', 'tex', 'pdf'].includes(item))
  return formats.length ? [...new Set(formats)] : fallback
}

export async function exportResearchDocument(
  request: ExportResearchDocumentRequest
): Promise<ExportResearchDocumentResult> {
  if (!request.projectDataPath) throw new Error('projectDataPath is required')
  const title = String(request.title || '').trim() || DEFAULT_TITLES[request.kind]
  const outputDir = getResearchDocumentDir(request.projectDataPath, request.kind)
  const stem = sanitizeFileStem(request.fileStem || `${title}-${formatTimestamp()}`)
  const markdown = String(request.markdown || '')
  const files: ExportResearchDocumentResult['files'] = {}
  const errors: ExportResearchDocumentResult['errors'] = []

  let sourceHtml = ''
  if (request.htmlPath) {
    sourceHtml = await window.api.fs.readText(request.htmlPath)
  }
  if (!markdown.trim() && !sourceHtml.trim()) {
    throw new Error('markdown 或 htmlPath 至少提供一个')
  }

  const formats = normalizeResearchDocumentFormats(
    request.formats,
    sourceHtml && !markdown.trim() ? ['pdf'] : ['md', 'docx', 'pdf']
  )
  await window.api.file.mkdir(outputDir).catch(() => undefined)
  // 正文若自带一级标题，导出 docx/tex/pdf 时去掉（标题由 title 统一生成）
  const hasOwnH1 = /^#\s/.test(markdown.trimStart())
  const body = hasOwnH1 ? markdown.trimStart().replace(/^#\s+.*(\n+|$)/, '') : markdown

  for (const format of formats) {
    const outputPath = joinProjectPath(outputDir, `${stem}.${format}`)
    try {
      if (format === 'md') {
        if (!markdown.trim()) throw new Error('没有 Markdown 内容')
        await window.api.file.write(outputPath, hasOwnH1 ? markdown : `# ${title}\n\n${markdown}`)
      } else if (format === 'tex') {
        if (!markdown.trim() && !request.latex) throw new Error('没有 Markdown 或 LaTeX 内容')
        await window.api.file.write(outputPath, request.latex || markdownToLatexDocument(body, title))
      } else if (format === 'docx') {
        if (!markdown.trim()) throw new Error('没有 Markdown 内容')
        const result = (await window.api.office.docxCreate({
          outputPath,
          title,
          blocks: markdownToDocxBlocks(body)
        })) as { success?: boolean; error?: string }
        if (result && result.success === false) throw new Error(result.error || 'DOCX 生成失败')
      } else if (format === 'pdf') {
        const html = sourceHtml || buildResearchDocumentHtml(body, title)
        await window.api.webview.printHTMLToPDF({ html, outputPath, pageSize: 'A4' })
      }
      files[format] = outputPath
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push({ format, error: message })
      logger.warn('Research document export failed', { kind: request.kind, format, error: message })
    }
  }

  return { success: Object.keys(files).length > 0, outputDir, files, errors }
}
