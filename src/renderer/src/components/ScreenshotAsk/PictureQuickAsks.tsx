/**
 * One-click questions for a chat input that holds a picture and no text yet: explain it, turn its formulas
 * into LaTeX, take over its table or its text, translate it. A click sends the picture with that question.
 */
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

/** in the order they show; texts are `screenshot.quick.<key>_label` and `_prompt` */
export const PICTURE_QUICK_ASKS = ['explain', 'latex', 'table', 'text', 'translate'] as const

interface Props {
  hasImage: boolean
  /** the input's text: the questions leave as soon as the user types their own */
  draft: string
  disabled?: boolean
  onAsk: (prompt: string) => void
}

export const showsPictureQuickAsks = ({ hasImage, draft }: Pick<Props, 'hasImage' | 'draft'>) =>
  hasImage && draft.trim().length === 0

export default function PictureQuickAsks({ hasImage, draft, disabled, onAsk }: Props) {
  const { t } = useTranslation()
  if (!showsPictureQuickAsks({ hasImage, draft })) return null

  return (
    <Row role="group" aria-label={t('screenshot.quick.title')} data-testid="picture-quick-asks">
      {PICTURE_QUICK_ASKS.map((key) => (
        <Chip
          key={key}
          type="button"
          disabled={disabled}
          title={t(`screenshot.quick.${key}_prompt`)}
          onClick={() => onAsk(t(`screenshot.quick.${key}_prompt`))}>
          {t(`screenshot.quick.${key}_label`)}
        </Chip>
      ))}
    </Row>
  )
}

const Row = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 0 6px; -webkit-app-region: no-drag;
`

const Chip = styled.button`
  padding: 5px 10px; border: 1px solid var(--color-border); border-radius: 999px;
  background: var(--color-background); color: var(--color-text);
  font-size: 12px; line-height: 1.2; white-space: nowrap; cursor: pointer; transition: all 0.15s ease;
  &:hover:not(:disabled) { border-color: var(--color-primary); color: var(--color-primary); }
  &:disabled { opacity: 0.5; cursor: default; }
`
