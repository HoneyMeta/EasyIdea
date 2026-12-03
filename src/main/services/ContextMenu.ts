import type { ContextMenuParams, MenuItemConstructorOptions, WebContents } from 'electron'
import { Menu } from 'electron'

import { isDev } from '../constant'
import { t } from '../utils/locales'

const SEPARATOR: MenuItemConstructorOptions = { type: 'separator' }

/** Copy / paste / cut, shown only where they make sense. */
function clipboardItems(params: ContextMenuParams): MenuItemConstructorOptions[] {
  const selected = params.selectionText.trim().length > 0
  const { canCopy, canPaste, canCut } = params.editFlags

  const items: MenuItemConstructorOptions[] = [
    {
      id: 'copy',
      role: 'copy',
      label: t('common.copy'),
      enabled: canCopy && selected,
      visible: params.isEditable || selected
    },
    { id: 'paste', role: 'paste', label: t('common.paste'), enabled: canPaste, visible: params.isEditable },
    { id: 'cut', role: 'cut', label: t('common.cut'), enabled: canCut && selected, visible: params.isEditable }
  ]
  // A role makes Electron ignore `enabled` (electron/electron#13554), so disabled items lose theirs.
  for (const item of items) {
    if (item.enabled === false) item.role = undefined
  }
  return items.filter((item) => item.visible !== false)
}

/** Spelling suggestions for a misspelled word under the cursor, followed by "Learn Spelling". */
function spellingItems(params: ContextMenuParams, contents: WebContents): MenuItemConstructorOptions[] {
  const word = params.misspelledWord
  if (!params.selectionText || !word) return []

  const applicable = Boolean(params.isEditable && word)
  const guesses: MenuItemConstructorOptions[] =
    params.dictionarySuggestions.length === 0
      ? [{ id: 'dictionarySuggestions', label: 'No Guesses Found', visible: true, enabled: false }]
      : params.dictionarySuggestions.map((suggestion) => ({
          id: 'dictionarySuggestions',
          label: suggestion,
          visible: applicable,
          click: () => contents.replaceMisspelling(suggestion)
        }))

  const learn: MenuItemConstructorOptions = {
    id: 'learnSpelling',
    label: '&Learn Spelling',
    visible: applicable,
    click: () => contents.session.addWordToSpellCheckerDictionary(word)
  }
  return [...guesses, SEPARATOR, learn, SEPARATOR]
}

class ContextMenu {
  /**
   * Shows the standard edit menu on right-click in `contents`. Nothing appears where no clipboard
   * action applies; `shouldSuppress` lets a page take over the right-click entirely.
   */
  contextMenu(contents: WebContents, options: { shouldSuppress?: () => boolean } = {}) {
    contents.on('context-menu', (_event, params) => {
      if (options.shouldSuppress?.()) return

      const clipboard = clipboardItems(params)
      if (clipboard.length === 0) return

      const developer: MenuItemConstructorOptions[] = isDev
        ? [{ id: 'inspect', label: t('common.inspect'), enabled: true, click: () => contents.toggleDevTools() }]
        : []
      Menu.buildFromTemplate([...spellingItems(params, contents), ...clipboard, ...developer]).popup()
    })
  }
}

export const contextMenu = new ContextMenu()
