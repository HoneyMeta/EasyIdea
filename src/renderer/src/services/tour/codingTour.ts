/**
 * Coding Tour - 一秒编程引导配置
 */
import type { DriveStep } from 'driver.js'

export function getCodingTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="coding-editor"]',
      popover: {
        title: t('tour.coding.editor.title'),
        description: t('tour.coding.editor.description'),
        side: 'left',
        align: 'center'
      }
    },
    {
      element: '[data-tour="coding-cross-generate-btn"]',
      popover: {
        title: t('tour.coding.crossGenerate.title'),
        description: t('tour.coding.crossGenerate.description'),
        side: 'top',
        align: 'center'
      }
    }
  ]
}
