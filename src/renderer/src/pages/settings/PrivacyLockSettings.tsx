import LoginModal from '@renderer/components/Auth/LoginModal'
import AuthService from '@renderer/services/AuthService'
import { useAppSelector } from '@renderer/store'
import type { ThemeMode } from '@renderer/types'
import { formatErrorMessage } from '@renderer/utils/error'
import type { PrivacyLockStatus, PrivacyLockVerifyResult } from '@shared/privacyLock'
import { Button, Form, Input, Modal, Space, Switch, Tooltip } from 'antd'
import { KeyRound, LogIn, Pencil, RefreshCcw, Send } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import {
  SettingDivider,
  SettingGroup as Group,
  SettingHelpText,
  SettingHelpTextRow as HelpRow,
  SettingRow,
  SettingRowTitle,
  SettingTitle
} from '.'

type PrivacyLockSettingsProps = {
  theme?: ThemeMode
}

type DialogMode = 'change' | 'disable' | 'reset' | 'set'

type PrivacyLockFormValues = {
  code?: string
  confirmPassword?: string
  currentPassword?: string
  newPassword?: string
  password?: string
}

const PASSWORD_MIN_LENGTH = 6
const PASSWORD_MAX_LENGTH = 64
const disabledStatus: PrivacyLockStatus = {
  attemptsRemaining: 0,
  enabled: false,
  hasPassword: false,
  locked: false
}

type PrivacyLockApi = typeof window.api.privacyLock

function getPrivacyLockApi(): PrivacyLockApi | undefined {
  return window.api?.privacyLock
}

function passwordLength(value: string): number {
  return Array.from(value).length
}

function getCurrentIdentifier(user?: { email?: string | null; phone?: string | null } | null): string | undefined {
  return user?.email || user?.phone || undefined
}

type FailedVerifyResult = Extract<PrivacyLockVerifyResult, { ok: false }>

function getVerifyErrorMessage(
  t: (key: string, options?: Record<string, unknown>) => string,
  result: FailedVerifyResult
) {
  if (result.reason === 'locked') {
    return t('privacyLock.error.locked')
  }

  if (result.reason === 'not-configured') {
    return t('privacyLock.error.notConfigured')
  }

  if (result.reason === 'disabled') {
    return t('privacyLock.error.disabled')
  }

  return t('privacyLock.error.invalidPassword', { count: result.attemptsRemaining ?? 0 })
}

export default function PrivacyLockSettings({ theme }: PrivacyLockSettingsProps): React.ReactElement {
  const { t } = useTranslation()
  const authUser = useAppSelector((state) => state.auth.user)
  const [status, setStatus] = useState<PrivacyLockStatus | null>(null)
  const [bridgeAvailable, setBridgeAvailable] = useState(true)
  const [dialogMode, setDialogMode] = useState<DialogMode | null>(null)
  const [busy, setBusy] = useState(false)
  const [sendingCode, setSendingCode] = useState(false)
  const [codeCooldown, setCodeCooldown] = useState(0)
  const [form] = Form.useForm<PrivacyLockFormValues>()
  const codeTimerRef = useRef<number | null>(null)

  const currentIdentifier = getCurrentIdentifier(authUser)
  const isLoggedIn = Boolean(authUser?.id)
  const canConfigure = Boolean(authUser?.id && currentIdentifier)
  const ownerMismatch = Boolean(status?.ownerUserId && authUser?.id && status.ownerUserId !== authUser.id)
  const controlsDisabled = !bridgeAvailable || !status || !canConfigure || ownerMismatch
  const resetIdentifier = status?.ownerIdentifier || currentIdentifier

  const dialogTitle = useMemo(() => {
    switch (dialogMode) {
      case 'set':
        return t('settings.privacyLock.dialog.setTitle')
      case 'disable':
        return t('settings.privacyLock.dialog.disableTitle')
      case 'change':
        return t('settings.privacyLock.dialog.changeTitle')
      case 'reset':
        return t('settings.privacyLock.dialog.resetTitle')
      default:
        return ''
    }
  }, [dialogMode, t])

  const refreshStatus = useCallback(async () => {
    const privacyLockApi = getPrivacyLockApi()
    if (!privacyLockApi) {
      setBridgeAvailable(false)
      setStatus(disabledStatus)
      return disabledStatus
    }

    setBridgeAvailable(true)
    const nextStatus = await privacyLockApi.getStatus()
    setStatus(nextStatus)
    return nextStatus
  }, [])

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
    void refreshStatus().catch((error) => {
      window.toast.error(formatErrorMessage(error))
      setStatus({
        attemptsRemaining: 0,
        enabled: false,
        hasPassword: false,
        locked: false
      })
    })

    const privacyLockApi = getPrivacyLockApi()
    if (!privacyLockApi) {
      setBridgeAvailable(false)
      return undefined
    }

    return privacyLockApi.onStateChanged(setStatus)
  }, [refreshStatus])

  useEffect(() => {
    return () => {
      if (codeTimerRef.current) {
        window.clearInterval(codeTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!dialogMode) {
      form.resetFields()
    }
  }, [dialogMode, form])

  const startCodeCooldown = useCallback(() => {
    if (codeTimerRef.current) {
      window.clearInterval(codeTimerRef.current)
    }

    setCodeCooldown(60)
    codeTimerRef.current = window.setInterval(() => {
      setCodeCooldown((value) => {
        if (value <= 1) {
          if (codeTimerRef.current) {
            window.clearInterval(codeTimerRef.current)
            codeTimerRef.current = null
          }
          return 0
        }
        return value - 1
      })
    }, 1000)
  }, [])

  const openDialog = (mode: DialogMode) => {
    form.resetFields()
    setDialogMode(mode)
  }

  const closeDialog = () => {
    setDialogMode(null)
    form.resetFields()
  }

  const handleLogin = async () => {
    await LoginModal.show({ initialTab: 'login' })
    await refreshStatus().catch((error) => window.toast.error(formatErrorMessage(error)))
  }

  const assertCurrentPassword = async (password?: string) => {
    const privacyLockApi = getPrivacyLockApi()
    if (!privacyLockApi) {
      throw new Error(t('privacyLock.error.disabled'))
    }

    const result = await privacyLockApi.verifyPassword(password || '')
    setStatus(result.status)
    if (!result.ok) {
      throw new Error(getVerifyErrorMessage(t, result))
    }
  }

  const handleToggle = async (checked: boolean) => {
    if (!status) {
      return
    }

    if (!canConfigure || ownerMismatch) {
      return
    }

    if (checked && !status.hasPassword) {
      openDialog('set')
      return
    }

    if (!checked) {
      openDialog('disable')
      return
    }

    setBusy(true)
    try {
      const privacyLockApi = getPrivacyLockApi()
      if (!privacyLockApi) {
        throw new Error(t('privacyLock.error.disabled'))
      }

      const nextStatus = await privacyLockApi.setEnabled(true)
      setStatus(nextStatus)
      window.toast.success(t('settings.privacyLock.toast.enabled'))
    } catch (error) {
      window.toast.error(formatErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleSendResetCode = async () => {
    if (!resetIdentifier) {
      window.toast.error(t('privacyLock.reset.missingIdentifier'))
      return
    }

    setSendingCode(true)
    try {
      const result = await AuthService.sendCode(resetIdentifier, 'LOGIN')
      if (!result.success) {
        window.toast.error(result.message || t('privacyLock.reset.sendFailed'))
        return
      }

      window.toast.success(t('privacyLock.reset.codeSent'))
      startCodeCooldown()
    } catch (error) {
      window.toast.error(formatErrorMessage(error))
    } finally {
      setSendingCode(false)
    }
  }

  const handleDialogOk = async () => {
    if (!dialogMode) {
      return
    }

    setBusy(true)
    try {
      const values = await form.validateFields()
      const privacyLockApi = getPrivacyLockApi()
      if (!privacyLockApi) {
        throw new Error(t('privacyLock.error.disabled'))
      }

      if (dialogMode === 'set') {
        if (!authUser?.id || !currentIdentifier) {
          throw new Error(t('settings.privacyLock.loginRequired'))
        }

        await privacyLockApi.setPassword({
          ownerIdentifier: currentIdentifier,
          ownerUserId: authUser.id,
          password: values.password || ''
        })
        const nextStatus = await privacyLockApi.setEnabled(true)
        setStatus(nextStatus)
        window.toast.success(t('settings.privacyLock.toast.enabled'))
      }

      if (dialogMode === 'disable') {
        await assertCurrentPassword(values.currentPassword)
        const nextStatus = await privacyLockApi.setEnabled(false)
        setStatus(nextStatus)
        window.toast.success(t('settings.privacyLock.toast.disabled'))
      }

      if (dialogMode === 'change') {
        if (!authUser?.id || !currentIdentifier) {
          throw new Error(t('settings.privacyLock.loginRequired'))
        }

        await assertCurrentPassword(values.currentPassword)
        const nextStatus = await privacyLockApi.setPassword({
          ownerIdentifier: currentIdentifier,
          ownerUserId: authUser.id,
          password: values.newPassword || ''
        })
        setStatus(nextStatus)
        window.toast.success(t('settings.privacyLock.toast.changed'))
      }

      if (dialogMode === 'reset') {
        if (!resetIdentifier || !status?.ownerUserId) {
          throw new Error(t('privacyLock.reset.missingIdentifier'))
        }

        const loginResult = await AuthService.loginByCode(resetIdentifier, values.code || '')
        if (!loginResult.success) {
          throw new Error(loginResult.message || t('privacyLock.reset.verifyFailed'))
        }

        const verifiedUser = AuthService.getSavedUser()
        if (verifiedUser?.id !== status.ownerUserId) {
          throw new Error(t('privacyLock.reset.ownerMismatch'))
        }

        const nextStatus = await privacyLockApi.resetPassword(values.newPassword || '')
        setStatus(nextStatus)
        window.toast.success(t('privacyLock.reset.success'))
      }

      closeDialog()
    } catch (error) {
      window.toast.error(formatErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const renderPasswordFields = () => {
    if (dialogMode === 'disable') {
      return (
        <Form.Item
          name="currentPassword"
          label={t('settings.privacyLock.currentPassword')}
          rules={[{ required: true, message: t('settings.privacyLock.currentPasswordRequired') }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
      )
    }

    if (dialogMode === 'reset') {
      return (
        <>
          <DialogHint>
            {t('privacyLock.reset.account', {
              account: status?.ownerIdentifierMasked || t('privacyLock.accountFallback')
            })}
          </DialogHint>
          <Form.Item
            name="code"
            label={t('auth.verification_code')}
            rules={[
              { required: true, message: t('auth.code_required') },
              { pattern: /^\d{6}$/, message: t('auth.code_invalid') }
            ]}>
            <CodeRow>
              <Input autoComplete="one-time-code" />
              <Button
                icon={<Send size={14} />}
                loading={sendingCode}
                disabled={codeCooldown > 0 || !resetIdentifier}
                onClick={handleSendResetCode}>
                {codeCooldown > 0 ? `${codeCooldown}s` : t('auth.send_code')}
              </Button>
            </CodeRow>
          </Form.Item>
          <Form.Item
            name="newPassword"
            label={t('privacyLock.reset.newPassword')}
            rules={[{ validator: validatePassword }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label={t('privacyLock.confirmPassword')}
            dependencies={['newPassword']}
            rules={[
              { required: true, message: t('privacyLock.confirmPasswordRequired') },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('newPassword') === value) {
                    return Promise.resolve()
                  }
                  return Promise.reject(new Error(t('privacyLock.passwordMismatch')))
                }
              })
            ]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </>
      )
    }

    return (
      <>
        {dialogMode === 'change' && (
          <Form.Item
            name="currentPassword"
            label={t('settings.privacyLock.currentPassword')}
            rules={[{ required: true, message: t('settings.privacyLock.currentPasswordRequired') }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
        )}
        <Form.Item
          name={dialogMode === 'set' ? 'password' : 'newPassword'}
          label={dialogMode === 'set' ? t('settings.privacyLock.newPassword') : t('privacyLock.reset.newPassword')}
          rules={[{ validator: validatePassword }]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirmPassword"
          label={t('privacyLock.confirmPassword')}
          dependencies={[dialogMode === 'set' ? 'password' : 'newPassword']}
          rules={[
            { required: true, message: t('privacyLock.confirmPasswordRequired') },
            ({ getFieldValue }) => ({
              validator(_, value) {
                const sourceField = dialogMode === 'set' ? 'password' : 'newPassword'
                if (!value || getFieldValue(sourceField) === value) {
                  return Promise.resolve()
                }
                return Promise.reject(new Error(t('privacyLock.passwordMismatch')))
              }
            })
          ]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </>
    )
  }

  const statusText = status?.enabled ? t('common.enabled') : t('common.disabled')
  const loginHint = !bridgeAvailable
    ? t('privacyLock.error.disabled')
    : !isLoggedIn
      ? t('settings.privacyLock.loginRequired')
      : !currentIdentifier
        ? t('settings.privacyLock.identifierRequired')
        : ownerMismatch
          ? t('settings.privacyLock.ownerMismatch', {
              account: status?.ownerIdentifierMasked || t('privacyLock.accountFallback')
            })
          : status?.ownerIdentifierMasked
            ? t('settings.privacyLock.owner', { account: status.ownerIdentifierMasked })
            : t('settings.privacyLock.ready')

  return (
    <Group theme={theme}>
      <SettingTitle>{t('settings.privacyLock.title')}</SettingTitle>
      <SettingDivider />
      <SettingRow>
        <SettingRowTitle>{t('settings.privacyLock.enable')}</SettingRowTitle>
        <SettingControls>
          <StatusPill $enabled={Boolean(status?.enabled)}>{statusText}</StatusPill>
          <Switch
            checked={Boolean(status?.enabled)}
            disabled={controlsDisabled}
            loading={!status || busy}
            onChange={handleToggle}
          />
        </SettingControls>
      </SettingRow>
      <HelpRow>
        <SettingHelpText>{loginHint}</SettingHelpText>
        {!isLoggedIn && (
          <Button type="link" size="small" icon={<LogIn size={14} />} onClick={handleLogin}>
            {t('auth.login')}
          </Button>
        )}
      </HelpRow>
      <SettingDivider />
      <SettingRow>
        <SettingRowTitle>{t('settings.privacyLock.password')}</SettingRowTitle>
        <Space size={8} wrap>
          {!status?.hasPassword && (
            <Tooltip title={controlsDisabled ? loginHint : undefined}>
              <Button
                size="small"
                icon={<KeyRound size={14} />}
                disabled={controlsDisabled}
                onClick={() => openDialog('set')}>
                {t('settings.privacyLock.setPassword')}
              </Button>
            </Tooltip>
          )}
          {status?.hasPassword && (
            <>
              <Tooltip title={controlsDisabled ? loginHint : undefined}>
                <Button
                  size="small"
                  icon={<Pencil size={14} />}
                  disabled={controlsDisabled || !status.enabled}
                  onClick={() => openDialog('change')}>
                  {t('settings.privacyLock.changePassword')}
                </Button>
              </Tooltip>
              <Tooltip title={!resetIdentifier ? t('privacyLock.reset.missingIdentifier') : undefined}>
                <Button
                  size="small"
                  icon={<RefreshCcw size={14} />}
                  disabled={!resetIdentifier || ownerMismatch}
                  onClick={() => openDialog('reset')}>
                  {t('settings.privacyLock.resetPassword')}
                </Button>
              </Tooltip>
            </>
          )}
        </Space>
      </SettingRow>
      <Modal
        title={dialogTitle}
        open={Boolean(dialogMode)}
        onCancel={closeDialog}
        onOk={handleDialogOk}
        confirmLoading={busy}
        okText={dialogMode === 'disable' ? t('settings.privacyLock.disable') : t('common.confirm')}
        cancelText={t('common.cancel')}
        destroyOnHidden
        forceRender
        centered>
        <Form form={form} layout="vertical" requiredMark={false}>
          {renderPasswordFields()}
        </Form>
      </Modal>
    </Group>
  )
}

const SettingControls = styled.div`
  display: flex; align-items: center; gap: 10px;
`

const StatusPill = styled.span<{ $enabled: boolean }>`
  display: inline-flex; align-items: center; min-height: 22px; padding: 0 8px; border-radius: 999px;
  color: ${(props) => (props.$enabled ? '#0f766e' : 'var(--color-text-3)')};
  background: ${(props) => (props.$enabled ? 'rgba(15, 118, 110, 0.1)' : 'var(--color-background-soft)')};
  font-size: 12px; line-height: 1;
`

const DialogHint = styled.div`
  margin-bottom: 12px; color: var(--color-text-2); font-size: 13px; line-height: 1.6;
`

const CodeRow = styled.div`
  display: flex; gap: 8px;
  .ant-input {
    flex: 1; min-width: 0;
  }
`
