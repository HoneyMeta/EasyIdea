import { handleChatPaste, type PasteTarget } from '@renderer/services/PasteService'
import { useCallback } from 'react'

/** A chat input's draft and attachment list, plus the paste rules of `PasteTarget`. */
export type ChatPasteSetup = Omit<PasteTarget, 'afterLongText'> & {
  draft: string
  setDraft: (draft: string) => void
  /** Lets the input measure itself again after a long text became an attachment. */
  onResize?: () => void
}

/** Paste handling for a chat input (see `handleChatPaste`); resolves true when it took the paste over. */
export function usePasteHandler({ draft, setDraft, onResize, ...rules }: ChatPasteSetup) {
  const onPaste = useCallback(
    (event: ClipboardEvent) =>
      handleChatPaste(event, {
        ...rules,
        afterLongText: () => {
          // the draft stays as it was; give the input a moment before it measures itself again
          if (draft) setDraft(draft)
          setTimeout(() => onResize?.(), 50)
        }
      }),
    [draft, setDraft, onResize, rules]
  )

  return { handlePaste: onPaste }
}
