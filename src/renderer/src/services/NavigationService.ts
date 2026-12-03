import type { NavigateFunction } from 'react-router-dom'

/**
 * The router's navigate function for code outside React components. NavigationHandler sets it once
 * the router is mounted; until then `navigate` is null. It is also exposed as `window.navigate`.
 */
const NavigationService: { navigate: NavigateFunction | null; setNavigate: (navigate: NavigateFunction) => void } = {
  navigate: null,
  setNavigate(navigate) {
    NavigationService.navigate = navigate
    window.navigate = navigate
  }
}

export default NavigationService
