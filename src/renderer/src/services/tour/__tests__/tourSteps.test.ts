/** Tour steps that used to be written in Chinese in the code and showed so in the English UI. */
import { RESEARCH_CLAW_SHORTCUT_LABEL } from '@renderer/config/constant'
import i18n from '@renderer/i18n'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { getHomeTourSteps } from '../homeTour'
import { getResearchClawMiniTourSteps } from '../researchClawMiniTour'

const CJK = /[一-鿿]/
const texts = (steps: ReturnType<typeof getHomeTourSteps>) =>
  steps.flatMap((step) => [step.popover?.title ?? '', step.popover?.description ?? ''])

describe('tour steps in the English UI', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en-US')
  })
  afterAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  it('has no Chinese text in the home tour, and names the ResearchClaw shortcut', () => {
    const steps = getHomeTourSteps(i18n.t)
    for (const text of texts(steps)) expect(text).not.toMatch(CJK)
    expect(steps[2].popover?.title).toBe('ResearchClaw')
    expect(steps[2].popover?.description).toContain(RESEARCH_CLAW_SHORTCUT_LABEL)
  })

  it('has no Chinese text in the ResearchClaw window tour', () => {
    const steps = getResearchClawMiniTourSteps(i18n.t)
    for (const text of texts(steps)) expect(text).not.toMatch(CJK)
    expect(steps[0].popover?.description).toContain(RESEARCH_CLAW_SHORTCUT_LABEL)
  })
})

describe('tour steps in the Chinese UI', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  it('keeps the Chinese wording of the ResearchClaw step', () => {
    const steps = getHomeTourSteps(i18n.t)
    expect(steps[2].popover?.title).toBe('科研Claw')
    expect(steps[2].popover?.description).toBe(
      `按 ${RESEARCH_CLAW_SHORTCUT_LABEL} 或点击悬浮球，都可以随时唤起科研Claw。它是一个纯对话科研助手，能直接帮你建项目、查文献、推进灵感图、图表、代码和写作。`
    )
  })
})
