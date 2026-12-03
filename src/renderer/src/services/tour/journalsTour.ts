/**
 * Journals Tour - 期刊模块引导配置
 */
import type { DriveStep } from 'driver.js'

export function getJournalsTourSteps(t: (key: string, defaultValue: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="journals-main"]',
      popover: {
        title: t('tour.journals.library.title', '期刊库'),
        description: t(
          'tour.journals.library.description',
          '按学科、分区、影响因子等条件检索期刊，点击期刊可查看详情、官网与投稿要求；常用期刊可收藏，方便反复比较。'
        ),
        side: 'right',
        align: 'center'
      }
    },
    {
      element: '[data-tour="journals-smart-match"]',
      popover: {
        title: t('tour.journals.smartMatch.title', '智能匹配'),
        description: t(
          'tour.journals.smartMatch.description',
          '让 AI 阅读你的论文与项目内容，自动推荐适合投稿的期刊，并给出推荐理由、投稿难度与依据，结果会同步到左侧列表。'
        ),
        side: 'bottom',
        align: 'center'
      }
    }
  ]
}
