/**
 * DataHub Tour - 图表模块引导配置
 */
import type { DriveStep } from 'driver.js'

export function getDatahubTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="datahub-list"]',
      popover: {
        title: t('tour.datahub.list.title'),
        description: t('tour.datahub.list.description'),
        side: 'right',
        align: 'start'
      }
    }
  ]
}

export function getDatahubEditorTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="datahub-editor-mode"]',
      popover: {
        title: t('tour.datahubEditor.mode.title'),
        description: t('tour.datahubEditor.mode.description'),
        side: 'bottom',
        align: 'start'
      }
    },
    {
      element: '[data-tour="datahub-version-history"]',
      popover: {
        title: t('tour.datahubEditor.versions.title'),
        description: t('tour.datahubEditor.versions.description'),
        side: 'top',
        align: 'start'
      }
    }
  ]
}
