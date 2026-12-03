import { type ComponentPropsWithRef, createContext, type ElementType, type ReactNode, use, useMemo } from 'react'

/**
 * Where the OpenCode session shown below lives. Sub-agent cards and the viewer need the working
 * directory to load child sessions from the same engine instance as the parent.
 */
export type OpenCodeSessionScope = {
  sessionId?: string
  workingDirectory?: string
}

const OpenCodeSessionScopeContext = createContext<OpenCodeSessionScope>({})

export function OpenCodeSessionScopeProvider({
  children,
  sessionId,
  workingDirectory
}: OpenCodeSessionScope & { children: ReactNode }) {
  const value = useMemo(
    () => ({ sessionId: sessionId || undefined, workingDirectory: workingDirectory || undefined }),
    [sessionId, workingDirectory]
  )
  return <OpenCodeSessionScopeContext value={value}>{children}</OpenCodeSessionScopeContext>
}

export function useOpenCodeSessionScope(): OpenCodeSessionScope {
  return use(OpenCodeSessionScopeContext)
}

/**
 * Wraps a container (e.g. a styled messages area) so it also provides the session scope:
 * `<ScopedArea openCodeScope={{ sessionId, workingDirectory }} ...>` instead of nesting a provider.
 */
export function withOpenCodeSessionScope<C extends ElementType>(Component: C) {
  const Inner = Component as ElementType
  function OpenCodeSessionScoped({
    openCodeScope,
    ...props
  }: ComponentPropsWithRef<C> & { openCodeScope: OpenCodeSessionScope }) {
    return (
      <OpenCodeSessionScopeProvider
        sessionId={openCodeScope.sessionId}
        workingDirectory={openCodeScope.workingDirectory}>
        <Inner {...props} />
      </OpenCodeSessionScopeProvider>
    )
  }
  return OpenCodeSessionScoped
}
