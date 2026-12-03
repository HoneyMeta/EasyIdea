/** `JSON.parse` that returns null instead of throwing. */
export function parseJSON(text: string): any | null {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
