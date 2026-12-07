/**
 * The prompts of the module panels' one-click buttons. Importing past questions skips them: they
 * were sent by a click, not typed.
 */
import { READER_QUICK_PHRASES } from '@renderer/pages/project/references/readerQuickPhrases'
import { MODULE_QUICK_PHRASES } from '@renderer/pages/project/shared/ModuleChatPanel'

export const moduleQuickPrompts = (): string[] =>
  [...Object.values(MODULE_QUICK_PHRASES ?? {}).flat(), ...(READER_QUICK_PHRASES ?? [])].map((phrase) => phrase.prompt)
