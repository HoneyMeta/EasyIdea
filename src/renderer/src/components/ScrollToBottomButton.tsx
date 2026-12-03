import { ArrowDown } from '@phosphor-icons/react'
import type { FC } from 'react'
import styled from 'styled-components'

interface ScrollToBottomButtonProps {
  label: string
  onClick: () => void
  visible: boolean
}

const ScrollToBottomButton: FC<ScrollToBottomButtonProps> = ({ label, onClick, visible }) => {
  return (
    <Button
      type="button"
      aria-hidden={!visible}
      aria-label={label}
      tabIndex={visible ? 0 : -1}
      title={label}
      $visible={visible}
      onClick={onClick}>
      <ArrowDown size={22} weight="regular" />
    </Button>
  )
}

const Button = styled.button<{ $visible: boolean }>`
  position: absolute; left: 50%; bottom: 14px; width: 38px; height: 38px;
  border: 1px solid var(--color-border); border-radius: 999px;
  background: color-mix(in srgb, var(--color-background) 92%, white 8%);
  color: var(--color-text); box-shadow: 0 8px 22px rgba(0, 0, 0, 0.14); display: inline-flex;
  align-items: center; justify-content: center; opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  pointer-events: ${({ $visible }) => ($visible ? 'auto' : 'none')};
  transform: translateX(-50%) translateY(${({ $visible }) => ($visible ? '0' : '8px')})
    scale(${({ $visible }) => ($visible ? 1 : 0.96)});
  transition: opacity 160ms ease, transform 160ms ease, background 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
  z-index: 5; cursor: pointer;

  &:hover {
    background: var(--color-background-soft); border-color: var(--color-border-soft);
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.18); transform: translateX(-50%) translateY(0) scale(1.04);
  }

  &:active { transform: translateX(-50%) translateY(0) scale(0.98); }

  .researchclaw-chat & {
    border-color: var(--researchclaw-bubble-assistant-border);
    background: var(--researchclaw-bubble-assistant-bg);
    color: var(--researchclaw-bubble-assistant-text); box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12);
  }
`

export default ScrollToBottomButton
