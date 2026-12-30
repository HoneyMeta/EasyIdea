/**
 * A short note beside a chat input's attachments when a picture is attached but the model the message goes
 * to cannot see pictures, with a button that lists the models that can. Sending stays possible.
 */
import { isValidModel } from '@renderer/config/models/utils'
import { isVisionModel } from '@renderer/config/models/vision'
import type { Model } from '@renderer/types'
import { imageExts } from '@shared/config/constant'
import { ImageOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MiniDefaultModelButton from '../../windows/mini/home/components/MiniDefaultModelButton'

/** Whether any of the attachments is a picture (module attachments say so by type, files also by extension). */
export function hasImageAttachment(items: ReadonlyArray<{ type?: string; ext?: string }>): boolean {
  return items.some((item) => item.type === 'image' || (!!item.ext && imageExts.includes(item.ext.toLowerCase())))
}

/** Whether the note shows: a picture is attached and the model is known not to see pictures. */
export function needsVisionHint(model: Model | null | undefined, hasImage: boolean): model is Model {
  return hasImage && isValidModel(model) && !isVisionModel(model)
}

interface Props {
  /** the model the message goes to; nothing shows without one */
  model: Model | null | undefined
  hasImage: boolean
  onSelectModel: (model: Model) => void
  className?: string
}

export default function VisionModelHint({ model, hasImage, onSelectModel, className }: Props) {
  const { t } = useTranslation()
  if (!needsVisionHint(model, hasImage)) return null

  return (
    <Hint className={className} role="status" data-testid="vision-model-hint">
      <ImageOff size={13} strokeWidth={1.8} />
      <span>{t('screenshot.vision_hint.text')}</span>
      <MiniDefaultModelButton
        model={model}
        onSelectModel={onSelectModel}
        modelFilter={isVisionModel}
        emptyText={t('screenshot.vision_hint.no_models')}>
        <SwitchLink type="button">{t('screenshot.vision_hint.switch')}</SwitchLink>
      </MiniDefaultModelButton>
    </Hint>
  )
}

const Hint = styled.div`
  /* one running line of text: in a narrow panel the icon stays with the first word */
  padding: 2px 2px 4px; font-size: 12px; line-height: 1.5; color: var(--color-warning, #d48806);
  > svg { display: inline; vertical-align: -2px; margin-right: 6px; }
  > span { margin-right: 6px; }
`

const SwitchLink = styled.button`
  padding: 0; border: none; background: none; font: inherit; color: var(--color-primary);
  cursor: pointer; text-decoration: underline; text-underline-offset: 2px; -webkit-app-region: no-drag;
  &:hover { opacity: 0.8; }
`
