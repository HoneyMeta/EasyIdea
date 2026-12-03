import { createContext, use } from 'react'

const RouteActivityContext = createContext(true)

export const RouteActivityProvider = RouteActivityContext.Provider

export function useRouteActivity(): boolean {
  return use(RouteActivityContext)
}
