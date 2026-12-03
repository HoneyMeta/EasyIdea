import i18n from '@renderer/i18n'
import { describe, expect, it } from 'vitest'

import {
  getReportStyleDisplayDescription,
  getReportStyleDisplayName,
  getReportStylePreset,
  getReportStylePrompt,
  REPORT_DESIGN_BRIEF,
  REPORT_STYLE_PRESETS
} from '../reportStyles'

describe('report style guidance', () => {
  it('asks for designer judgement instead of fixed pixel rules', () => {
    const brief = REPORT_DESIGN_BRIEF.join('\n')
    expect(brief).toContain('学术演示设计师')
    expect(brief).toContain('emoji')
    // 旧版硬性规则（固定字号、固定边距、固定卡片圆角）不应再出现
    expect(brief).not.toMatch(/44px|56px|12–16px|≤20 字/)
  })

  it('keeps presets to palette identity only', () => {
    for (const preset of REPORT_STYLE_PRESETS) {
      expect(preset.visualRules.length).toBeLessThanOrEqual(2)
      expect(preset.prompt).toContain(preset.accentColor)
    }
  })

  it('includes the design brief in the style prompt', () => {
    const prompt = getReportStylePrompt('academic-blue')
    expect(prompt).toContain('## Design Brief')
    expect(prompt).toContain(REPORT_DESIGN_BRIEF[0])
    expect(prompt).toContain('## Editable PPTX Rules')
  })
})

describe('report style names in the UI', () => {
  it('names and describes every preset in the UI language', () => {
    const english = i18n.getFixedT('en-US')
    const chinese = i18n.getFixedT('zh-CN')
    expect(getReportStyleDisplayName(getReportStylePreset('academic-blue'), english)).toBe('Academic Blue')
    expect(getReportStyleDisplayName(getReportStylePreset('academic-blue'), chinese)).toBe('学术蓝')
    for (const preset of REPORT_STYLE_PRESETS) {
      expect(getReportStyleDisplayName(preset, english)).not.toMatch(/\p{Script=Han}/u)
      expect(getReportStyleDisplayDescription(preset, english)).not.toMatch(/\p{Script=Han}/u)
      expect(getReportStyleDisplayName(preset, chinese)).toBe(preset.name)
    }
  })
})
