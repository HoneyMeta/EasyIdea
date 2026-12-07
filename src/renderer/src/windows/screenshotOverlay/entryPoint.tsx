// Entry of screenshotOverlay.html, the capture overlay (one window per display). It loads no app styles,
// store or i18n: the main process sends the picture and the texts.
import './overlay.css'

import { mountWindow } from '../shared/mountWindow'

void mountWindow({ source: 'ScreenshotOverlay', storeSync: 'none', app: () => import('./ScreenshotOverlayApp') })
