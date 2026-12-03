/**
 * Boot of a secondary window, called by its entry module once the styles are imported.
 *
 * In this order: the logger learns which window it runs in, `prepare` runs (the mini window sets up its
 * key-value storage here), the React root is made on #root, then the app module loads and renders.
 * `storeSync` says whether the window follows the main window's store, and whether that starts before
 * the first render (loaded together with the app) or right after it.
 */
import { loggerService } from '@logger'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'

type AppModule = Promise<{ default: ComponentType }>

interface MountOptions {
  source: string
  app: () => AppModule
  storeSync: 'before-render' | 'after-render' | 'none'
  prepare?: () => void
}

const storeSyncService = async () => (await import('@renderer/services/StoreSyncService')).default

export function mountWindow({ source, app, storeSync, prepare }: MountOptions): Promise<void> {
  loggerService.initWindowSource(source)
  prepare?.()
  const root = createRoot(document.getElementById('root') as HTMLElement)

  const start = async () => {
    if (storeSync === 'before-render') {
      const [sync, { default: App }] = await Promise.all([storeSyncService(), app()])
      sync.subscribe()
      root.render(<App />)
      return
    }
    const { default: App } = await app()
    root.render(<App />)
    if (storeSync === 'after-render') (await storeSyncService()).subscribe()
  }
  return start()
}
