// Entry of researchClawBubble.html: unlike the other windows, the bubble starts no store sync.
import '@renderer/assets/styles/index.css'
import '@renderer/assets/styles/tailwind.css'
import '@ant-design/v5-patch-for-react-19'

import { mountWindow } from '../shared/mountWindow'

void mountWindow({ source: 'ResearchClawBubble', storeSync: 'none', app: () => import('./ResearchClawBubbleApp') })
