/** The local OpenAI-compatible API server and the results of its IPC calls. */
export type ApiServerConfig = { enabled: boolean; host: string; port: number; apiKey: string }

export type GetApiServerStatusResult = { running: boolean; config: ApiServerConfig | null }

/** Result of a start/stop/restart request. */
type ServerActionResult = { success: true } | { success: false; error: string }

export type StartApiServerStatusResult = ServerActionResult
export type RestartApiServerStatusResult = ServerActionResult
export type StopApiServerStatusResult = ServerActionResult
