// Entry of readingNoteWindow.html (see shared/mountWindow for the boot order).
import '@renderer/assets/styles/index.css'
import '@renderer/assets/styles/tailwind.css'
import '@ant-design/v5-patch-for-react-19'

import { mountWindow } from '../shared/mountWindow'

void mountWindow({
  source: 'ReadingNoteWindow',
  storeSync: 'after-render',
  app: () => import('./ReadingNoteWindowApp')
})
