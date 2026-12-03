import { useCallback, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import type { DocxEditorController } from '../controller'

/** Re-render on every controller UI notification (rAF-throttled by the controller). */
export function useEditorVersion(controller: DocxEditorController | null): number {
  const subscribe = useCallback(
    (listener: () => void) => (controller ? controller.subscribeUi(listener) : () => undefined),
    [controller]
  )
  const getSnapshot = useCallback(() => controller?.version ?? -1, [controller])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Translator scoped to `writing.docxEditor.*`. */
export function useT(): (key: string, options?: Record<string, unknown>) => string {
  const { t } = useTranslation(undefined, { keyPrefix: 'writing.docxEditor' })
  return useCallback((key: string, options?: Record<string, unknown>) => t(key, options) as string, [t])
}
