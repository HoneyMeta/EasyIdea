import EnterpriseService from '@renderer/services/EnterpriseService'
import { useAppSelector } from '@renderer/store'
import { App, Button, Descriptions, Form, Input, List, Modal, Space, Tag, Typography } from 'antd'
import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { topViewPopup, usePopupOpen } from '../Popups/topViewPopup'

type Mode = 'activate' | 'status'

interface Props {
  mode: Mode
  onClosed: () => void
}

const ID = 'EnterpriseActivationModal'

const EnterpriseDialog: React.FC<Props> = ({ mode, onClosed }) => {
  const { t } = useTranslation()
  const enterprise = useAppSelector((state) => state.enterprise)
  const user = useAppSelector((state) => state.auth.user)
  const [open, close] = usePopupOpen(ID)
  const [loading, setLoading] = useState(false)
  const [form] = Form.useForm<{ licenseKey: string }>()
  const { message } = App.useApp()
  const showError = (error: unknown) => error instanceof Error && message.error(error.message)

  const title = useMemo(() => {
    return mode === 'activate' ? t('enterprise.activate_title') : t('enterprise.status_title')
  }, [mode, t])

  const activationStatusLabel = useMemo(() => {
    switch (enterprise.activationStatus) {
      case 'active':
        return t('enterprise.activation_status.active')
      case 'unbound':
        return t('enterprise.activation_status.unbound')
      default:
        return t('enterprise.activation_status.inactive')
    }
  }, [enterprise.activationStatus, t])

  const handleActivate = async () => {
    try {
      const values = await form.validateFields()
      setLoading(true)
      await EnterpriseService.activateEnterprise(values.licenseKey)
      message.success(t('enterprise.activate_success'))
      close()
    } catch (error) {
      showError(error)
    } finally {
      setLoading(false)
    }
  }

  const handleUnbind = async () => {
    try {
      setLoading(true)
      await EnterpriseService.unbindEnterprise()
      message.success(t('enterprise.unbind_success'))
      close()
    } catch (error) {
      showError(error)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open={open} width={520} title={title} onCancel={close} afterClose={onClosed} footer={null} centered>
      {mode === 'activate' ? (
        <Form form={form} layout="vertical" onFinish={handleActivate}>
          <Typography.Paragraph type="secondary">{t('enterprise.activate_hint')}</Typography.Paragraph>
          <Form.Item
            name="licenseKey"
            label={t('enterprise.license_key')}
            rules={[{ required: true, message: t('enterprise.license_key_required') }]}>
            <Input size="large" placeholder={t('enterprise.license_key_placeholder')} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block size="large" loading={loading}>
            {t('enterprise.activate_now')}
          </Button>
        </Form>
      ) : (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Descriptions column={1} bordered size="small">
            <Descriptions.Item label={t('enterprise.organization')}>
              {enterprise.organizationSummary?.name || '--'}
            </Descriptions.Item>
            <Descriptions.Item label={t('enterprise.status')}>
              <StatusTag color={enterprise.activationStatus === 'active' ? 'green' : 'default'}>
                {activationStatusLabel}
              </StatusTag>
            </Descriptions.Item>
            <Descriptions.Item label={t('enterprise.license')}>
              {enterprise.seatBinding?.licenseMasked || '--'}
            </Descriptions.Item>
            <Descriptions.Item label={t('enterprise.binding_account')}>
              {user?.username
                ? `${user.username}${enterprise.organizationSummary?.role ? ` / ${enterprise.organizationSummary.role}` : ''}`
                : '--'}
            </Descriptions.Item>
            <Descriptions.Item label={t('enterprise.seat_info')}>
              {enterprise.organizationSummary
                ? `${enterprise.organizationSummary.activeSeatCount}/${enterprise.organizationSummary.seatLimit}`
                : '--'}
            </Descriptions.Item>
            <Descriptions.Item label={t('enterprise.expires_at')}>{enterprise.expiresAt || '--'}</Descriptions.Item>
          </Descriptions>
          <div>
            <SectionTitle>{t('enterprise.managed_models')}</SectionTitle>
            <List
              bordered
              locale={{ emptyText: t('enterprise.no_managed_models') }}
              dataSource={enterprise.managedModels}
              renderItem={(model) => (
                <List.Item>
                  <Space direction="vertical" size={2}>
                    <span>{model.name}</span>
                    <Typography.Text type="secondary">{model.id}</Typography.Text>
                  </Space>
                </List.Item>
              )}
            />
          </div>
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Button onClick={() => void EnterpriseService.syncEnterpriseState()}>{t('enterprise.refresh')}</Button>
            <Button danger loading={loading} onClick={handleUnbind}>
              {t('enterprise.unbind')}
            </Button>
          </Space>
        </Space>
      )}
    </Modal>
  )
}

const SectionTitle = styled.div`
  margin-bottom: 8px; font-weight: 500;
`

const StatusTag = styled(Tag)`
  margin-inline-end: 0;
`

/** Enterprise licence activation, or the status of the bound licence; resolves {} once closed. */
const EnterpriseActivationModal = topViewPopup(ID, (closed, mode: Mode = 'activate') => (
  <EnterpriseDialog mode={mode} onClosed={closed} />
))

export default EnterpriseActivationModal
