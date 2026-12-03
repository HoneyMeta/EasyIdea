/**
 * Authors Tour - 作者模块引导配置
 */
import type { DriveStep } from 'driver.js'

export function getAuthorsTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="authors-table"]',
      popover: {
        title: t('tour.authors.table.title'),
        description: t('tour.authors.table.description'),
        side: 'top',
        align: 'center'
      }
    }
  ]
}
