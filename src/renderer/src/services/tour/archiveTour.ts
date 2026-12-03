/**
 * Archive Tour - 存档（项目版本管理）引导配置
 * 首次打开右上角"存档"面板时显示
 */
import type { DriveStep } from 'driver.js'

export function getArchiveTourSteps(t: (key: string, defaultValue: string) => string): DriveStep[] {
  return [
    {
      element: '[data-tour="git-version-tree"]',
      popover: {
        title: t('tour.archive.versionTree.title', '版本树'),
        description: t(
          'tour.archive.versionTree.description',
          '每张卡片是一次存档（AI 完成任务后也会自动存档）。点击卡片可查看该版本的更改、与当前状态对比，或一键恢复到那个版本——改坏了随时能回去。'
        ),
        side: 'right',
        align: 'center'
      }
    },
    {
      element: '[data-tour="git-tab-header"]',
      popover: {
        title: t('tour.archive.tabs.title', '两种视图'),
        description: t(
          'tour.archive.tabs.description',
          '"版本树"面向日常使用，极简直观；"保存存档"是专业视图：逐个查看和勾选文件更改、填写说明手动存档，还提供分支切换与远程推送/拉取。'
        ),
        side: 'bottom',
        align: 'start'
      }
    },
    {
      popover: {
        title: t('tour.archive.entry.title', '随时可用'),
        description: t(
          'tour.archive.entry.description',
          '顶部"存档"按钮上的圆点表示当前有未存档的更改；点按钮即可打开本面板，右上角的全屏按钮可进入完整版本关系图体验。'
        ),
        side: 'over',
        align: 'center'
      }
    }
  ]
}
