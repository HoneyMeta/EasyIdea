/**
 * Project Intro Tour - 项目模块共用的开场引导
 * 首次进入任一项目模块时，排在该模块自身引导之前展示一次：模块导航、模块 AI 助手、存档
 */
import type { DriveStep } from 'driver.js'

export function getProjectIntroTourSteps(t: (key: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="project-module-nav"]',
      popover: {
        title: t('tour.projectIntro.moduleNav.title'),
        description: t('tour.projectIntro.moduleNav.description'),
        side: 'right',
        align: 'center'
      }
    },
    {
      // 各模块共用 ModuleChatPanel，按可见的那一个定位
      element: '[data-module-chat-collapsed]',
      popover: {
        title: t('tour.projectIntro.aiChat.title'),
        description: t('tour.projectIntro.aiChat.description'),
        side: 'left',
        align: 'start'
      }
    },
    {
      element: '[data-tour="project-archive-btn"]',
      popover: {
        title: t('tour.projectIntro.archiveBtn.title'),
        description: t('tour.projectIntro.archiveBtn.description'),
        side: 'bottom',
        align: 'end'
      }
    }
  ]
}
