declare module 'virtual:opencode-server' {
  export const Log: {
    init: (input: { level: string }) => Promise<void>
  }

  export const Server: {
    listen: (input: { hostname: string; password?: string; port: number; username?: string }) => Promise<{
      close?: () => Promise<void>
      stop?: () => Promise<void>
    }>
  }
}

interface ImportMetaEnv {
  readonly VITE_MAIN_BUNDLE_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
