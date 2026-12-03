import { isTextFile } from '@renderer/utils/file'

import type { ProjectDocumentReadResult } from '../shared/projectDocumentStore'

export const WRITING_SUPPORTED_OPEN_TYPE_GROUPS = [
  { label: 'LaTeX/参考', extensions: ['.tex', '.bib', '.cls', '.sty'] },
  { label: '文本/笔记', extensions: ['.md', '.txt', '.csv'] },
  { label: '配置/标记', extensions: ['.json', '.yaml', '.yml', '.xml', '.html'] }
] as const

export const WRITING_SUPPORTED_PREVIEW_TYPE_DESCRIPTION = '预览：.pdf 可直接打开预览。'
export const WRITING_SUPPORTED_IMAGE_PREVIEW_TYPE_DESCRIPTION = '图片预览：.png .jpg .jpeg .gif .bmp .webp .svg。'
export const WRITING_SUPPORTED_OPEN_TYPE_NOTE = '以及其他可识别的纯文本文件。'
export const WRITING_UNSUPPORTED_OPEN_TYPE_NOTE =
  '.doc、.xlsx、.mat 等非纯文本文件暂不支持在写作编辑器中直接打开；.docx 会使用 DOCX 工作台打开。'

export function getWritingSupportedOpenTypeDescriptions(): string[] {
  return [
    ...WRITING_SUPPORTED_OPEN_TYPE_GROUPS.map((group) => `${group.label}：${group.extensions.join(' ')}`),
    WRITING_SUPPORTED_PREVIEW_TYPE_DESCRIPTION,
    WRITING_SUPPORTED_IMAGE_PREVIEW_TYPE_DESCRIPTION,
    WRITING_SUPPORTED_OPEN_TYPE_NOTE,
    WRITING_UNSUPPORTED_OPEN_TYPE_NOTE
  ]
}

export async function canOpenLocalWritingFile(
  filePath: string,
  detectTextFile: (path: string) => Promise<boolean> = isTextFile
): Promise<boolean> {
  try {
    return await detectTextFile(filePath)
  } catch {
    return false
  }
}

export async function readLocalWritingTextFile(
  filePath: string,
  readExternal: (path: string, detectEncoding?: boolean) => Promise<string> = (path, detectEncoding) =>
    window.api.file.readExternal(path, detectEncoding)
): Promise<string> {
  try {
    const fastContent = await readExternal(filePath, false)
    if (!fastContent.includes('\uFFFD')) {
      return fastContent
    }
  } catch {
    // fall through to encoding detection
  }

  return readExternal(filePath, true)
}

type WritingFileStat = {
  exists?: boolean
  isDirectory?: boolean
  mtimeMs?: number
  size?: number
}

const normalizeLineEndings = (value: string) => value.replace(/\r\n/g, '\n')

export async function readWritingTextDocument(
  filePath: string,
  readText: (path: string) => Promise<string> = readLocalWritingTextFile,
  statFile: (path: string) => Promise<WritingFileStat> = (path) => window.api.file.statExternal(path)
): Promise<ProjectDocumentReadResult> {
  const [content, stat] = await Promise.all([
    readText(filePath),
    statFile(filePath).catch((): WritingFileStat => ({ exists: false }))
  ])
  const mtimeMs = stat.exists && !stat.isDirectory ? stat.mtimeMs : undefined
  const size = stat.exists && !stat.isDirectory ? stat.size : undefined
  return {
    content: normalizeLineEndings(content),
    mtimeMs,
    size,
    version: mtimeMs || Date.now()
  }
}
