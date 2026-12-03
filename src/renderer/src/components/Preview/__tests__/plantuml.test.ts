import pako from 'pako'
import { describe, expect, it } from 'vitest'

import { encodePlantUml, plantUmlFailure, plantUmlSvgUrl } from '../plantuml'

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'

/** Decodes the text encoding back to the diagram: the inverse of every step. */
function decode(encoded: string): string {
  const bytes: number[] = []
  for (let at = 0; at < encoded.length; at += 4) {
    const group = [...encoded.slice(at, at + 4)].reduce((value, char) => (value << 6) | ALPHABET.indexOf(char), 0)
    bytes.push((group >> 16) & 255, (group >> 8) & 255, group & 255)
  }
  return new TextDecoder().decode(pako.inflateRaw(new Uint8Array(bytes)))
}

describe('encodePlantUml', () => {
  it.each([
    ['@startuml\nAlice -> Bob: hi\n@enduml', 'SoWkIImgAStDuNBCoKnELT2rKt3AJx9IoCZaSaZDIm5A0000'],
    ['abc', 'IqnA1W00'],
    ['ab', 'Iqm20000'],
    ['abcd', 'IqnAJW40']
  ])('encodes %j like the PlantUML server expects', (diagram, encoded) => {
    expect(encodePlantUml(diagram)).toBe(encoded)
  })

  it.each(['@startuml\n用户 -> 系统: 登录 ✓\n@enduml', 'x'.repeat(1000), ''])('round-trips %#', (diagram) => {
    const encoded = encodePlantUml(diagram)
    expect(encoded.length % 4).toBe(0)
    expect(encoded).toMatch(/^[0-9A-Za-z_-]*$/)
    expect(decode(encoded)).toBe(diagram)
  })

  it('builds the URL of the SVG on the public server', () => {
    expect(plantUmlSvgUrl('abc')).toBe('https://www.plantuml.com/plantuml/svg/IqnA1W00')
  })
})

describe('plantUmlFailure', () => {
  it('explains a bad request as a syntax error, 5xx as the server and anything else by its status', () => {
    expect(plantUmlFailure(400, 'Bad Request')).toContain('(400): This is likely due to a syntax error')
    expect(plantUmlFailure(502, 'Bad Gateway')).toContain('(502): The PlantUML server is temporarily unavailable')
    expect(plantUmlFailure(403, 'Forbidden')).toBe('Diagram rendering failed, server returned: 403 Forbidden')
  })
})
