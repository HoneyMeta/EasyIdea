/**
 * ResearchClaw Mini Tour - 科研Claw 小窗引导配置
 */
import { RESEARCH_CLAW_SHORTCUT_LABEL } from '@renderer/config/constant'
import type { DriveStep } from 'driver.js'
import type { TFunction } from 'i18next'

export function getResearchClawMiniTourSteps(t: TFunction): DriveStep[] {
  return [
    {
      popover: {
        title: t('tour.researchclawMini.welcome.title', '科研Claw'),
        description:
          t(
            'tour.researchclawMini.welcome.description',
            '这是随叫随到的纯对话科研助手：可以直接建项目、查文献、推进灵感图、图表、代码和写作。'
          ) + t('tour.researchclawMini.welcome.shortcut', { shortcut: RESEARCH_CLAW_SHORTCUT_LABEL }),
        side: 'over',
        align: 'center'
      }
    },
    {
      element: '[data-tour="researchclaw-mini-stay-bar"]',
      popover: {
        title: t('tour.researchclawMini.stayBar.title', '上下文范围'),
        description: t(
          'tour.researchclawMini.stayBar.description',
          '"当前停留"会自动跟随你在主窗口正打开的项目和页面，AI 直接围绕它工作；"全局"不绑定任何项目；"系统"用于系统级操作。右侧还有导出会话与会话设置。'
        ),
        side: 'bottom',
        align: 'center'
      }
    },
    {
      element: '[data-tour="researchclaw-mini-sidebar"]',
      popover: {
        title: t('tour.researchclawMini.sidebar.title', '会话列表'),
        description: t(
          'tour.researchclawMini.sidebar.description',
          '会话按项目分组，每组行内可新建或导入会话；会话行上可重命名、置顶、归档（归档后可在主窗口设置的"已归档会话"中查看、还原）。'
        ),
        side: 'bottom',
        align: 'start'
      }
    },
    {
      element: '[data-tour="researchclaw-mini-composer"]',
      popover: {
        title: t('tour.researchclawMini.composer.title', '输入区'),
        description: t(
          'tour.researchclawMini.composer.description',
          '底部可切换直聊/计划/全流程模式；输入 / 可引用项目内容与技能，支持附件与 AI 生图。发出后 AI 会实际动手：建项目、改文件、推进各模块。'
        ),
        side: 'top',
        align: 'center'
      }
    }
  ]
}
