import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const projectRoot = path.resolve(__dirname, '../../../../../')

const targetFiles = [
  'src/renderer/src/pages/project/shared/ModuleChatPanel.tsx',
  'src/renderer/src/windows/mini/home/ResearchClawMiniView.tsx',
  'src/renderer/src/services/ResearchClawSharedSession.ts',
  'src/renderer/src/types/easyidea.ts',
  'src/renderer/src/store/messageBlock.ts'
]

const mojibakeTokens = ['浼氳瘽', '鏂颁細璇', '鍙傝€冮」', '鏈紑濮', '鍏ㄦ墭绠', '璇峰厛', '闂', '娑堟伅']

describe('targeted mojibake scan', () => {
  it.each(targetFiles)('keeps %s free of common mojibake tokens', (relativePath) => {
    const source = fs.readFileSync(path.join(projectRoot, relativePath), 'utf8')

    expect(source).not.toContain('�')
    for (const token of mojibakeTokens) {
      expect(source).not.toContain(token)
    }
  })
})
