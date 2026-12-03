import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

vi.mock('../ScopedSkillService', () => ({
  ScopedSkillService: {
    createLocal: vi.fn(),
    readContent: vi.fn(),
    uninstall: vi.fn()
  }
}))

vi.mock('../SkillBindingService', () => ({
  SkillBindingService: {
    getBinding: vi.fn(),
    remove: vi.fn(),
    upsert: vi.fn()
  }
}))

vi.mock('../referenceReaderPrompts', () => ({
  buildReferenceReaderJobSkillBody: () => '# Reference Reader Job'
}))

import { BuiltInSkillService } from '../BuiltInSkillService'

const repoRoot = path.resolve(__dirname, '../../../../..')
const skillsRoot = path.join(repoRoot, 'resources/builtin-skills')
const EASYIDEA_COPYRIGHT = 'Copyright (c) 2026 HoneyMeta (EasyIdea)'
const EASYIDEA_SPDX = 'SPDX-License-Identifier: AGPL-3.0-only'
const EASYIDEA_SKILL_FOLDERS = ['doc-coauthoring', 'docx-workbench-live', 'pdf', 'pptx', 'xlsx']

const skillFolders = fs
  .readdirSync(skillsRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== 'LICENSES')
  .map((entry) => entry.name)
  .sort()

const readSkillFile = (...parts: string[]) =>
  fs.readFileSync(path.join(skillsRoot, ...parts), 'utf8').replace(/\r\n/g, '\n')

describe('built-in skill licensing', () => {
  it.each(skillFolders)('%s ships a LICENSE.txt and is listed in THIRD_PARTY_NOTICES.md', (folder) => {
    expect(fs.existsSync(path.join(skillsRoot, folder, 'LICENSE.txt'))).toBe(true)
    expect(readSkillFile('THIRD_PARTY_NOTICES.md')).toContain(`\`${folder}\``)
  })

  it('ships doc-coauthoring as an EasyIdea-authored skill whose SKILL.md matches its registration', () => {
    const definition = BuiltInSkillService.listDefinitions().find(
      (candidate) => candidate.filename === 'doc-coauthoring'
    )
    expect(definition?.resourceDir).toBe('doc-coauthoring')
    expect(definition?.useResourceSkillMd).toBe(true)
    expect(definition?.description).not.toMatch(/Anthropic|官方/)
    expect(definition?.name).not.toContain('官方')

    expect(fs.readdirSync(path.join(skillsRoot, 'doc-coauthoring')).sort()).toEqual([
      'LICENSE.txt',
      'SKILL.md',
      'templates.md'
    ])
    expect(readSkillFile('doc-coauthoring', 'LICENSE.txt')).toContain(EASYIDEA_COPYRIGHT)
    expect(readSkillFile('doc-coauthoring', 'LICENSE.txt')).toContain(EASYIDEA_SPDX)
    for (const file of ['SKILL.md', 'templates.md']) {
      expect(readSkillFile('doc-coauthoring', file), file).not.toMatch(/Anthropic|Claude/)
    }

    const skillMd = readSkillFile('doc-coauthoring', 'SKILL.md')
    const frontmatter = skillMd.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
    expect(frontmatter).toContain(`name: ${JSON.stringify(definition?.name)}`)
    expect(frontmatter).toContain(`description: ${JSON.stringify(definition?.description)}`)
    expect(skillMd).toContain('`templates.md`')
    // the co-authoring loop: task card, outline, section drafting, reader test, delivery
    for (const step of ['任务卡', '提纲', '逐节起草', '读者测试', '不编造']) {
      expect(skillMd, step).toContain(step)
    }
  })

  it.each(EASYIDEA_SKILL_FOLDERS)('licenses the EasyIdea-authored %s skill under AGPL-3.0-only', (folder) => {
    const license = readSkillFile(folder, 'LICENSE.txt')
    expect(license).toContain(EASYIDEA_COPYRIGHT)
    expect(license).toContain(EASYIDEA_SPDX)
    expect(license).toContain('GNU Affero General Public License')
    expect(license).not.toMatch(/All rights reserved|only together with EasyIdea|No other\s+licence/)
    const frontmatter = readSkillFile(folder, 'SKILL.md').match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
    expect(frontmatter).toMatch(/^license: "AGPL-3\.0-only/m)
    const row = readSkillFile('THIRD_PARTY_NOTICES.md')
      .split('\n')
      .find((line) => line.startsWith(`| \`${folder}\` |`))
    expect(row).toContain('AGPL-3.0-only')
    expect(row).not.toContain('proprietary')
  })

  it('gives every bundled font family its SIL OFL license file', () => {
    const fontDir = path.join(skillsRoot, 'canvas-design', 'canvas-fonts')
    const families = new Set(
      fs
        .readdirSync(fontDir)
        .filter((name) => name.endsWith('.ttf'))
        .map((name) => name.replace(/-[A-Za-z]+\.ttf$/, ''))
    )
    expect(families.size).toBeGreaterThan(20)
    for (const family of families) {
      const license = readSkillFile('canvas-design', 'canvas-fonts', `${family}-OFL.txt`)
      expect(license, family).toContain('SIL OPEN FONT LICENSE Version 1.1')
      expect(license.split('\n')[0], family).toMatch(/^Copyright/)
    }
    expect(readSkillFile('canvas-design', 'canvas-fonts', 'IBMPlexSerif-OFL.txt')).toMatch(
      /^Copyright © 2017 IBM Corp\. with Reserved Font Name "Plex"/
    )
    expect(readSkillFile('canvas-design', 'canvas-fonts', 'InstrumentSerif-OFL.txt')).toMatch(
      /^Copyright 2022 The Instrument Serif Project Authors \(https:\/\/github\.com\/Instrument\/instrument-serif\)/
    )
  })

  it('records the shadcn/ui MIT notice and no longer lists doc-coauthoring as Apache-2.0', () => {
    const mit = readSkillFile('LICENSES', 'shadcn-ui-MIT.txt')
    expect(mit).toContain('MIT License')
    expect(mit).toContain('Copyright (c) 2023 shadcn')
    const notices = readSkillFile('THIRD_PARTY_NOTICES.md')
    expect(notices).toContain('LICENSES/shadcn-ui-MIT.txt')
    const apacheRows = notices.split('\n').filter((line) => line.startsWith('|') && line.includes('Apache-2.0'))
    expect(apacheRows.some((line) => line.includes('`doc-coauthoring`'))).toBe(false)
  })
})
