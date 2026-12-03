/**
 * Settings Tour - 设置页引导配置
 * 指引用户如何获取和配置 API Key
 */
import type { DriveStep } from 'driver.js'

export function getSettingsTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="provider-list"]',
      popover: {
        title: t('tour.settings.providerList.title'),
        description: t('tour.settings.providerList.description'),
        side: 'right',
        align: 'start'
      }
    },
    {
      element: '[data-tour="api-key-input"]',
      popover: {
        title: t('tour.settings.apiKeyInput.title'),
        description: t('tour.settings.apiKeyInput.description'),
        side: 'bottom',
        align: 'start'
      }
    }
  ]
}
