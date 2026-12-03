/**
 * The user's avatar and name. The avatar (an emoji or a picture) opens an emoji picker. Signed out,
 * the name is the local display name in settings; signed in, it is the account user name, checked
 * here and then saved on the server.
 */
import EmojiAvatar from '@renderer/components/Avatar/EmojiAvatar'
import useAvatar from '@renderer/hooks/useAvatar'
import { useSettings } from '@renderer/hooks/useSettings'
import AuthService from '@renderer/services/AuthService'
import ImageStorage from '@renderer/services/ImageStorage'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setAvatar } from '@renderer/store/runtime'
import { setUserName } from '@renderer/store/settings'
import { isEmoji } from '@renderer/utils'
import { Avatar, Input, Modal, Popover } from 'antd'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import EmojiPicker from '../EmojiPicker'
import { Center, HStack, VStack } from '../Layout'
import { POPUP_MODAL, topViewPopup, usePopupOpen } from './topViewPopup'

const ID = 'UserPopup'

const NAME_INPUT_STYLE = { width: '100%', textAlign: 'center' } as const

/** Account user name rules, in the order they are reported (each with its message key). */
const ACCOUNT_NAME_RULES: Array<[broken: (name: string) => boolean, messageKey: string]> = [
  [(name) => name === '', 'auth.username_required'],
  [(name) => name.length < 3, 'auth.username_min'],
  [(name) => name.length > 20, 'auth.username_max'],
  [(name) => !/^[a-zA-Z]\w*$/.test(name), 'auth.username_pattern']
]

function UserProfile({ onClosed }: { onClosed: () => void }) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const avatar = useAvatar()
  const { userName } = useSettings()
  const { isLoggedIn, user } = useAppSelector((state) => state.auth)
  const [open, close] = usePopupOpen(ID)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const savedName = isLoggedIn ? user?.username || '' : userName
  const [draft, setDraft] = useState(savedName)
  const contact = isLoggedIn ? user?.phone || user?.email || '' : ''

  const pickEmoji = async (emoji: string) => {
    try {
      await ImageStorage.set('avatar', emoji) // kept across restarts; the store holds the shown one
      dispatch(setAvatar(emoji))
      setPickerOpen(false)
    } catch (error) {
      window.toast.error((error as Error).message)
    }
  }

  const saveAccountName = async (name: string) => {
    const broken = ACCOUNT_NAME_RULES.find(([rule]) => rule(name))
    if (broken) {
      window.toast.error(t(broken[1]))
      return
    }
    setSaving(true)
    try {
      const result = await AuthService.updateUsername(name)
      if (result.success) {
        window.toast.success(t('userPopup.updateSuccess'))
        close()
      } else {
        window.toast.error(result.message || t('userPopup.updateFailed'))
      }
    } finally {
      setSaving(false)
    }
  }

  const save = async () => {
    const name = draft.trim()
    if (!isLoggedIn) {
      dispatch(setUserName(name))
      close()
    } else if (name === savedName) {
      close()
    } else {
      await saveAccountName(name)
    }
  }

  const picture = isEmoji(avatar) ? (
    <EmojiAvatar {...{ size: 80, fontSize: 40 }}>{avatar}</EmojiAvatar>
  ) : (
    <PictureAvatar src={avatar} />
  )

  return (
    <Modal
      {...POPUP_MODAL}
      {...{ open, width: 340, confirmLoading: saving, okText: t('common.save'), cancelText: t('common.cancel') }}
      title={t(isLoggedIn ? 'userPopup.editUsername' : 'settings.general.user_name.label')}
      onOk={() => void save()}
      onCancel={close}
      afterClose={onClosed}>
      <Center mt="8px">
        <VStack gap="10px" alignItems="center">
          <Popover
            {...{ open: pickerOpen, onOpenChange: setPickerOpen, trigger: 'click', placement: 'bottom' }}
            content={<EmojiPicker onEmojiClick={pickEmoji} />}>
            {picture}
          </Popover>
          <AvatarHint>{t('userPopup.avatarHint')}</AvatarHint>
        </VStack>
      </Center>
      <HStack alignItems="flex-start" gap="10px" p="20px 0 0">
        <NameColumn>
          <Input
            {...{
              value: draft,
              maxLength: isLoggedIn ? 20 : 30,
              placeholder: t('settings.general.user_name.placeholder')
            }}
            style={NAME_INPUT_STYLE}
            onChange={(event) => setDraft(event.target.value)}
            onPressEnter={() => void save()}
          />
          {isLoggedIn && <NameHelp>{t('userPopup.usernameHelper')}</NameHelp>}
          {contact && <Contact>{contact}</Contact>}
        </NameColumn>
      </HStack>
    </Modal>
  )
}

const NameColumn = styled.div`
  display: flex; flex-direction: column; gap: 10px;
  width: 100%;
`

const AvatarHint = styled.div`
  color: var(--color-text-3); font-size: 12px; line-height: 1.6; text-align: center;
`

const NameHelp = styled.div`
  color: var(--color-text-2); font-size: 12px; line-height: 1.7;
`

const Contact = styled.div`
  color: var(--color-text-3); font-size: 12px; text-align: center;
`

const PictureAvatar = styled(Avatar)`
  width: 80px; height: 80px;
  cursor: pointer; transition: opacity 0.3s ease;
  &:hover { opacity: 0.8; }
`

const UserPopup = topViewPopup(ID, (closed) => <UserProfile onClosed={closed} />)

export default UserPopup
