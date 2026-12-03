/**
 * Skills Tour - 技能模块引导配置
 */
import type { DriveStep } from 'driver.js'

export function getSkillsTourSteps(t: (key: string, defaultValue: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="skills-installed"]',
      popover: {
        title: t('tour.skills.installed.title', '已安装技能'),
        description: t(
          'tour.skills.installed.description',
          '技能是给 AI 的可复用"操作手册"，安装后各模块的 AI 助手都能调用。这里管理项目级与全局技能，可启用/停用并绑定到指定模块。'
        ),
        side: 'bottom',
        align: 'start'
      }
    },
    {
      element: '[data-tour="skills-market"]',
      popover: {
        title: t('tour.skills.market.title', '技能市场'),
        description: t(
          'tour.skills.market.description',
          '搜索并安装社区技能：点击安装后由 AI 完整装好（含依赖资源）。也可以从 GitHub 链接或本地上传自定义技能。'
        ),
        side: 'top',
        align: 'start'
      }
    }
  ]
}
