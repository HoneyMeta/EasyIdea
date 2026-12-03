import { formatErrorMessage } from '@renderer/utils/error'
import { Alert, Button, Space } from 'antd'
import type { ComponentType, ReactNode } from 'react'
import type { FallbackProps } from 'react-error-boundary'
import { ErrorBoundary as Boundary } from 'react-error-boundary'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

/** The recovery buttons: their label key and what they do. */
const RECOVERY: Array<[string, () => Promise<unknown>]> = [
  ['error.boundary.default.devtools', () => window.api.devTools.toggle()],
  ['error.boundary.default.reload', () => window.api.reload()]
]

/** What a crashed page shows by default: the error, with buttons to open the dev tools or reload. */
function CrashNotice({ error }: FallbackProps) {
  const { t } = useTranslation()
  const recovery = (
    <Space>
      {RECOVERY.map(([label, run]) => (
        <Button key={label} size="small" onClick={() => void run()}>
          {t(label)}
        </Button>
      ))}
    </Space>
  )
  const notice = { message: t('error.boundary.default.message'), description: formatErrorMessage(error) }
  return (
    <Centre>
      <Alert type="error" showIcon {...notice} action={recovery} />
    </Centre>
  )
}

type Props = { children: ReactNode; fallbackComponent?: ComponentType<FallbackProps> }

/** Keeps a render error inside the wrapped part of the page. */
export function ErrorBoundary({ children, fallbackComponent = CrashNotice }: Props) {
  return <Boundary FallbackComponent={fallbackComponent}>{children}</Boundary>
}

const Centre = styled.div`
  display: flex; justify-content: center; align-items: center; width: 100%; padding: 8px;
`
