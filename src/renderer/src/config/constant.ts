/** Defaults of a new assistant: sampling temperature, messages kept as context, reply token limit. */
const ASSISTANT = { temperature: 1, contextCount: 5, maxTokens: 4096 } as const
export const DEFAULT_TEMPERATURE = ASSISTANT.temperature
export const DEFAULT_CONTEXTCOUNT = ASSISTANT.contextCount
export const DEFAULT_MAX_TOKENS = ASSISTANT.maxTokens

/** The context slider's top value means "unlimited", sent as a very large count. */
const CONTEXT = { sliderMax: 100, unlimited: 100000 } as const
export const MAX_CONTEXT_COUNT = CONTEXT.sliderMax
export const UNLIMITED_CONTEXT_COUNT = CONTEXT.unlimited

/** Replies ask the provider to include token usage; code blocks taller than this (px) start collapsed. */
const DISPLAY = { includeUsage: true, collapsedCodeHeight: 350 } as const
export const DEFAULT_STREAM_OPTIONS_INCLUDE_USAGE = DISPLAY.includeUsage
export const MAX_COLLAPSED_CODE_HEIGHT = DISPLAY.collapsedCodeHeight

export const TOKENFLUX_HOST = `https://tokenflux.ai`

// Where the app runs, from the preload bridge (absent in tests and workers).
const host = window.electron?.process
export const platform = host?.platform
export const isMac = host?.platform === 'darwin'
export const isWin = ['win32', 'win64'].includes(platform as string)
export const isLinux = host?.platform === 'linux'
export const isDev = host?.env?.NODE_ENV === 'development'
export const isProd = host?.env?.NODE_ENV === 'production'

/** The global shortcut of the ResearchClaw window, as shown to the user. */
export const RESEARCH_CLAW_SHORTCUT_LABEL = isMac ? 'Option（⌥）+ O' : 'Alt+O'
