import { describe, expect, it } from 'vitest'

import { toFileRenderUri } from '../AssetReferenceService'

function fileUriToPath(uri: string): string {
  return decodeURIComponent(new URL(uri).pathname).replace(/^\/([A-Za-z]:)/, '$1')
}

describe('toFileRenderUri', () => {
  it('escapes "#" and "?" so they are not parsed as a URL fragment or query', () => {
    const windowsPath = 'C:\\Users\\张三\\EasyIdea\\references\\pdfs\\ref-1\\C#语言 第3版?.pdf'

    const uri = toFileRenderUri(windowsPath)

    expect(uri.startsWith('file:///C:/Users/')).toBe(true)
    expect(uri).toContain('C%23')
    expect(uri).toContain('%3F.pdf')
    expect(new URL(uri).hash).toBe('')
    expect(new URL(uri).search).toBe('')
    expect(fileUriToPath(uri)).toBe(windowsPath.replace(/\\/g, '/'))
  })

  it('keeps spaces, percent signs and CJK characters round-trippable', () => {
    const posixPath = '/Users/li/论文 资料/50% done #2.pdf'

    const uri = toFileRenderUri(posixPath)

    expect(uri).toBe('file:///Users/li/%E8%AE%BA%E6%96%87%20%E8%B5%84%E6%96%99/50%25%20done%20%232.pdf')
    expect(fileUriToPath(uri)).toBe(posixPath)
  })

  it('passes through values that are already URLs', () => {
    expect(toFileRenderUri('file:///C:/data/a.pdf')).toBe('file:///C:/data/a.pdf')
    expect(toFileRenderUri('https://example.com/a.pdf?x=1#p2')).toBe('https://example.com/a.pdf?x=1#p2')
    expect(toFileRenderUri('  ')).toBe('')
  })
})
