import { useI18n } from '../contexts/I18nContext'
import type { KeyboardShortcut } from '../hooks/useKeyboardShortcuts'
import { formatShortcutKey } from '../hooks/useKeyboardShortcuts'

interface KeyboardShortcutsHelpProps {
  shortcuts: KeyboardShortcut[]
  hint?: string
  onClose: () => void
}

export default function KeyboardShortcutsHelp({ shortcuts, hint, onClose }: KeyboardShortcutsHelpProps) {
  const { t } = useI18n()

  // Group shortcuts by category
  const groupedShortcuts = shortcuts.reduce(
    (acc, shortcut) => {
      if (!acc[shortcut.category]) {
        acc[shortcut.category] = []
      }
      acc[shortcut.category].push(shortcut)
      return acc
    },
    {} as Record<string, KeyboardShortcut[]>
  )

  // Translate category names
  const categoryTranslations: Record<string, string> = {
    General: t.keyboardShortcuts.general,
    Navigation: t.keyboardShortcuts.navigation,
    Tour: t.keyboardShortcuts.tour,
    View: t.keyboardShortcuts.view
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="glass m-4 max-h-[80vh] w-full max-w-2xl overflow-auto rounded-lg shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="glass-heavy sticky top-0 flex items-center justify-between border-border-subtle border-b px-6 py-4">
          <div>
            <h2 className="font-heading text-text-primary text-xl">{t.keyboardShortcuts.title}</h2>
            <p className="mt-1 text-text-muted text-xs">{hint || t.keyboardShortcuts.toggleHint}</p>
          </div>
          <button onClick={onClose} className="text-text-muted transition-colors hover:text-text-primary">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Shortcuts list */}
        <div className="space-y-6 p-6">
          {Object.entries(groupedShortcuts).map(([category, categoryShortcuts]) => (
            <div key={category}>
              <h3 className="mb-3 font-semibold text-accent text-sm uppercase tracking-wider">
                {categoryTranslations[category] ?? category}
              </h3>
              <div className="space-y-2">
                {categoryShortcuts.map((shortcut, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between rounded px-3 py-2 transition-colors hover:bg-elevated">
                    <span className="text-sm text-text-secondary">{shortcut.description}</span>
                    <kbd className="kbd">{formatShortcutKey(shortcut)}</kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="glass-heavy sticky bottom-0 border-border-subtle border-t px-6 py-3 text-center">
          <p className="text-text-muted text-xs">{t.keyboardShortcuts.closeHint}</p>
        </div>
      </div>
    </div>
  )
}
