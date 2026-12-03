/**
 * "API keys" dialog of a model provider: every key with its own check, edit and delete buttons,
 * plus "add", "check all" and "remove failed keys". Opened with ApiKeyListPopup.show().
 */
import { Plus } from '@phosphor-icons/react'
import { DeleteIcon } from '@renderer/components/Icons'
import { StreamlineGoodHealthAndWellBeing } from '@renderer/components/Icons/SVGIcon'
import Scrollbar from '@renderer/components/Scrollbar'
import { TopView } from '@renderer/components/TopView'
import { useProvider } from '@renderer/hooks/useProvider'
import { SettingHelpText } from '@renderer/pages/settings'
import type { ApiKeyWithStatus } from '@renderer/types/healthCheck'
import { HealthStatus } from '@renderer/types/healthCheck'
import { Button, Card, Flex, List, Modal, Popconfirm, Space, Tooltip, Typography } from 'antd'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import ApiKeyRow from './ApiKeyRow'
import { deleteConfirmation, IconAction, quickTip } from './parts'
import { useApiKeys } from './useApiKeys'

const TOP_VIEW_ID = 'ApiKeyListPopup'
const TIGHT = { gap: 0 }
const SPACED = { gap: 6 }

/** The bordered card around the rows, the scroll area inside it and the "no key" line. */
const LIST_CARD = {
  card: { marginBottom: '5px', border: '0.5px solid var(--color-border)' },
  body: { padding: 0 },
  scroll: { maxHeight: '60vh', overflowX: 'hidden' as const },
  empty: { display: 'block', padding: '4px 11px' }
}

function KeyList({ providerId, withChecks }: { providerId: string; withChecks: boolean }) {
  const { t } = useTranslation()
  const source = useProvider(providerId)
  const provider = source.provider
  const keys = useApiKeys(provider, source.updateProvider)
  // a key being added, shown below the saved ones until it is saved
  const [draft, setDraft] = useState<{ id: string } | null>(null)

  const blankRow: ApiKeyWithStatus = { key: '', status: HealthStatus.NOT_CHECKED, checking: false }
  const rows = draft ? [...keys.keys, blankRow] : keys.keys
  const locked = keys.isChecking || draft !== null
  const topTip = (title: string) => quickTip(title, { placement: 'top' })

  const rowFor = (status: ApiKeyWithStatus, index: number) => {
    const isNew = draft !== null && index === rows.length - 1
    const update = (key: string) => {
      if (!isNew) return keys.updateKey(index, key)
      const added = keys.addKey(key)
      if (added.isValid) setDraft(null)
      return added
    }
    return (
      <ApiKeyRow
        key={isNew ? draft.id : index}
        keyStatus={status}
        withCheck={withChecks}
        isNew={isNew}
        onUpdate={update}
        onRemove={() => (isNew ? setDraft(null) : keys.removeKey(index))}
        onCheck={() => keys.checkKey(index)}
      />
    )
  }

  const bulkActions = (
    <Space style={TIGHT}>
      <Popconfirm {...deleteConfirmation(t)} onConfirm={keys.removeFailed}>
        <Tooltip {...topTip(t('settings.provider.remove_invalid_keys'))}>
          <Button type="text" danger disabled={locked} icon={<DeleteIcon size={16} className="lucide-custom" />} />
        </Tooltip>
      </Popconfirm>
      <IconAction
        tip={topTip(t('settings.provider.check_all_keys'))}
        icon={<StreamlineGoodHealthAndWellBeing size="1.2em" />}
        onClick={keys.checkAll}
        disabled={locked}
      />
    </Space>
  )

  return (
    <Frame>
      <Card size="small" type="inner" styles={{ body: LIST_CARD.body }} style={LIST_CARD.card}>
        {rows.length === 0 && (
          <Typography.Text type="secondary" style={LIST_CARD.empty}>
            {t('error.no_api_key')}
          </Typography.Text>
        )}
        {rows.length > 0 && (
          <Scrollbar style={LIST_CARD.scroll}>
            <List size="small" dataSource={rows} renderItem={rowFor} />
          </Scrollbar>
        )}
      </Card>
      <Flex dir="row" justify="space-between" align="center" style={{ marginTop: 15 }}>
        <SettingHelpText>{t('settings.provider.api_key.tip')}</SettingHelpText>
        <Space style={SPACED}>
          {withChecks && keys.keys.length > 1 && bulkActions}
          <Button
            type="primary"
            icon={<Plus size={16} />}
            autoFocus={!provider.apiKey && provider.enabled}
            disabled={locked}
            onClick={() => setDraft({ id: Date.now().toString() })}>
            {t('common.add')}
          </Button>
        </Space>
      </Flex>
    </Frame>
  )
}

type ShowParams = {
  providerId: string
  title?: string
  /** Show the per-key and "check all" checks (on by default). */
  showHealthCheck?: boolean
  /** Only model providers have key lists; kept so the callers' calls stay valid. */
  providerType?: 'llm'
}

function KeyListDialog({ providerId, title, showHealthCheck = true, onClosed }: ShowParams & { onClosed: () => void }) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(true)
  return (
    <Modal
      centered
      width={600}
      footer={null}
      title={title || t('settings.provider.api.key.list.title')}
      open={visible}
      onCancel={() => setVisible(false)}
      afterClose={onClosed}
      transitionName={'animation-move-down'}>
      <KeyList providerId={providerId} withChecks={showHealthCheck} />
    </Modal>
  )
}

const Frame = styled.div`
  padding: 15px 0;
`

const ApiKeyListPopup = {
  hide: () => TopView.hide(TOP_VIEW_ID),
  /** Opens the dialog; resolves with null once it has closed. */
  show: (params: ShowParams) =>
    new Promise<null>((resolve) => {
      const closed = () => {
        resolve(null)
        TopView.hide(TOP_VIEW_ID)
      }
      TopView.show(<KeyListDialog {...params} onClosed={closed} />, TOP_VIEW_ID)
    })
}

export default ApiKeyListPopup
