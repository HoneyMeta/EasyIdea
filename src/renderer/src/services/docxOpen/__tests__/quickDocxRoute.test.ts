import { describe, expect, it } from 'vitest'

import {
  buildQuickDocxRoute,
  decodeQuickDocxPath,
  encodeQuickDocxPath,
  getFileBaseName,
  getQuickDocxTabId,
  isQuickDocxTabId,
  parseQuickDocxRoute,
  parseQuickDocxTabId
} from '../quickDocxRoute'

const PATHS = [
  'C:\\Users\\张三\\Desktop\\毕业 论文（终稿）v2.docx',
  'D:\\a+b\\c%20d\\#1 report.docx',
  '\\\\server\\share\\团队\\周报.docx',
  '/Users/me/Documents/Thesis draft.docx'
]

describe('quick-docx route', () => {
  it('round-trips Windows, UNC and POSIX paths with spaces, CJK and URL-special characters', () => {
    for (const filePath of PATHS) {
      const segment = encodeQuickDocxPath(filePath)
      expect(segment).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(decodeQuickDocxPath(segment)).toBe(filePath)
      expect(parseQuickDocxRoute(buildQuickDocxRoute(filePath))).toBe(filePath)
      expect(parseQuickDocxTabId(getQuickDocxTabId(segment))).toBe(filePath)
    }
  })

  it('builds one pathname segment, so every file gets its own top tab', () => {
    const route = buildQuickDocxRoute(PATHS[0])
    expect(route.startsWith('/quick-docx/')).toBe(true)
    expect(route.split('/')).toHaveLength(3)
    expect(parseQuickDocxRoute(`${route}?from=explorer`)).toBe(PATHS[0])
  })

  it('rejects malformed input', () => {
    expect(decodeQuickDocxPath('')).toBeNull()
    expect(decodeQuickDocxPath('not base64!')).toBeNull()
    expect(decodeQuickDocxPath('_-_-')).toBeNull()
    expect(parseQuickDocxRoute('/quick-docx')).toBeNull()
    expect(parseQuickDocxRoute('/project/abc/writing')).toBeNull()
    expect(parseQuickDocxTabId('project:abc')).toBeNull()
  })

  it('recognizes its tab ids', () => {
    expect(isQuickDocxTabId(getQuickDocxTabId(encodeQuickDocxPath(PATHS[1])))).toBe(true)
    expect(isQuickDocxTabId('project:1')).toBe(false)
    expect(isQuickDocxTabId(undefined)).toBe(false)
  })

  it('takes the file name from either separator', () => {
    expect(getFileBaseName(PATHS[0])).toBe('毕业 论文（终稿）v2.docx')
    expect(getFileBaseName(PATHS[3])).toBe('Thesis draft.docx')
  })
})
