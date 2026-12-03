/**
 * One key of the list: masked, with its check result and buttons to check, edit and delete it; or,
 * while edited (a new key starts that way), a password field with save and cancel.
 */
import { Check, Minus, X } from '@phosphor-icons/react'
import { HealthStatusIndicator } from '@renderer/components/HealthStatusIndicator'
import { EditIcon } from '@renderer/components/Icons'
import { StreamlineGoodHealthAndWellBeing } from '@renderer/components/Icons/SVGIcon'
import type { ApiKeyWithStatus } from '@renderer/types/healthCheck'
import { maskApiKey } from '@renderer/utils/api'
import type { InputRef } from 'antd'
import { Button, Flex, Input, List, Popconfirm, Tooltip, Typography } from 'antd'
import { memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { deleteConfirmation, IconAction, quickTip } from './parts'
import type { KeyEditResult } from './useApiKeys'

interface RowProps {
  keyStatus: ApiKeyWithStatus
  onUpdate(key: string): KeyEditResult
  onRemove(): void
  onCheck(): Promise<void>
  /** Offer the per-key check (on by default). */
  withCheck?: boolean
  /** A row added with "Add" that has not been saved yet. */
  isNew?: boolean
}

const PASSWORD_STYLE = { flex: 1, fontSize: '14px', marginLeft: '-10px' }
const ROW_GAP = { gap: '10px' }
const SAVE_ICON = <Check size={16} />

function ApiKeyRow({ keyStatus, onUpdate, onRemove, onCheck, withCheck = true, isNew = false }: RowProps) {
  const { t } = useTranslation()
  const stored = keyStatus.key
  const blank = !stored.trim()
  const [editing, setEditing] = useState(isNew || blank)
  const [draft, setDraft] = useState(stored)
  const field = useRef<InputRef>(null)
  const busy = Boolean(keyStatus.checking)

  useEffect(() => {
    if (editing) field.current?.focus()
  }, [editing])

  const save = () => {
    const result = onUpdate(draft)
    if (result.isValid) setEditing(false)
    else window.toast.warning(result.error)
  }
  // a row that never held a key goes away; a saved key gets its old value back
  const cancel = () => {
    if (isNew || blank) return onRemove()
    setDraft(stored)
    setEditing(false)
  }
  const startEditing = () => {
    if (busy) return
    setDraft(stored)
    setEditing(true)
  }

  if (editing) {
    const changed = draft.trim() !== stored.trim()
    return (
      <List.Item>
        <Line style={ROW_GAP}>
          <Input.Password
            ref={field}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPressEnter={save}
            placeholder={t('settings.provider.api.key.new_key.placeholder')}
            style={PASSWORD_STYLE}
            spellCheck={false}
            disabled={busy}
          />
          <Flex align="center" gap={0}>
            <IconAction
              tip={{ title: t('common.save') }}
              primary={changed}
              icon={SAVE_ICON}
              onClick={save}
              disabled={busy}
            />
            <IconAction tip={{ title: t('common.cancel') }} icon={<X size={16} />} onClick={cancel} disabled={busy} />
          </Flex>
        </Line>
      </List.Item>
    )
  }

  const { status, latency, error, model } = keyStatus
  const fullKey = (
    <Typography.Text style={{ color: 'white' }} copyable={{ text: stored }}>
      {stored}
    </Typography.Text>
  )
  return (
    <List.Item>
      <Line style={ROW_GAP}>
        {/* the full key is only in the tooltip, and the tooltip is unmounted once hidden */}
        <Tooltip title={fullKey} mouseEnterDelay={0.5} placement="top" destroyOnHidden>
          <span style={{ cursor: 'help' }}>{maskApiKey(stored)}</span>
        </Tooltip>
        <Flex align="center" gap={10}>
          <HealthStatusIndicator results={[{ status, latency, error, label: model?.name }]} loading={false} />
          <Flex align="center" gap={0}>
            {withCheck && (
              <IconAction
                tip={quickTip(t('settings.provider.check'))}
                icon={<StreamlineGoodHealthAndWellBeing size={18} isActive={busy} />}
                onClick={onCheck}
                disabled={busy}
              />
            )}
            <IconAction
              tip={quickTip(t('common.edit'))}
              icon={<EditIcon size={16} />}
              onClick={startEditing}
              disabled={busy}
            />
            <Popconfirm {...deleteConfirmation(t)} onConfirm={onRemove} disabled={busy}>
              <Tooltip {...quickTip(t('common.delete'))}>
                <Button type="text" icon={<Minus size={16} />} disabled={busy} />
              </Tooltip>
            </Popconfirm>
          </Flex>
        </Flex>
      </Line>
    </List.Item>
  )
}

const Line = styled(Flex)`
  flex: 1; justify-content: space-between; align-items: center;
`

export default memo(ApiKeyRow)
