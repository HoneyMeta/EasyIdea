import { getFileExtension, isTextFile } from '@renderer/utils/file'
import { audioExts, documentExts, imageExts, videoExts } from '@shared/config/constant'

export const CODING_SUPPORTED_OPEN_TYPE_GROUPS = [
  { label: '代码', extensions: ['.py', '.js', '.ts', '.tsx', '.jsx', '.go', '.rs', '.java', '.c', '.cpp'] },
  { label: '配置/标记', extensions: ['.json', '.yaml', '.yml', '.toml', '.ini', '.xml', '.html', '.css', '.sh'] },
  { label: '文本/科研', extensions: ['.md', '.txt', '.csv', '.tex', '.bib'] }
] as const

export const CODING_SUPPORTED_IMAGE_PREVIEW_TYPE_NOTE = '图片预览：.png .jpg .jpeg .gif .bmp .webp .svg。'
export const CODING_SUPPORTED_OPEN_TYPE_NOTE = '以及其他可识别的纯文本文件。'
export const CODING_UNSUPPORTED_OPEN_TYPE_NOTE = '.mat 等二进制或科学数据文件暂不支持在一秒编程中直接打开。'

const CODING_BLOCKED_OPEN_EXTENSIONS = new Set([...imageExts, ...videoExts, ...audioExts, ...documentExts, '.mat'])

export function getCodingSupportedOpenTypeDescriptions(): string[] {
  return [
    ...CODING_SUPPORTED_OPEN_TYPE_GROUPS.map((group) => `${group.label}：${group.extensions.join(' ')}`),
    CODING_SUPPORTED_IMAGE_PREVIEW_TYPE_NOTE,
    CODING_SUPPORTED_OPEN_TYPE_NOTE,
    CODING_UNSUPPORTED_OPEN_TYPE_NOTE
  ]
}

export async function canOpenLocalCodingFile(
  filePath: string,
  detectTextFile: (path: string) => Promise<boolean> = isTextFile
): Promise<boolean> {
  try {
    const extension = getFileExtension(filePath)
    if (extension !== '.' && CODING_BLOCKED_OPEN_EXTENSIONS.has(extension)) {
      return false
    }

    return await detectTextFile(filePath)
  } catch {
    return false
  }
}
