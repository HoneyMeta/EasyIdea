import { describe, expect, it } from 'vitest'

import { extractReleaseFeatures, normalizeReleaseNotesMarkdown } from '../updateReleaseNotes'

describe('utils/updateReleaseNotes', () => {
  it('extracts features from bilingual release notes without regex errors', () => {
    const releaseNotes = `<!--LANG:en-->
EasyIdea - New Release
- Faster startup
- Better Skills workflow
<!--LANG:zh-CN-->
EasyIdea - 新版本发布
- 启动更快
- Skills 工作流更顺手
<!--LANG:END-->`

    expect(() => extractReleaseFeatures(releaseNotes)).not.toThrow()
    expect(extractReleaseFeatures(releaseNotes)).toEqual([
      'Faster startup',
      'Better Skills workflow',
      '启动更快',
      'Skills 工作流更顺手'
    ])
  })

  it('filters generic section headings in English and Chinese', () => {
    const releaseNotes = `What’s New
New Features
- Faster startup
更新日志
- 启动更快`

    expect(extractReleaseFeatures(releaseNotes)).toEqual(['Faster startup', '启动更快'])
  })

  it('limits extracted features to six items', () => {
    const releaseNotes = ['- One', '- Two', '- Three', '- Four', '- Five', '- Six', '- Seven'].join('\n')

    expect(extractReleaseFeatures(releaseNotes)).toEqual(['One', 'Two', 'Three', 'Four', 'Five', 'Six'])
  })

  it('removes language markers from normalized markdown', () => {
    const releaseNotes = `<!--LANG:en-->
Hello
<!--LANG:zh-CN-->
你好
<!--LANG:END-->`

    expect(normalizeReleaseNotesMarkdown(releaseNotes)).toBe('Hello\n\n你好')
  })
})
