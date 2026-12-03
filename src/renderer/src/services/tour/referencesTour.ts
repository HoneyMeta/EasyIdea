/**
 * References Tour - 参考文献引导配置
 */
import type { DriveStep } from 'driver.js'

export function getReferencesTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="references-import-btn"]',
      popover: {
        title: t('tour.references.importBtn.title'),
        description: t('tour.references.importBtn.description'),
        side: 'bottom',
        align: 'start'
      }
    },
    {
      element: '[data-tour="references-list"]',
      popover: {
        title: t('tour.references.list.title'),
        description: t('tour.references.list.description'),
        side: 'right',
        align: 'start'
      }
    }
  ]
}
