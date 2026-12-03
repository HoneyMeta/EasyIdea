import { Alert } from 'antd'
import { t } from 'i18next'
import { useEffect, useState } from 'react'

/** localStorage flag set once the alert was closed; it is not shown again after that. */
const CLOSED_FLAG = 'openai_alert_closed'

/** The warning shown in the OpenAI provider settings until the user closes it. */
export default function OpenAIAlert({
  message = t('settings.provider.openai.alert'),
  key = CLOSED_FLAG
}: {
  message?: string
  key?: string
}) {
  const [shown, setShown] = useState(false)
  useEffect(() => setShown(!localStorage.getItem(key)), [key])

  const remember = () => {
    localStorage.setItem(CLOSED_FLAG, '1')
    setShown(false)
  }
  return shown ? (
    <Alert type="warning" closable message={message} afterClose={remember} style={{ width: '100%', margin: '5px 0' }} />
  ) : null
}
