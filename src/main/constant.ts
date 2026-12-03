/** Platform and build flags for the main process. */
const platform = process.platform

export const isMac = platform === 'darwin'
export const isWin = platform === 'win32'
export const isLinux = platform === 'linux'
export const isDev = process.env.NODE_ENV === 'development'
/** The Windows portable build sets PORTABLE_EXECUTABLE_DIR for the extracted app. */
export const isPortable = isWin && 'PORTABLE_EXECUTABLE_DIR' in process.env
