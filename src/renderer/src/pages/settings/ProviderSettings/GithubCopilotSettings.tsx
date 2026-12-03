import { loggerService } from '@logger'
import { CheckCircle, Copy, WarningCircle } from '@phosphor-icons/react'
import { useCopilot } from '@renderer/hooks/useCopilot'
import { useProvider } from '@renderer/hooks/useProvider'
import { Alert, Button, Input, Slider, Steps, Tooltip, Typography } from 'antd'
import type { FC, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { SettingRow as Row, SettingSubtitle as Subtitle } from '..'
import { notice } from '../notify'

const log = loggerService.withContext('GithubCopilotSettings')

/** Where the sign-in stands: nothing yet, a device code shown, or signed in. */
type Phase = 'idle' | 'code' | 'signed-in'
type DeviceCode = Record<'device' | 'user' | 'page', string>

const NO_CODE: DeviceCode = { device: '', user: '', page: '' }
/** Steps 0-3 of the sign-in; 3 means connected. */
const CONNECTED = 3
const STEP_NAMES = ['get_code', 'copy_code', 'authorize', 'connect'] as const
const CODE_STYLE = { marginRight: 8, fontFamily: 'monospace', fontSize: '14px', fontWeight: 'bold' }
const SLIDER = { width: 200 }
const BOX = 'rounded-[8px] border border-[var(--color-border)] bg-[var(--color-background-soft)] p-[16px]'
const BADGE =
  'flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full font-bold text-[12px] text-white'
const EASE = 'transition-all duration-200 ease-[ease]'

/**
 * Signing in to GitHub Copilot with a device code: get a code, copy it, enter it on GitHub's page,
 * then connect. Once signed in the account is shown with sign-out and the request rate limit.
 */
const CopilotSignIn: FC<{ providerId: string }> = ({ providerId }) => {
  const { t } = useTranslation()
  const say = (key: string) => t(`settings.provider.copilot.${key}`)
  const { provider: stored, updateProvider: store } = useProvider(providerId)
  const copilot = useCopilot()
  const bridge = window.api.copilot
  const headers = copilot.defaultHeaders
  const [phase, setPhase] = useState<Phase>('idle')
  const [code, setCode] = useState<DeviceCode>(NO_CODE)
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [pageOpened, setPageOpened] = useState(false)
  const signedOut = { ...stored, apiKey: '', isAuthed: false }

  const startOver = () => {
    setPhase('idle')
    setCode(NO_CODE)
    setPageOpened(false)
    setStep(0)
  }

  useEffect(() => {
    if (!stored.isAuthed) {
      startOver()
      return
    }
    setPhase('signed-in')
    setStep(CONNECTED)
  }, [stored])

  const copy = async (text: string, done: string, failed?: string) => {
    try {
      await navigator.clipboard.writeText(text)
      window.toast.success(done)
    } catch (failure) {
      log.error('Failed to copy to clipboard:', failure as Error)
      if (failed) window.toast.error(failed)
    }
  }

  /** Runs `job` with the buttons busy; `recover` handles a failure after it is logged as `what`. */
  const busyWith = async (job: () => Promise<void>, what: string, recover: () => void) => {
    setBusy(true)
    try {
      await job()
    } catch (failure) {
      log.error(what, failure as Error)
      recover()
    } finally {
      setBusy(false)
    }
  }

  const requestCode = () => {
    setStep(1)
    return busyWith(
      async () => {
        const answer = await bridge.getAuthMessage(headers)
        log.debug('device code received', { verification_uri: answer.verification_uri })
        setCode({ device: answer.device_code, user: answer.user_code, page: answer.verification_uri })
        setPhase('code')
        await copy(answer.user_code, say('code_copied'))
      },
      'Failed to get device code:',
      () => {
        notice.failed('settings.provider.copilot.code_failed')
        setStep(0)
      }
    )
  }

  const connect = () => {
    setStep(CONNECTED)
    return busyWith(
      async () => {
        const granted = (await bridge.getCopilotToken(code.device, headers)).access_token
        await bridge.saveCopilotToken(granted)
        const session = await bridge.getToken(headers)
        if (!session.token) return
        const user = await bridge.getUser(granted)
        setPhase('signed-in')
        copilot.updateState({ username: user.login, avatar: user.avatar })
        store({ ...stored, apiKey: session.token, isAuthed: true })
        notice.done('settings.provider.copilot.auth_success')
      },
      'Failed to get token:',
      () => {
        notice.failed('settings.provider.copilot.auth_failed')
        setStep(2)
      }
    )
  }

  const signOut = () =>
    busyWith(
      async () => {
        store(signedOut)
        await bridge.logout()
        startOver()
        notice.done('settings.provider.copilot.logout_success')
      },
      'Failed to logout:',
      () => {
        notice.failed('settings.provider.copilot.logout_failed')
        store(signedOut)
      }
    )

  const openPage = () => {
    if (!code.page) return
    window.open(code.page, '_blank')
    setPageOpened(true)
    setStep(2)
  }

  const stepState = (index: number) => {
    if (index === CONNECTED) return step >= CONNECTED ? 'finish' : 'wait'
    return step > index ? 'finish' : step === index ? 'process' : 'wait'
  }
  const steps = STEP_NAMES.map((name, index) => ({
    title: say(`step_${name}`),
    description: say(`step_${name}_desc`),
    status: stepState(index) as 'finish' | 'process' | 'wait'
  }))

  const card = (number: number, name: (typeof STEP_NAMES)[number], body: ReactNode) => (
    <div className={`${BOX} ${EASE} hover:border-[var(--color-border-soft)]`}>
      <div className="mb-3 flex items-start gap-3">
        <div
          className={`${BADGE} ${EASE} ${step > number - 1 ? 'bg-[var(--color-status-success)]' : 'bg-[var(--color-primary)]'}`}>
          {number}
        </div>
        <div>
          <div className="font-medium text-[14px] text-[var(--color-text)]">{say(`step_${name}`)}</div>
          <div className="mt-0.5 text-[12px] text-[var(--color-text-secondary)]">{say(`step_${name}_detail`)}</div>
        </div>
      </div>
      {body}
    </div>
  )

  const primary = (label: string, run: () => void, extra: { disabled?: boolean; loading?: boolean } = {}) => (
    <Button type="primary" {...extra} onClick={run}>
      {label}
    </Button>
  )

  let content: ReactNode
  if (phase === 'signed-in') {
    const account = (
      <div className="flex w-full items-center justify-between">
        <div className="flex flex-row items-center">
          {copilot.avatar ? (
            <img loading="lazy" alt="Avatar" src={copilot.avatar} className="mr-2 h-5 w-5 rounded-full" />
          ) : null}
          <span>{copilot.username || say('auth_success_title')}</span>
        </div>
        <Button danger size="small" type="primary" loading={busy} onClick={signOut}>
          {say('logout')}
        </Button>
      </div>
    )
    content = (
      <div className="mb-5">
        <Alert showIcon type="success" icon={<CheckCircle />} message={account} />
      </div>
    )
  } else if (phase === 'code') {
    const copyRow = (
      <Row>
        <Input readOnly value={code.user} style={CODE_STYLE} />
        <Button icon={<Copy />} onClick={() => copy(code.user, t('common.copied'), t('common.copy_failed'))}>
          {t('common.copy')}
        </Button>
      </Row>
    )
    const pageRow = (
      <>
        <Button type="primary" style={{ marginBottom: 8 }} onClick={openPage}>
          {say('open_verification_page')}
        </Button>
        {code.page ? (
          <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: '12px' }}>
            {code.page}
          </Typography.Text>
        ) : null}
      </>
    )
    const connectRow = (
      <Tooltip title={pageOpened ? '' : say('open_verification_first')}>
        {primary(say('connect'), connect, { loading: busy, disabled: !pageOpened })}
      </Tooltip>
    )
    content = (
      <div className="mb-5 flex gap-6 max-md:flex-col max-md:gap-4">
        <StepsColumn>
          <Steps size="small" direction="vertical" current={step} items={steps} />
        </StepsColumn>
        <div className="flex flex-[2] flex-col gap-4">
          {step >= 1 ? card(2, 'copy_code', copyRow) : null}
          {step >= 1 ? card(3, 'authorize', pageRow) : null}
          {step >= 2 ? card(4, 'connect', connectRow) : null}
        </div>
      </div>
    )
  } else {
    content = (
      <div className="mb-5">
        <Alert
          showIcon
          type="info"
          icon={<WarningCircle />}
          message={say('description')}
          description={say('description_detail')}
          action={primary(say('start_auth'), requestCode, { loading: busy })}
        />
      </div>
    )
  }

  const marks = { 1: '1', 10: t('common.default'), 60: '60' }
  return (
    <div className="pt-[15px]">
      {content}
      {phase === 'signed-in' ? (
        <Row style={{ marginTop: 20 }}>
          <Subtitle style={{ marginTop: 0 }}>{say('rate_limit')}</Subtitle>
          <Slider
            min={1}
            max={60}
            step={1}
            style={SLIDER}
            marks={marks}
            defaultValue={stored.rateLimit ?? 10}
            onChangeComplete={(rateLimit) => store({ ...stored, rateLimit })}
          />
        </Row>
      ) : null}
    </div>
  )
}

/** The step descriptions are smaller and quieter than antd's. */
const StepsColumn = styled.div`
  flex: 1;
  min-width: 200px;
  .ant-steps-item-description { margin-top: 4px; font-size: 12px; color: var(--color-text-secondary); }
`

export default CopilotSignIn
