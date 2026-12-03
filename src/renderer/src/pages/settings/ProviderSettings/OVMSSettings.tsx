import { Alert, Button } from 'antd'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingRow as Row, SettingSubtitle as Subtitle } from '..'

type Status = 'not-installed' | 'not-running' | 'running'
type Step = 'install' | 'run' | 'stop'

const ALERT_TYPE: Record<Status, 'error' | 'warning' | 'success'> = {
  'not-installed': 'error',
  'not-running': 'warning',
  running: 'success'
}

/** Install error codes the installer reports as "code NNN" that have an explanation. */
const KNOWN_CODES = ['100', '101', '102', '103', '104', '105', '106', '110']
const ROUNDED = { borderRadius: 'var(--list-item-border-radius)' }
const BELOW = { marginTop: 5 }

/** The local OpenVINO Model Server: whether it is installed and running, with install / run / stop. */
const OvmsPanel: FC = () => {
  const { t } = useTranslation()
  const [status, setStatus] = useState<Status>('not-running')
  const [busy, setBusy] = useState<Step | null>(null)

  const refresh = async () => setStatus(await window.api.ovms.getStatus())

  useEffect(() => {
    void refresh()
  }, [])

  const statusText =
    {
      running: t('ovms.status.running'),
      'not-running': t('ovms.status.not_running'),
      'not-installed': t('ovms.status.not_installed')
    }[status] ?? t('ovms.status.unknown')

  /** Turns "... code 103 ..." into the explanation for that code, else keeps the message. */
  const installProblem = (message: string) => {
    const code = message.match(/code (\d+)/)?.[1]
    return code && KNOWN_CODES.includes(code) ? t(`ovms.failed.install_code_${code}`) : message
  }

  const run = async (step: Step) => {
    setBusy(step)
    try {
      if (step === 'install') await window.api.installOvmsBinary()
      if (step === 'run') await window.api.ovms.runOvms()
      if (step === 'stop') await window.api.ovms.stopOvms()
      await refresh()
    } catch (failure) {
      const message = (failure as Error).message
      if (step === 'install') window.toast.error(t('ovms.failed.install') + installProblem(message))
      if (step === 'run') window.toast.error(t('ovms.failed.run') + message)
      if (step === 'stop') window.toast.error(t('ovms.failed.stop') + message)
    } finally {
      setBusy(null)
    }
  }

  const stepButton = (step: Step, idle: string, working: string, blocked = false, danger = false) => (
    <Button
      type="primary"
      size="small"
      danger={danger}
      loading={busy === step}
      disabled={busy === step || blocked}
      onClick={() => run(step)}>
      {busy === step ? working : idle}
    </Button>
  )

  const installing = t('ovms.action.installing')
  return (
    <>
      <Alert
        banner
        type={ALERT_TYPE[status] ?? 'warning'}
        style={ROUNDED}
        description={
          <div className="flex w-full flex-col">
            <Row style={{ width: '100%' }}>
              <Subtitle style={{ margin: 0, fontWeight: 'normal' }}>{statusText}</Subtitle>
              {status === 'not-installed' ? stepButton('install', t('ovms.action.install'), installing) : null}
              {status === 'not-running' ? (
                <div className="flex flex-row gap-2">
                  {stepButton('install', t('ovms.action.reinstall'), installing, busy === 'run')}
                  {stepButton('run', t('ovms.action.run'), t('ovms.action.starting'), busy === 'install')}
                </div>
              ) : null}
              {status === 'running'
                ? stepButton('stop', t('ovms.action.stop'), t('ovms.action.stopping'), false, true)
                : null}
            </Row>
          </div>
        }
      />
      <Alert
        showIcon
        type="info"
        style={BELOW}
        message="Intel OVMS Guide:"
        description={<div dangerouslySetInnerHTML={{ __html: t('ovms.description') }} />}
      />
    </>
  )
}

export default OvmsPanel
