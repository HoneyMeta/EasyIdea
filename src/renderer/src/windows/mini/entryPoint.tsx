// Entry of miniWindow.html (see shared/mountWindow for the boot order).
import '@renderer/assets/styles/index.css'
import '@renderer/assets/styles/tailwind.css'
import '@ant-design/v5-patch-for-react-19'

import { WindowMemory } from '@renderer/utils/windowMemory'

import { mountWindow } from '../shared/mountWindow'

void mountWindow({
  source: 'MiniWindow',
  // the window's key-value memory exists before anything renders
  prepare: () => {
    window.keyv = new WindowMemory()
  },
  storeSync: 'before-render',
  app: () => import('./MiniWindowApp')
})
