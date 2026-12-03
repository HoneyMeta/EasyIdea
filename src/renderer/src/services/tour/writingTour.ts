/**
 * Writing Tour - 一秒写作引导配置
 */
import type { DriveStep } from 'driver.js'

export function getWritingTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="writing-editor"]',
      popover: {
        title: t('tour.writing.editor.title'),
        description: t('tour.writing.editor.description'),
        side: 'left',
        align: 'center'
      }
    },
    {
      element: '[data-tour="writing-cross-generate-btn"]',
      popover: {
        title: t('tour.writing.crossGenerate.title'),
        description: t('tour.writing.crossGenerate.description'),
        side: 'top',
        align: 'center'
      }
    }
  ]
}
