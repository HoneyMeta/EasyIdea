/**
 * Dialog for adding an image: upload a file (an image under 10 MB, saved with the note's assets) or
 * embed an image address. Hands the address to insert to onImageSelect.
 */
import { Link, SpinnerGap, Tray, Upload as UploadIcon } from '@phosphor-icons/react'
import { saveImageFileToNoteAssets } from '@renderer/services/NoteAssetStorageService'
import { Button, Flex, Input, message, Modal, Spin, Tabs, Upload } from 'antd'
import type { RcFile } from 'antd/es/upload'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

/** `assetDirectory`: folder the uploaded image is saved to; `noteId`: note it belongs to, for the default folder. */
type ImageUploaderProps = { visible: boolean; onImageSelect(url: string): void; onClose(): void } & Partial<
  Record<'assetDirectory' | 'noteId', string>
>

const MAX_MEGABYTES = 10

const Pane = styled.div`
  display: flex; flex-direction: column; padding: 24px 0;
`

const clearButtonStyle = { border: '1px solid #dadce0', borderRadius: '4px', color: '#3c4043', background: '#ffffff' }

export const ImageUploader: FC<ImageUploaderProps> = ({ onImageSelect, visible, onClose, assetDirectory, noteId }) => {
  const t = useTranslation().t
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const say = (key: string) => t(`richEditor.imageUploader.${key}`)

  /** antd calls this instead of uploading; returning false keeps antd from uploading itself. */
  const takeFile = async (file: RcFile) => {
    setBusy(true)
    try {
      if (!file.type.startsWith('image/')) {
        message.error(say('invalidType'))
        return false
      }
      if (file.size / 1024 / 1024 >= MAX_MEGABYTES) {
        message.error(say('tooLarge'))
        return false
      }
      const saved = await saveImageFileToNoteAssets({ file, assetDirectory, noteId })
      onImageSelect(saved.renderUri)
      message.success(say('uploadSuccess'))
      onClose()
    } catch {
      message.error(say('uploadError'))
    } finally {
      setBusy(false)
    }
    return false
  }

  const embed = () => {
    const url = address.trim()
    if (!url) {
      message.error(say('urlRequired'))
      return
    }
    try {
      new URL(url)
    } catch {
      message.error(say('invalidUrl'))
      return
    }
    onImageSelect(url)
    message.success(say('embedSuccess'))
    setAddress('')
    onClose()
  }

  const dismiss = () => {
    setAddress('')
    onClose()
  }

  const uploadPane = (
    <Pane>
      <Upload.Dragger
        accept="image/*"
        showUploadList={false}
        beforeUpload={takeFile}
        customRequest={() => {}}
        disabled={busy}>
        {busy ? (
          <>
            <Spin indicator={<SpinnerGap className="anticon-spin" style={{ fontSize: 24 }} />} />
            <p className="ant-upload-text">{say('uploading')}</p>
            <p className="ant-upload-hint">{say('processing')}</p>
          </>
        ) : (
          <>
            <p className="ant-upload-drag-icon">
              <Tray />
            </p>
            <p className="ant-upload-text">{say('uploadText')}</p>
            <p className="ant-upload-hint">{say('uploadHint')}</p>
          </>
        )}
      </Upload.Dragger>
    </Pane>
  )

  const addressPane = (
    <Pane>
      <Flex gap={12} justify="center">
        <Input
          placeholder={say('urlPlaceholder')}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          onPressEnter={embed}
          prefix={<Link style={{ color: '#999' }} />}
          style={{ flex: 1 }}
        />
        <Button onClick={() => setAddress('')} style={clearButtonStyle}>
          {t('common.clear')}
        </Button>
        <Button type="primary" onClick={embed} disabled={!address.trim()}>
          {say('embedImage')}
        </Button>
      </Flex>
    </Pane>
  )

  const tabs = [
    {
      key: 'upload',
      label: (
        <div>
          <UploadIcon size={18} style={{ marginRight: 8 }} />
          {say('upload')}
        </div>
      ),
      children: uploadPane
    },
    {
      key: 'url',
      label: (
        <span>
          <Link style={{ marginRight: 8 }} />
          {say('embedLink')}
        </span>
      ),
      children: addressPane
    }
  ]

  return (
    <Modal title={say('title')} open={visible} onCancel={dismiss} footer={null} width={600} centered>
      <Tabs defaultActiveKey="upload" items={tabs} size="large" />
    </Modal>
  )
}
