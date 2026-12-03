// Creates the Redux store before the store sync below starts dispatching into it.
import './store'

import { loggerService } from '@logger'

import { reportStartupDiagnostics } from './services/StartupDiagnosticsService'
import storeSyncService from './services/StoreSyncService'
import { claimStoreWriter } from './store/windowPersistence'
import { WindowMemory } from './utils/windowMemory'

loggerService.initWindowSource('mainWindow')

function initKeyv() {
  window.keyv = new WindowMemory()
}

function initStoreSync() {
  storeSyncService.subscribe()
}

// 自嵌副本（见 index.html 守卫）不做任何初始化
if (!(window as unknown as { __EASYIDEA_EMBEDDED_DUPLICATE__?: boolean }).__EASYIDEA_EMBEDDED_DUPLICATE__) {
  // the main window alone saves the persisted store
  claimStoreWriter()
  initKeyv()
  initStoreSync()
  void reportStartupDiagnostics()
}
