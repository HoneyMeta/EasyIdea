import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface ImageFilePreviewProps {
  name?: string
  src: string
}

const ImageFilePreview: FC<ImageFilePreviewProps> = ({ name, src }) => {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)

  return (
    <ImagePreviewShell>
      <ImagePreviewCanvas>
        {failed ? (
          <ImagePreviewError>{t('moduleChat.imagePreview.loadFailed')}</ImagePreviewError>
        ) : (
          <PreviewImage alt={name || 'image'} src={src} onError={() => setFailed(true)} />
        )}
      </ImagePreviewCanvas>
      {name ? <ImagePreviewCaption>{name}</ImagePreviewCaption> : null}
    </ImagePreviewShell>
  )
}

const ImagePreviewShell = styled.div`
  display: flex; height: 100%; min-height: 0; flex-direction: column; overflow: hidden;
  background:
    linear-gradient(45deg, rgba(148, 163, 184, 0.13) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(148, 163, 184, 0.13) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(148, 163, 184, 0.13) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(148, 163, 184, 0.13) 75%);
  background-color: var(--color-bg-1); background-position: 0 0, 0 10px, 10px -10px, -10px 0;
  background-size: 20px 20px;
`

const ImagePreviewCanvas = styled.div`
  display: flex; min-height: 0; flex: 1; align-items: center; justify-content: center; padding: 28px;
`

const PreviewImage = styled.img`
  display: block; max-width: 100%; max-height: 100%; object-fit: contain;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
`

const ImagePreviewCaption = styled.div`
  overflow: hidden; border-top: 1px solid var(--color-border); background: var(--color-bg-1);
  color: var(--color-text-2); font-size: 12px; line-height: 36px; padding: 0 14px; text-align: center;
  text-overflow: ellipsis; white-space: nowrap;
`

const ImagePreviewError = styled.div`
  border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg-1);
  color: var(--color-text-2); font-size: 13px; padding: 12px 16px;
`

export default ImageFilePreview
