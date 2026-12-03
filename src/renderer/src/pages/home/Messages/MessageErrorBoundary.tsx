/**
 * Catches a render error in a message so the rest of the list keeps working: an error alert with a
 * retry button replaces the message (development builds also show the error's text), unless the caller
 * gives a fallback. The error is logged with the component stack, which is what tells where it came
 * from.
 */
import { loggerService } from '@logger'
import { isProd } from '@renderer/config/constant'
import { Alert, Button } from 'antd'
import type { ErrorInfo, ReactNode } from 'react'
import { Component } from 'react'
import { useTranslation } from 'react-i18next'

const log = loggerService.withContext('MessageErrorBoundary')

function RenderFailure({ error, onRetry }: { error?: Error; onRetry: () => void }) {
  const { t } = useTranslation()
  const explanation = t('error.render.description')
  return (
    <Alert
      message={t('error.render.title')}
      description={!isProd && error ? `${explanation}: ${error.message}` : explanation}
      type="error"
      showIcon
      action={
        <Button size="small" onClick={onRetry}>
          {t('error.render.retry', '重试渲染')}
        </Button>
      }
    />
  )
}

interface Props {
  fallback?: ReactNode
  children: ReactNode
}

export default class MessageErrorBoundary extends Component<Props, { failure?: Error }> {
  state: { failure?: Error } = {}

  static getDerivedStateFromError(failure: Error) {
    return { failure }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    log.error('Message content render failed', error, { componentStack: info.componentStack || undefined })
  }

  private retry = () => this.setState({ failure: undefined })

  render() {
    if (!this.state.failure) return this.props.children
    return this.props.fallback || <RenderFailure error={this.state.failure} onRetry={this.retry} />
  }
}
