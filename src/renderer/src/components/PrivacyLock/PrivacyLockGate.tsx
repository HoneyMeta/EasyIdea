import AuthService from '@renderer/services/AuthService'
import type { PrivacyLockStatus, PrivacyLockVerifyResult } from '@shared/privacyLock'
import type { InputRef } from 'antd'
import { Alert, Button, Form, Input } from 'antd'
import { LockKeyhole, LockOpen, RotateCcw, Send } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type PrivacyLockGateProps = {
  compact?: boolean
}

const disabledStatus: PrivacyLockStatus = {
  attemptsRemaining: 0,
  enabled: false,
  hasPassword: false,
  locked: false
}

type ResetFormValues = {
  code: string
  confirmPassword: string
  password: string
}

const PASSWORD_MIN_LENGTH = 6
const PASSWORD_MAX_LENGTH = 64
const POST_UNLOCK_REFRESH_INITIAL_DELAY_MS = 60
const POST_UNLOCK_REFRESH_FOLLOWUP_DELAY_MS = 240

function passwordLength(value: string): number {
  return Array.from(value).length
}

function formatCountdown(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

type FailedVerifyResult = Extract<PrivacyLockVerifyResult, { ok: false }>
type PrivacyLockApi = typeof window.api.privacyLock

function getPrivacyLockApi(): PrivacyLockApi | undefined {
  return window.api?.privacyLock
}

function getErrorMessage(t: (key: string, options?: Record<string, unknown>) => string, result: FailedVerifyResult) {
  if (result.reason === 'locked') {
    return t('privacyLock.error.locked')
  }

  if (result.reason === 'disabled') {
    return t('privacyLock.error.disabled')
  }

  if (result.reason === 'not-configured') {
    return t('privacyLock.error.notConfigured')
  }

  return t('privacyLock.error.invalidPassword', { count: result.attemptsRemaining ?? 0 })
}

export default function PrivacyLockGate({ compact = false }: PrivacyLockGateProps): React.ReactElement | null {
  const { t } = useTranslation()
  const [status, setStatus] = useState<PrivacyLockStatus | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [resetMode, setResetMode] = useState(false)
  const [resetLoading, setResetLoading] = useState(false)
  const [sendingCode, setSendingCode] = useState(false)
  const [codeCooldown, setCodeCooldown] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [resetForm] = Form.useForm<ResetFormValues>()
  const passwordInputRef = useRef<InputRef | null>(null)
  const resetCodeTimerRef = useRef<number | null>(null)
  const postUnlockRefreshTimerRef = useRef<number | null>(null)
  const postUnlockRefreshFrameRef = useRef<number | null>(null)
  const wasShowingLockRef = useRef(false)

  const lockedUntil = status?.lockedUntil
  const lockoutRemaining = lockedUntil ? Math.max(0, lockedUntil - now) : 0
  const isLockoutActive = lockoutRemaining > 0
  const shouldShowLock = Boolean(status?.enabled && status.hasPassword && status.locked)
  const shouldBlock = !status || shouldShowLock
  const ownerIdentifier = status?.ownerIdentifier
  const ownerUserId = status?.ownerUserId

  const clearPostUnlockSurfaceRefresh = useCallback(() => {
    if (postUnlockRefreshTimerRef.current) {
      window.clearTimeout(postUnlockRefreshTimerRef.current)
      postUnlockRefreshTimerRef.current = null
    }

    if (postUnlockRefreshFrameRef.current) {
      window.cancelAnimationFrame(postUnlockRefreshFrameRef.current)
      postUnlockRefreshFrameRef.current = null
    }
  }, [])

  const runPostUnlockSurfaceRefresh = useCallback(() => {
    const privacyLockApi = getPrivacyLockApi()
    const refreshTarget = (document.getElementById('root') as HTMLElement | null) ?? document.body
    const previousDisplay = refreshTarget.style.display

    refreshTarget.style.display = 'none'
    void refreshTarget.offsetHeight
    refreshTarget.style.display = previousDisplay

    document.body.getBoundingClientRect()
    window.dispatchEvent(new Event('resize'))
    void privacyLockApi?.refreshWindow()
    if (postUnlockRefreshFrameRef.current) {
      window.cancelAnimationFrame(postUnlockRefreshFrameRef.current)
    }

    postUnlockRefreshFrameRef.current = window.requestAnimationFrame(() => {
      postUnlockRefreshFrameRef.current = null
      window.dispatchEvent(new Event('resize'))
      void privacyLockApi?.refreshWindow()
    })
  }, [])

  const schedulePostUnlockSurfaceRefresh = useCallback(() => {
    clearPostUnlockSurfaceRefresh()

    postUnlockRefreshTimerRef.current = window.setTimeout(() => {
      postUnlockRefreshTimerRef.current = null
      runPostUnlockSurfaceRefresh()

      postUnlockRefreshTimerRef.current = window.setTimeout(() => {
        postUnlockRefreshTimerRef.current = null
        runPostUnlockSurfaceRefresh()
      }, POST_UNLOCK_REFRESH_FOLLOWUP_DELAY_MS)
    }, POST_UNLOCK_REFRESH_INITIAL_DELAY_MS)
  }, [clearPostUnlockSurfaceRefresh, runPostUnlockSurfaceRefresh])

  const validatePassword = useCallback(
    (_: unknown, value?: string) => {
      const length = passwordLength(value || '')
      if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) {
        return Promise.reject(new Error(t('privacyLock.passwordRule')))
      }
      return Promise.resolve()
    },
    [t]
  )

  useEffect(() => {
    let mounted = true
    const privacyLockApi = getPrivacyLockApi()

    if (!privacyLockApi) {
      setStatus(disabledStatus)
      return () => {
        mounted = false
      }
    }

    privacyLockApi
      .getStatus()
      .then((nextStatus) => {
        if (mounted) {
          setStatus(nextStatus)
        }
      })
      .catch(() => {
        if (mounted) {
          setStatus(disabledStatus)
        }
      })

    const unsubscribe = privacyLockApi.onStateChanged((nextStatus) => {
      setStatus(nextStatus)
      if (!nextStatus.locked) {
        setPassword('')
        setError(null)
        setResetMode(false)
        resetForm.resetFields()
      }
    })

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [resetForm])

  useEffect(() => {
    if (!lockedUntil) {
      return undefined
    }

    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [lockedUntil])

  useEffect(() => {
    if (!shouldShowLock || resetMode || isLockoutActive) {
      return
    }

    const timer = window.setTimeout(() => passwordInputRef.current?.focus(), 60)
    return () => window.clearTimeout(timer)
  }, [isLockoutActive, resetMode, shouldShowLock])

  useEffect(() => {
    if (wasShowingLockRef.current && !shouldShowLock) {
      schedulePostUnlockSurfaceRefresh()
    }

    wasShowingLockRef.current = shouldShowLock
  }, [schedulePostUnlockSurfaceRefresh, shouldShowLock])

  useEffect(() => {
    return () => {
      if (resetCodeTimerRef.current) {
        window.clearInterval(resetCodeTimerRef.current)
      }
      clearPostUnlockSurfaceRefresh()
    }
  }, [clearPostUnlockSurfaceRefresh])

  const startCodeCooldown = useCallback(() => {
    if (resetCodeTimerRef.current) {
      window.clearInterval(resetCodeTimerRef.current)
    }

    setCodeCooldown(60)
    resetCodeTimerRef.current = window.setInterval(() => {
      setCodeCooldown((value) => {
        if (value <= 1) {
          if (resetCodeTimerRef.current) {
            window.clearInterval(resetCodeTimerRef.current)
            resetCodeTimerRef.current = null
          }
          return 0
        }
        return value - 1
      })
    }, 1000)
  }, [])

  const handleUnlock = async () => {
    if (!password || isLockoutActive) {
      return
    }

    const privacyLockApi = getPrivacyLockApi()
    if (!privacyLockApi) {
      setStatus(disabledStatus)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const result = await privacyLockApi.verifyPassword(password)
      setStatus(result.status)
      if (result.ok) {
        setPassword('')
        return
      }

      setError(getErrorMessage(t, result))
    } catch (unlockError) {
      setError(unlockError instanceof Error ? unlockError.message : t('privacyLock.error.unlockFailed'))
    } finally {
      setLoading(false)
    }
  }

  const handleSendCode = async () => {
    if (!ownerIdentifier) {
      setError(t('privacyLock.reset.missingIdentifier'))
      return
    }

    setSendingCode(true)
    setError(null)
    try {
      const result = await AuthService.sendCode(ownerIdentifier, 'LOGIN')
      if (!result.success) {
        setError(result.message || t('privacyLock.reset.sendFailed'))
        return
      }

      window.toast?.success?.(t('privacyLock.reset.codeSent'))
      startCodeCooldown()
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : t('privacyLock.reset.sendFailed'))
    } finally {
      setSendingCode(false)
    }
  }

  const handleResetPassword = async () => {
    if (!ownerIdentifier || !ownerUserId) {
      setError(t('privacyLock.reset.missingIdentifier'))
      return
    }

    setResetLoading(true)
    setError(null)
    try {
      const privacyLockApi = getPrivacyLockApi()
      if (!privacyLockApi) {
        setStatus(disabledStatus)
        return
      }

      const values = await resetForm.validateFields()
      const loginResult = await AuthService.loginByCode(ownerIdentifier, values.code)
      if (!loginResult.success) {
        setError(loginResult.message || t('privacyLock.reset.verifyFailed'))
        return
      }

      const verifiedUser = AuthService.getSavedUser()
      if (verifiedUser?.id !== ownerUserId) {
        setError(t('privacyLock.reset.ownerMismatch'))
        return
      }

      const nextStatus = await privacyLockApi.resetPassword(values.password)
      setStatus(nextStatus)
      setPassword('')
      setResetMode(false)
      resetForm.resetFields()
      window.toast?.success?.(t('privacyLock.reset.success'))
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : t('privacyLock.reset.failed'))
    } finally {
      setResetLoading(false)
    }
  }

  const countdownLabel = useMemo(() => {
    if (!isLockoutActive) {
      return null
    }

    return t('privacyLock.lockedCountdown', { time: formatCountdown(lockoutRemaining) })
  }, [isLockoutActive, lockoutRemaining, t])

  if (!shouldBlock) {
    return null
  }

  if (!status) {
    return <StartupMask $compact={compact} aria-hidden="true" data-testid="privacy-lock-startup-mask" />
  }

  return (
    <Overlay $compact={compact} role="dialog" aria-modal="true" aria-labelledby="privacy-lock-title">
      <Panel $compact={compact}>
        <IconShell $compact={compact}>
          <LockKeyhole size={compact ? 22 : 28} />
        </IconShell>
        <Title id="privacy-lock-title" $compact={compact}>
          {t('privacyLock.title')}
        </Title>
        <Subtitle $compact={compact}>
          {status
            ? t('privacyLock.subtitle', {
                account: status.ownerIdentifierMasked || t('privacyLock.accountFallback')
              })
            : t('privacyLock.loading')}
        </Subtitle>

        {error && (
          <StyledAlert
            $compact={compact}
            type="error"
            showIcon={false}
            message={error}
            data-testid="privacy-lock-error"
          />
        )}

        {!resetMode ? (
          <UnlockForm
            onSubmit={(event) => {
              event.preventDefault()
              void handleUnlock()
            }}>
            {countdownLabel ? (
              <LockoutText data-testid="privacy-lock-countdown">{countdownLabel}</LockoutText>
            ) : (
              <Input.Password
                ref={passwordInputRef}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={t('privacyLock.passwordPlaceholder')}
                autoComplete="current-password"
                size={compact ? 'middle' : 'large'}
                data-testid="privacy-lock-password"
              />
            )}
            <Button
              type="primary"
              htmlType="submit"
              icon={<LockOpen size={16} />}
              loading={loading}
              disabled={!password || isLockoutActive}
              size={compact ? 'middle' : 'large'}
              block>
              {t('privacyLock.unlock')}
            </Button>
            <Button
              type="text"
              icon={<RotateCcw size={15} />}
              onClick={() => {
                setResetMode(true)
                setError(null)
              }}
              size={compact ? 'small' : 'middle'}>
              {t('privacyLock.reset.button')}
            </Button>
          </UnlockForm>
        ) : (
          <ResetPane $compact={compact}>
            <ResetHint $compact={compact}>
              {t('privacyLock.reset.account', {
                account: status?.ownerIdentifierMasked || t('privacyLock.accountFallback')
              })}
            </ResetHint>
            <Form form={resetForm} layout="vertical" requiredMark={false}>
              <Form.Item
                name="code"
                rules={[
                  { required: true, message: t('auth.code_required') },
                  { pattern: /^\d{6}$/, message: t('auth.code_invalid') }
                ]}>
                <CodeRow>
                  <Input placeholder={t('auth.verification_code')} autoComplete="one-time-code" />
                  <Button
                    icon={<Send size={14} />}
                    disabled={codeCooldown > 0 || !ownerIdentifier}
                    loading={sendingCode}
                    onClick={handleSendCode}>
                    {codeCooldown > 0 ? `${codeCooldown}s` : t('auth.send_code')}
                  </Button>
                </CodeRow>
              </Form.Item>
              <Form.Item name="password" rules={[{ validator: validatePassword }]}>
                <Input.Password placeholder={t('privacyLock.reset.newPassword')} autoComplete="new-password" />
              </Form.Item>
              <Form.Item
                name="confirmPassword"
                dependencies={['password']}
                rules={[
                  { required: true, message: t('privacyLock.confirmPasswordRequired') },
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      if (!value || getFieldValue('password') === value) {
                        return Promise.resolve()
                      }
                      return Promise.reject(new Error(t('privacyLock.passwordMismatch')))
                    }
                  })
                ]}>
                <Input.Password placeholder={t('privacyLock.confirmPassword')} autoComplete="new-password" />
              </Form.Item>
            </Form>
            <ResetActions>
              <Button onClick={() => setResetMode(false)} disabled={resetLoading}>
                {t('common.back')}
              </Button>
              <Button type="primary" onClick={handleResetPassword} loading={resetLoading}>
                {t('privacyLock.reset.submit')}
              </Button>
            </ResetActions>
          </ResetPane>
        )}
      </Panel>
    </Overlay>
  )
}

const startupBackground = `
  radial-gradient(circle at 50% 38%, rgba(52, 201, 123, 0.14), transparent 18%),
  radial-gradient(circle at 50% 50%, rgba(47, 124, 246, 0.08), transparent 26%),
  linear-gradient(180deg, #f6fbf9 0%, #eff6f3 100%)
`

const darkStartupBackground = `
  radial-gradient(circle at 50% 42%, rgba(35, 175, 105, 0.12), transparent 18%),
  radial-gradient(circle at 54% 46%, rgba(99, 102, 241, 0.1), transparent 22%),
  linear-gradient(180deg, #181a1d 0%, #1b1d21 100%)
`

const StartupMask = styled.div<{ $compact: boolean }>`
  position: fixed; inset: 0; z-index: 2147483647;
  background: ${(props) => (props.$compact ? 'var(--color-background)' : startupBackground)};
  pointer-events: auto; user-select: none;

  body[theme-mode='dark'] & {
    background: ${(props) => (props.$compact ? 'var(--color-background)' : darkStartupBackground)};
  }
`

const Overlay = styled.div<{ $compact: boolean }>`
  position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center;
  justify-content: center; padding: ${(props) => (props.$compact ? '14px' : '28px')};
  background: #f6f7f9; color: var(--color-text-1); pointer-events: auto; user-select: none;

  body[theme-mode='dark'] & { background: #080b0f; }
`

const Panel = styled.div<{ $compact: boolean }>`
  width: min(100%, ${(props) => (props.$compact ? '330px' : '420px')}); display: flex;
  flex-direction: column; align-items: center; gap: ${(props) => (props.$compact ? '10px' : '14px')};
  padding: ${(props) => (props.$compact ? '22px 20px' : '34px 32px')};
  border: 1px solid rgba(15, 23, 42, 0.08); border-radius: 8px; background: #ffffff;
  box-shadow: 0 24px 80px rgba(15, 23, 42, 0.16);

  body[theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.18); background: #111821;
    box-shadow: 0 26px 90px rgba(0, 0, 0, 0.45);
  }
`

const IconShell = styled.div<{ $compact: boolean }>`
  display: flex; align-items: center; justify-content: center;
  width: ${(props) => (props.$compact ? '42px' : '54px')};
  height: ${(props) => (props.$compact ? '42px' : '54px')};
  border-radius: 50%; color: #0f766e; background: rgba(15, 118, 110, 0.1);

  body[theme-mode='dark'] & { color: #5eead4; background: rgba(45, 212, 191, 0.12); }
`

const Title = styled.h1<{ $compact: boolean }>`
  margin: 0;
  color: var(--color-text-1);
  font-size: ${(props) => (props.$compact ? '18px' : '22px')};
  font-weight: 650;
  letter-spacing: 0;
`

const Subtitle = styled.div<{ $compact: boolean }>`
  max-width: 100%; color: var(--color-text-2); font-size: ${(props) => (props.$compact ? '12px' : '13px')};
  line-height: 1.6; text-align: center; word-break: break-word;
`

const StyledAlert = styled(Alert)<{ $compact: boolean }>`
  width: 100%; font-size: ${(props) => (props.$compact ? '12px' : '13px')}; border-radius: 6px;
`

const UnlockForm = styled.form`
  display: flex; flex-direction: column; width: 100%; gap: 10px;

  .ant-input-affix-wrapper { border-radius: 6px; }
`

const LockoutText = styled.div`
  min-height: 40px; display: flex; align-items: center; justify-content: center;
  color: var(--color-text-2); font-size: 14px; border: 1px solid var(--color-border);
  border-radius: 6px; background: var(--color-background-soft);
`

const ResetPane = styled.div<{ $compact: boolean }>`
  width: 100%;

  .ant-form-item { margin-bottom: ${(props) => (props.$compact ? '10px' : '12px')}; }

  .ant-input,
  .ant-input-affix-wrapper { border-radius: 6px; }
`

const ResetHint = styled.div<{ $compact: boolean }>`
  margin-bottom: 12px; color: var(--color-text-2);
  font-size: ${(props) => (props.$compact ? '12px' : '13px')}; line-height: 1.6; text-align: center;
`

const CodeRow = styled.div`
  display: flex; gap: 8px;

  .ant-input { flex: 1; min-width: 0; }
`

const ResetActions = styled.div`
  display: flex; justify-content: flex-end; gap: 8px;
`
