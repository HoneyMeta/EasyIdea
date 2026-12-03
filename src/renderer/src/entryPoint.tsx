import './assets/styles/index.css'
import './assets/styles/tailwind.css'
import '@ant-design/v5-patch-for-react-19'

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import App from './App'

// 自嵌副本（见 index.html 守卫）不渲染应用，避免递归实例拖垮整机
if (!(window as unknown as { __EASYIDEA_EMBEDDED_DUPLICATE__?: boolean }).__EASYIDEA_EMBEDDED_DUPLICATE__) {
  const root = createRoot(document.getElementById('root') as HTMLElement)
  // Deliberate since 7e690fac4 (desktop start-up): the first render completes before the window is shown.
  // eslint-disable-next-line @eslint-react/dom/no-flush-sync -- one synchronous render at boot
  flushSync(() => {
    root.render(<App />)
  })
}
