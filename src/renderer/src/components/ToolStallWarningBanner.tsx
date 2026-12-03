/**
 * ToolStallWarningBanner - 工具调用疑似卡死的警示条。
 * 显示无响应时长，提供"跳过这一步" / "中断并让AI重试" / "继续等待"三个动作。
 * 跳过只结束卡住的那一次 EasyIdea 工具调用，AI 收到"用户跳过"后接着往下做，本轮对话不中断。
 */
import type { ToolStallState } from '@renderer/hooks/useToolStallWarning'
import { skipStuckDomainTool } from '@renderer/services/domainToolExecutionGuard'
import { Button } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type Props = {
  stall: ToolStallState
  onInterrupt: () => void
  onSnooze: () => void
  interrupting?: boolean
  /** 当前对话的会话键，用来找到卡住的那次工具调用 */
  surfaceSessionKey?: string
}

const ToolStallWarningBanner: FC<Props> = ({ stall, onInterrupt, onSnooze, interrupting, surfaceSessionKey }) => {
  const { t } = useTranslation()
  const silentMinutes = Math.max(1, Math.floor(stall.silentMs / 60_000))
  const [skipping, setSkipping] = useState(false)

  const handleSkip = async () => {
    setSkipping(true)
    try {
      const skipped = await skipStuckDomainTool({ surfaceSessionKey, toolName: stall.toolName })
      if (skipped) {
        window.toast?.success(t('chat.tool_stall.skip_done', '已跳过这一步，AI 会接着往下做'))
        onSnooze()
      } else {
        window.toast?.warning(t('chat.tool_stall.skip_unavailable', '这一步无法单独跳过，可以点“中断并让AI重试”'))
      }
    } finally {
      setSkipping(false)
    }
  }

  return (
    <Banner data-testid="tool-stall-warning">
      <BannerText>
        {t('chat.tool_stall.message', {
          tool: stall.toolName,
          minutes: silentMinutes,
          defaultValue:
            '工具调用 {{tool}} 已约 {{minutes}} 分钟无响应，可能已卡住。长任务（如仿真/编译）属正常，可继续等待。'
        })}
      </BannerText>
      <BannerActions>
        <Button size="small" loading={skipping} onClick={() => void handleSkip()}>
          {t('chat.tool_stall.skip', '跳过这一步')}
        </Button>
        <Button size="small" danger loading={interrupting} onClick={onInterrupt}>
          {t('chat.tool_stall.interrupt', '中断并让AI重试')}
        </Button>
        <Button size="small" onClick={onSnooze}>
          {t('chat.tool_stall.snooze', '继续等待')}
        </Button>
      </BannerActions>
    </Banner>
  )
}

const Banner = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  margin: 6px 12px; padding: 8px 12px; border-radius: 8px; border: 1px solid var(--color-warning, #faad14);
  background: var(--color-warning-bg, rgba(250, 173, 20, 0.1)); font-size: 12px;
`

const BannerText = styled.span`
  color: var(--color-text); flex: 1 1 200px; line-height: 1.5;
`

const BannerActions = styled.div`
  display: flex; gap: 8px; flex: 0 0 auto;
`

export default ToolStallWarningBanner
