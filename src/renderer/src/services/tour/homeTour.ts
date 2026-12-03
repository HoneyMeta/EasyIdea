/**
 * Home Tour - 主页引导配置
 * 在用户登录完成或跳过登录后显示
 */
import { RESEARCH_CLAW_SHORTCUT_LABEL } from '@renderer/config/constant'
import type { DriveStep } from 'driver.js'
import type { TFunction } from 'i18next'

export function getHomeTourSteps(t: TFunction): DriveStep[] {
  return [
    {
      element: '[data-tour="settings-btn"]',
      popover: {
        title: t('tour.home.settings.title'),
        description: t('tour.home.settings.description'),
        side: 'right',
        align: 'center'
      }
    },
    {
      element: '[data-tour="home-quick-actions"]',
      popover: {
        title: t('tour.home.quickActions.title'),
        description: t('tour.home.quickActions.description'),
        side: 'bottom',
        align: 'start'
      }
    },
    {
      element: '[data-tour="researchclaw-guide"]',
      popover: {
        title: t('tour.home.researchClaw.title'),
        description: t('tour.home.researchClaw.description', { shortcut: RESEARCH_CLAW_SHORTCUT_LABEL }),
        side: 'bottom',
        align: 'start'
      }
    }
  ]
}
