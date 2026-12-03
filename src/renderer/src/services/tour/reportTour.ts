/**
 * Report Tour - 一秒汇报引导配置
 */
import type { DriveStep } from 'driver.js'

export function getReportTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="report-canvas"]',
      popover: {
        title: t('tour.report.canvas.title'),
        description: t('tour.report.canvas.description'),
        side: 'left',
        align: 'center'
      }
    },
    {
      element: '[data-tour="report-toolbar"]',
      popover: {
        title: t('tour.report.toolbar.title'),
        description: t('tour.report.toolbar.description'),
        side: 'bottom',
        align: 'center'
      }
    },
    {
      element: '[data-tour="report-cross-generate-btn"]',
      popover: {
        title: t('tour.report.crossGenerate.title'),
        description: t('tour.report.crossGenerate.description'),
        side: 'top',
        align: 'center'
      }
    }
  ]
}
