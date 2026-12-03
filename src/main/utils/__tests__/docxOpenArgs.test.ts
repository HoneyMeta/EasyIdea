import { describe, expect, it } from 'vitest'

import {
  docxPathKey,
  extractDocxPathsFromArgv,
  isDocxCandidateName,
  leadingNonDocumentArgCount,
  MAX_DOCX_PATHS_PER_REQUEST
} from '../docxOpenArgs'

const WIN_EXE = 'C:\\Users\\张三\\AppData\\Local\\Programs\\EasyIdea\\EasyIdea.exe'

describe('isDocxCandidateName', () => {
  it('accepts .docx in any case', () => {
    expect(isDocxCandidateName('C:\\a\\论文.docx')).toBe(true)
    expect(isDocxCandidateName('/Users/me/Thesis.DOCX')).toBe(true)
  })

  it('rejects other Word formats, lock files and bare extensions', () => {
    expect(isDocxCandidateName('C:\\a\\old.doc')).toBe(false)
    expect(isDocxCandidateName('C:\\a\\macro.docm')).toBe(false)
    expect(isDocxCandidateName('C:\\a\\template.dotx')).toBe(false)
    expect(isDocxCandidateName('C:\\a\\~$论文.docx')).toBe(false)
    expect(isDocxCandidateName('/tmp/~$thesis.docx')).toBe(false)
    expect(isDocxCandidateName('C:\\a\\.docx')).toBe(false)
    expect(isDocxCandidateName('C:\\a\\notes.docx.bak')).toBe(false)
    expect(isDocxCandidateName('')).toBe(false)
  })
})

describe('extractDocxPathsFromArgv (Windows)', () => {
  const platform = 'win32' as const

  it('returns a path with spaces and Chinese characters from a packaged cold start', () => {
    const file = 'D:\\我的 文档\\毕业 论文（终稿）.docx'
    expect(extractDocxPathsFromArgv([WIN_EXE, file], { platform })).toEqual([file])
  })

  it('ignores Chromium switches that Electron inserts into second-instance argv', () => {
    const file = 'C:\\Users\\张三\\Desktop\\报告 v2.docx'
    const argv = [
      WIN_EXE,
      '--allow-file-access-from-files',
      '--original-process-start-time=13385123456789',
      '--updated',
      file
    ]
    expect(extractDocxPathsFromArgv(argv, { platform, cwd: 'C:\\Windows\\System32' })).toEqual([file])
  })

  it('skips the app path in development (`electron . file.docx`)', () => {
    const electron = 'C:\\repo\\node_modules\\electron\\dist\\electron.exe'
    const file = 'C:\\tmp\\样例.docx'
    const argv = [electron, '.', '--inspect=9229', file]
    expect(extractDocxPathsFromArgv(argv, { platform, skipLeading: leadingNonDocumentArgCount(true) })).toEqual([file])
    // a dev app path that looks like a document is never taken for one
    expect(
      extractDocxPathsFromArgv([electron, 'C:\\repo\\weird.docx'], {
        platform,
        skipLeading: leadingNonDocumentArgCount(true)
      })
    ).toEqual([])
  })

  it('leaves easyidea:// protocol URLs to the protocol client', () => {
    const file = 'C:\\docs\\a.docx'
    const argv = [WIN_EXE, 'easyidea://providers/api-keys?v=1&data=x.docx', file]
    expect(extractDocxPathsFromArgv(argv, { platform })).toEqual([file])
    expect(extractDocxPathsFromArgv([WIN_EXE, 'easyidea://open?file=b.docx'], { platform })).toEqual([])
  })

  it('resolves relative paths against the launcher working directory', () => {
    expect(extractDocxPathsFromArgv([WIN_EXE, '子目录\\草稿.docx'], { platform, cwd: 'E:\\工作 区' })).toEqual([
      'E:\\工作 区\\子目录\\草稿.docx'
    ])
    // without a cwd a relative path cannot be trusted
    expect(extractDocxPathsFromArgv([WIN_EXE, 'draft.docx'], { platform })).toEqual([])
  })

  it('strips stray wrapping quotes and normalizes separators', () => {
    expect(extractDocxPathsFromArgv([WIN_EXE, '"C:/My Files/论文.docx"'], { platform })).toEqual([
      'C:\\My Files\\论文.docx'
    ])
  })

  it('accepts file:// URLs', () => {
    expect(extractDocxPathsFromArgv([WIN_EXE, 'file:///C:/My%20Files/%E8%AE%BA%E6%96%87.docx'], { platform })).toEqual([
      'C:\\My Files\\论文.docx'
    ])
  })

  it('drops lock files, non-docx arguments and case-insensitive duplicates', () => {
    const argv = [
      WIN_EXE,
      'C:\\a\\~$论文.docx',
      'C:\\a\\论文.docx',
      'C:\\A\\论文.DOCX',
      'C:\\a\\old.doc',
      'C:\\a\\readme.txt'
    ]
    expect(extractDocxPathsFromArgv(argv, { platform })).toEqual(['C:\\a\\论文.docx'])
  })

  it('caps the number of documents per launch', () => {
    const files = Array.from({ length: MAX_DOCX_PATHS_PER_REQUEST + 5 }, (_, index) => `C:\\many\\${index}.docx`)
    expect(extractDocxPathsFromArgv([WIN_EXE, ...files], { platform })).toHaveLength(MAX_DOCX_PATHS_PER_REQUEST)
  })

  it('returns nothing for a plain launch', () => {
    expect(extractDocxPathsFromArgv([WIN_EXE], { platform })).toEqual([])
    expect(extractDocxPathsFromArgv([], { platform })).toEqual([])
  })
})

describe('extractDocxPathsFromArgv (POSIX)', () => {
  it('keeps case-distinct paths and resolves relative ones', () => {
    const argv = ['/Applications/EasyIdea.app/Contents/MacOS/EasyIdea', '/Users/me/A.docx', '/Users/me/a.docx']
    expect(extractDocxPathsFromArgv(argv, { platform: 'darwin' })).toEqual(['/Users/me/A.docx', '/Users/me/a.docx'])
    expect(
      extractDocxPathsFromArgv(['/opt/EasyIdea/easyidea', 'x/论文.docx'], { platform: 'linux', cwd: '/home/me' })
    ).toEqual(['/home/me/x/论文.docx'])
  })
})

describe('docxPathKey', () => {
  it('is case-insensitive on Windows only', () => {
    expect(docxPathKey('C:\\A\\B.docx', 'win32')).toBe(docxPathKey('c:/a/b.DOCX', 'win32'))
    expect(docxPathKey('/A/B.docx', 'linux')).not.toBe(docxPathKey('/a/b.docx', 'linux'))
  })
})
