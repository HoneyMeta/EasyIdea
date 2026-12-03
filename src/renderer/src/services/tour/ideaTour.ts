/**
 * Idea Tour - 一秒灵感引导配置
 * 介绍 AI 操作模式与主支路（模块导航、存档等共用内容见 projectIntroTour）
 */
import type { DriveStep } from 'driver.js'

export function getIdeaTourSteps(t: (key: string, defaultValue: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="idea-mode-panel"]',
      popover: {
        title: t('tour.idea.modePanel.title', 'AI 操作模式'),
        description: t(
          'tour.idea.modePanel.description',
          '先选中一个节点，再在这里选 AI 操作：生成子节点、发散思路、拆解问题、整理导图、修改节点，或选文献生成导图、提取核心文献。选好后点执行按钮即可。'
        ),
        side: 'left',
        align: 'start'
      }
    },
    {
      element: '[data-tour="idea-main-branch"]',
      popover: {
        title: t('tour.idea.mainBranch.title', '主支路设置'),
        description: t(
          'tour.idea.mainBranch.description',
          '选中关键节点后，点击这个星标即可设为主支路。后续其他模块的一秒生成会优先参考主支路内容，建议先把核心研究路径标出来。'
        ),
        side: 'bottom',
        align: 'center'
      }
    }
  ]
}
