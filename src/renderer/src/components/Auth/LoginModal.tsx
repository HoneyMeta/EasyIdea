import AuthService from '@renderer/services/AuthService'
import { useAppDispatch } from '@renderer/store'
import { setLoginSkipped } from '@renderer/store/auth'
import { App, Button, Form, Input, Modal, Tabs, Typography } from 'antd'
import React, { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { POPUP_MODAL, topViewPopup, usePopupOpen } from '../Popups/topViewPopup'

type VisibleLoginModalTab = 'login' | 'enterprise'
type LoginModalTab = VisibleLoginModalTab | 'register'

interface Props {
  initialTab?: LoginModalTab
  onClosed: (result?: LoginResult) => void
}

/**
 * How the modal was left: signed in (code sign-in also signs up, and reports 'login'), or registered
 * with an enterprise licence. 'register' is never reported; callers written for it still type-check.
 */
type LoginResult = { action?: 'login' | 'register' | 'enterprise' }

const ID = 'LoginModal'

const TERMS_URL = 'https://honeymeta.com/easyidea/terms/'
const PRIVACY_URL = 'https://honeymeta.com/easyidea/privacy/'

const LoginDialog: React.FC<Props> = ({ initialTab, onClosed }) => {
  const [open, closeModal] = usePopupOpen(ID)
  const [activeTab, setActiveTab] = useState<VisibleLoginModalTab>(initialTab === 'enterprise' ? 'enterprise' : 'login')
  const [loading, setLoading] = useState(false)
  const [authCodeCooldown, setAuthCodeCooldown] = useState(0)
  const [enterpriseCodeCooldown, setEnterpriseCodeCooldown] = useState(0)
  const [authForm] = Form.useForm()
  const [enterpriseForm] = Form.useForm()
  const { t, i18n } = useTranslation()
  const dispatch = useAppDispatch()
  const { message, modal } = App.useApp()

  const isZh = (i18n.resolvedLanguage || i18n.language || '').toLowerCase().startsWith('zh')
  const localize = useCallback(
    (key: string, zhText: string, enText: string) => {
      const currentLanguage = i18n.resolvedLanguage || i18n.language
      const translation = i18n.getResource(currentLanguage, 'translation', key)
      if (typeof translation === 'string' && translation.trim().length > 0) {
        return translation
      }
      return isZh ? zhText : enText
    },
    [i18n, isZh]
  )

  const startCooldown = useCallback((setter: React.Dispatch<React.SetStateAction<number>>) => {
    setter(60)
    const timer = window.setInterval(() => {
      setter((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer)
          return 0
        }
        return prev - 1
      })
    }, 1000)
  }, [])

  const isPhoneIdentifier = useCallback((value?: string) => /^1[3-9]\d{9}$/.test((value || '').trim()), [])
  const isEmailIdentifier = useCallback((value?: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((value || '').trim()), [])
  const isValidIdentifier = useCallback(
    (value?: string) => isPhoneIdentifier(value) || isEmailIdentifier(value),
    [isEmailIdentifier, isPhoneIdentifier]
  )

  const identifierRules = useMemo(
    () => [
      {
        required: true,
        message: localize(
          'auth.identifier_required',
          '请输入有效的手机号或邮箱',
          'Please enter a valid phone number or email'
        )
      },
      {
        validator: (_: unknown, value: string) =>
          !value || isValidIdentifier(value)
            ? Promise.resolve()
            : Promise.reject(
                new Error(
                  localize(
                    'auth.identifier_invalid',
                    '请输入有效的手机号或邮箱',
                    'Please enter a valid phone number or email'
                  )
                )
              )
      }
    ],
    [isValidIdentifier, localize]
  )

  const passwordRules = useMemo(
    () => [
      { required: true, message: t('auth.password_required') },
      { min: 8, message: t('auth.password_min_8') },
      { pattern: /[a-z]/, message: t('auth.password_lowercase') },
      { pattern: /\d/, message: t('auth.password_digit') },
      { pattern: /[A-Z]/, message: t('auth.password_uppercase') },
      { pattern: /[!@#$%^\u0026*(),.?":{}|<>]/, message: t('auth.password_special') }
    ],
    [t]
  )

  const handleSendAuthCode = async () => {
    const identifier = authForm.getFieldValue('identifier')
    if (!isValidIdentifier(identifier)) {
      message.warning(
        localize('auth.identifier_invalid', '请输入有效的手机号或邮箱', 'Please enter a valid phone number or email')
      )
      return
    }

    const result = await AuthService.sendCode(identifier.trim(), 'LOGIN')
    if (!result.success) {
      message.error(result.message || t('auth.code_send_failed'))
      return
    }

    message.success(t('auth.code_sent'))
    startCooldown(setAuthCodeCooldown)
  }

  const handleSendEnterpriseCode = async () => {
    const identifier = enterpriseForm.getFieldValue('identifier')
    if (!isValidIdentifier(identifier)) {
      message.warning(
        localize('auth.identifier_invalid', '请输入有效的手机号或邮箱', 'Please enter a valid phone number or email')
      )
      return
    }

    const result = await AuthService.sendCode(identifier.trim(), 'REGISTER')
    if (!result.success) {
      message.error(result.message || t('auth.code_send_failed'))
      return
    }

    message.success(t('auth.code_sent'))
    startCooldown(setEnterpriseCodeCooldown)
  }

  const handleAuthSubmit = async () => {
    try {
      const values = await authForm.validateFields()
      setLoading(true)
      const result = await AuthService.loginByCode(values.identifier.trim(), values.code, values.inviteCode?.trim())
      if (!result.success) {
        if (result.message?.includes('当前账号不能填写邀请码')) {
          modal.warning({
            title: t('loginModal.inviteCodeNotAllowed'),
            content: result.message
          })
          return
        }

        message.error(result.message || t('auth.login_failed'))
        return
      }

      message.success(t('auth.login_success'))
      onClosed({ action: 'login' })
    } catch {
      return
    } finally {
      setLoading(false)
    }
  }

  const handleEnterpriseRegister = async () => {
    try {
      const values = await enterpriseForm.validateFields()
      setLoading(true)
      const result = await AuthService.registerEnterprise({
        identifier: values.identifier,
        username: values.username,
        password: values.password,
        code: values.code,
        licenseKey: values.licenseKey
      })

      if (!result.success) {
        message.error(result.message || t('enterprise.activate_failed'))
        return
      }

      message.success(t('enterprise.activate_success'))
      onClosed({ action: 'enterprise' })
    } catch {
      return
    } finally {
      setLoading(false)
    }
  }

  const handleSkip = () => {
    dispatch(setLoginSkipped(true))
    closeModal()
  }

  return (
    <AuthModal
      {...POPUP_MODAL}
      {...{ open, width: 460, footer: null, maskClosable: false }}
      onCancel={closeModal}
      afterClose={onClosed}>
      <Tabs
        activeKey={activeTab}
        onChange={(key) => setActiveTab(key as VisibleLoginModalTab)}
        centered
        items={[
          {
            key: 'login',
            label: localize('auth.code_login', '验证码登录', 'Code Login'),
            children: (
              <AuthPane>
                <AuthNotice>
                  <AuthNoticeBadge>{localize('auth.auto_create_badge', '自动注册', 'Auto create')}</AuthNoticeBadge>
                  <AuthNoticeTitle>
                    {localize('auth.code_auth_title', '手机号 / 邮箱验证码登录', 'Sign in with phone or email code')}
                  </AuthNoticeTitle>
                  <AuthNoticeText>
                    {localize(
                      'auth.code_auth_intro',
                      '首次使用验证码登录会自动创建账号，默认用户名会设置为当前手机号或邮箱。',
                      'Your first code sign-in automatically creates an account and uses your phone number or email as the default username.'
                    )}
                  </AuthNoticeText>
                  <AuthNoticeText>
                    {localize(
                      'auth.code_auth_username_hint',
                      '登录后可在头像菜单中点击用户名旁边的编辑图标修改用户名。',
                      'After signing in, click the edit icon next to your username in the avatar menu to rename it.'
                    )}
                  </AuthNoticeText>
                </AuthNotice>

                <StyledForm form={authForm} layout="vertical" onFinish={handleAuthSubmit}>
                  <Form.Item name="identifier" rules={identifierRules}>
                    <Input
                      placeholder={localize('auth.identifier_placeholder', '手机号或邮箱', 'Phone number or email')}
                      size="large"
                    />
                  </Form.Item>
                  <Form.Item
                    name="code"
                    rules={[
                      { required: true, message: t('auth.code_required') },
                      { pattern: /^\d{6}$/, message: t('auth.code_invalid') }
                    ]}>
                    <CodeInputRow>
                      <Input placeholder={t('auth.verification_code')} size="large" />
                      <Button size="large" disabled={authCodeCooldown > 0} onClick={handleSendAuthCode}>
                        {authCodeCooldown > 0 ? `${authCodeCooldown}s` : t('auth.send_code')}
                      </Button>
                    </CodeInputRow>
                  </Form.Item>
                  <Form.Item name="inviteCode">
                    <Input
                      placeholder={localize('auth.invite_code_optional', '邀请码（选填）', 'Invite code (optional)')}
                      size="large"
                    />
                  </Form.Item>
                  <Form.Item>
                    <Button type="primary" htmlType="submit" loading={loading} block size="large">
                      {localize('auth.code_auth_submit', '验证码登录 / 注册', 'Sign in / Sign up')}
                    </Button>
                  </Form.Item>
                </StyledForm>
              </AuthPane>
            )
          },
          {
            key: 'enterprise',
            label: t('enterprise.activate_tab'),
            children: (
              <AuthPane>
                <StyledForm form={enterpriseForm} layout="vertical" onFinish={handleEnterpriseRegister}>
                  <Typography.Paragraph type="secondary">{t('enterprise.activate_hint')}</Typography.Paragraph>
                  <Form.Item name="identifier" rules={identifierRules}>
                    <Input
                      placeholder={localize('auth.identifier_placeholder', '手机号或邮箱', 'Phone number or email')}
                      size="large"
                    />
                  </Form.Item>
                  <Form.Item
                    name="username"
                    rules={[
                      { required: true, message: t('auth.username_required') },
                      { min: 3, message: t('auth.username_min') },
                      { max: 20, message: t('auth.username_max') },
                      { pattern: /^[a-zA-Z][a-zA-Z0-9_]*$/, message: t('auth.username_pattern') }
                    ]}>
                    <Input placeholder={t('auth.username')} size="large" />
                  </Form.Item>
                  <Form.Item name="password" rules={passwordRules}>
                    <Input.Password placeholder={t('auth.password')} size="large" />
                  </Form.Item>
                  <Form.Item
                    name="licenseKey"
                    rules={[{ required: true, message: t('enterprise.license_key_required') }]}>
                    <Input placeholder={t('enterprise.license_key_placeholder')} size="large" />
                  </Form.Item>
                  <Form.Item
                    name="code"
                    rules={[
                      { required: true, message: t('auth.code_required') },
                      { pattern: /^\d{6}$/, message: t('auth.code_invalid') }
                    ]}>
                    <CodeInputRow>
                      <Input placeholder={t('auth.code')} size="large" />
                      <Button size="large" onClick={handleSendEnterpriseCode} disabled={enterpriseCodeCooldown > 0}>
                        {enterpriseCodeCooldown > 0 ? `${enterpriseCodeCooldown}s` : t('auth.send_code')}
                      </Button>
                    </CodeInputRow>
                  </Form.Item>
                  <Form.Item>
                    <Button type="primary" htmlType="submit" loading={loading} block size="large">
                      {t('enterprise.activate_now')}
                    </Button>
                  </Form.Item>
                </StyledForm>
              </AuthPane>
            )
          }
        ]}
      />
      <LegalAgreement>
        {localize(
          'auth.legal_prefix',
          '注册/登录即代表您同意我们的 ',
          'By signing in or signing up, you agree to our '
        )}
        <LegalLink href={TERMS_URL} target="_blank" rel="noreferrer">
          {localize('auth.terms_link', '用户协议', 'Terms of Service')}
        </LegalLink>
        {localize('auth.legal_and', ' 和 ', ' and ')}
        <LegalLink href={PRIVACY_URL} target="_blank" rel="noreferrer">
          {localize('auth.privacy_link', '隐私政策', 'Privacy Policy')}
        </LegalLink>
        {localize('auth.legal_suffix', '。', '.')}
      </LegalAgreement>
      <SkipButton type="link" onClick={handleSkip}>
        {t('auth.skip')}
      </SkipButton>
    </AuthModal>
  )
}

const AuthModal = styled(Modal)`
  .ant-modal-content {
    border-radius: 22px; overflow: hidden;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(248, 250, 252, 0.98) 100%);
    border: 1px solid rgba(15, 23, 42, 0.06);
    box-shadow: 0 24px 60px rgba(15, 23, 42, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.7);
  }

  body[theme-mode='dark'] & .ant-modal-content {
    background: radial-gradient(circle at top right, rgba(34, 197, 94, 0.05) 0%, transparent 28%), linear-gradient(180deg, rgba(24, 29, 35, 0.98) 0%, rgba(18, 22, 28, 0.995) 100%);
    border-color: rgba(148, 163, 184, 0.16);
    box-shadow: 0 28px 72px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-modal-body { padding: 20px 20px 18px; }

  .ant-modal-close { color: var(--color-text-3); }

  body[theme-mode='dark'] & .ant-modal-close { color: rgba(203, 213, 225, 0.62); }

  .ant-tabs-nav::before { border-bottom-color: rgba(15, 23, 42, 0.08); }

  body[theme-mode='dark'] & .ant-tabs-nav::before { border-bottom-color: rgba(148, 163, 184, 0.16); }

  body[theme-mode='dark'] & .ant-tabs-tab { color: rgba(203, 213, 225, 0.52); }

  body[theme-mode='dark'] & .ant-tabs-tab.ant-tabs-tab-active .ant-tabs-tab-btn { color: #4ade80; }

  body[theme-mode='dark'] & .ant-typography { color: rgba(226, 232, 240, 0.76); }

  .ant-input,
  .ant-input-affix-wrapper,
  .ant-input-password,
  .ant-input-outlined {
    border-radius: 12px; min-height: 40px; border-color: rgba(15, 23, 42, 0.08);
    background: rgba(255, 255, 255, 0.92); box-shadow: none;
  }

  body[theme-mode='dark'] & .ant-input,
  body[theme-mode='dark'] & .ant-input-affix-wrapper,
  body[theme-mode='dark'] & .ant-input-password,
  body[theme-mode='dark'] & .ant-input-outlined {
    color: rgba(241, 245, 249, 0.94); border-color: rgba(148, 163, 184, 0.18);
    background: rgba(255, 255, 255, 0.05); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }

  body[theme-mode='dark'] & .ant-input::placeholder,
  body[theme-mode='dark'] & .ant-input-password input::placeholder {
    color: rgba(203, 213, 225, 0.38); -webkit-text-fill-color: rgba(203, 213, 225, 0.38);
  }

  body[theme-mode='dark'] & .ant-input:hover,
  body[theme-mode='dark'] & .ant-input-affix-wrapper:hover,
  body[theme-mode='dark'] & .ant-input-outlined:hover {
    border-color: rgba(74, 222, 128, 0.28); background: rgba(255, 255, 255, 0.07);
  }

  body[theme-mode='dark'] & .ant-input:focus,
  body[theme-mode='dark'] & .ant-input-focused,
  body[theme-mode='dark'] & .ant-input-affix-wrapper-focused,
  body[theme-mode='dark'] & .ant-input-affix-wrapper:focus,
  body[theme-mode='dark'] & .ant-input-outlined:focus {
    border-color: rgba(74, 222, 128, 0.4); background: rgba(255, 255, 255, 0.08);
    box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.12);
  }

  body[theme-mode='dark'] & .ant-input-affix-wrapper input {
    color: rgba(241, 245, 249, 0.94); background: transparent;
  }

  .ant-btn-default { border-radius: 12px; }

  body[theme-mode='dark'] & .ant-btn-default {
    color: rgba(241, 245, 249, 0.9); border-color: rgba(148, 163, 184, 0.18);
    background: rgba(255, 255, 255, 0.05);
  }

  body[theme-mode='dark'] & .ant-btn-default:hover {
    border-color: rgba(74, 222, 128, 0.24); background: rgba(255, 255, 255, 0.08); color: #fff;
  }
`

const AuthPane = styled.div`
  display: flex; flex-direction: column;
`

const StyledForm = styled(Form)`
  .ant-form-item { margin-bottom: 16px; }
`

const CodeInputRow = styled.div`
  display: flex; gap: 8px;

  .ant-input { flex: 1; }
`

// 说明区收紧：窗口高度 700 左右时，弹窗底部的「跳过登录」原先会被挤出可视区
const AuthNotice = styled.div`
  margin-bottom: 14px; padding: 12px 14px; border-radius: 18px; border: 1px solid rgba(37, 99, 235, 0.18);
  background: linear-gradient(135deg, rgba(37, 99, 235, 0.12) 0%, rgba(16, 185, 129, 0.08) 100%);
  box-shadow: 0 16px 30px rgba(15, 23, 42, 0.06);

  body[theme-mode='dark'] & {
    border-color: rgba(74, 222, 128, 0.2);
    background: linear-gradient(135deg, rgba(18, 54, 46, 0.76) 0%, rgba(18, 39, 55, 0.82) 100%);
    box-shadow: 0 18px 34px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const AuthNoticeBadge = styled.div`
  display: inline-flex; align-items: center; justify-content: center;
  padding: 3px 9px; border-radius: 999px; background: rgba(255, 255, 255, 0.65);
  color: var(--color-text); font-size: 12px; font-weight: 700; margin-bottom: 6px;

  body[theme-mode='dark'] & { color: rgba(241, 245, 249, 0.92); background: rgba(255, 255, 255, 0.12); }
`

const AuthNoticeTitle = styled.div`
  font-size: 17px; font-weight: 700; color: var(--color-text); margin-bottom: 4px;
`

const AuthNoticeText = styled.div`
  color: var(--color-text-2); font-size: 12.5px; line-height: 1.65;

  body[theme-mode='dark'] & { color: rgba(226, 232, 240, 0.78); }

  & + & { margin-top: 4px; }
`

const LegalAgreement = styled.div`
  margin: 8px auto 0; text-align: center; color: var(--color-text-3); font-size: 12px; line-height: 1.7;
`

const LegalLink = styled.a`
  color: var(--color-primary); text-decoration: none;

  &:hover { text-decoration: underline; }
`

const SkipButton = styled(Button)`
  display: block; height: 28px; margin: 2px auto 0; color: var(--color-text-3);
`

/** Sign-in modal; resolves with the action taken ({} when closed or skipped). */
const LoginModal = topViewPopup(
  ID,
  (closed: (result?: LoginResult) => void, options?: { initialTab?: LoginModalTab }) => (
    <LoginDialog initialTab={options?.initialTab} onClosed={closed} />
  )
)

export default LoginModal
