import pako from 'pako'

const SERVER = 'https://www.plantuml.com/plantuml'

/** PlantUML's own base64 alphabet: digits first, '-' and '_' last. */
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'

/**
 * Text encoding of a diagram for the PlantUML server (https://plantuml.com/text-encoding): UTF-8, raw
 * deflate, then 6-bit groups written with {@link ALPHABET}. Every 3 bytes become 4 characters; a short last
 * group is padded with zero bytes and still written as 4 characters.
 */
export function encodePlantUml(diagram: string): string {
  const bytes = pako.deflateRaw(new TextEncoder().encode(diagram))
  let encoded = ''
  for (let at = 0; at < bytes.length; at += 3) {
    const group = (bytes[at] << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0)
    for (const shift of [18, 12, 6, 0]) encoded += ALPHABET[(group >> shift) & 63]
  }
  return encoded
}

/** URL of the SVG image of a diagram on the public PlantUML server. */
export const plantUmlSvgUrl = (diagram: string) => `${SERVER}/svg/${encodePlantUml(diagram)}`

/** A readable message for a failed request to the PlantUML server. */
export function plantUmlFailure(status: number, statusText: string): string {
  if (status === 400) {
    return 'Diagram rendering failed (400): This is likely due to a syntax error in the diagram. Please check your code.'
  }
  if (status >= 500) {
    return `Diagram rendering failed (${status}): The PlantUML server is temporarily unavailable. Please try again later.`
  }
  return `Diagram rendering failed, server returned: ${status} ${statusText}`
}
