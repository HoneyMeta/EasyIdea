const BEGIN = '-----BEGIN PRIVATE KEY-----'
const END = '-----END PRIVATE KEY-----'

/** PEM text for a base64 key body, in lines of 64 characters. */
const pem = (body: string) => [BEGIN, ...(body.match(/.{1,64}/g) ?? [body]), END].join('\n')

/** The key body of a PEM block: the lines after the first BEGIN line, up to the first END line. */
function bodyOfPem(text: string): string {
  const lines = text.split('\n').flatMap((line) => (line.trim() ? [line.trim()] : []))
  const end = lines.indexOf(END)
  const head = end === -1 ? lines : lines.slice(0, end)
  const begin = head.indexOf(BEGIN)
  const body =
    begin === -1
      ? ''
      : head
          .slice(begin + 1)
          .filter((line) => line !== BEGIN)
          .join('')
  if (end === -1 || begin === -1 || !body) {
    throw new Error('Invalid PEM format: missing BEGIN/END markers or key content')
  }
  return body
}

/** A key without complete PEM markers: drop whitespace and any BEGIN/END lines, check it is base64. */
function bodyOfBareKey(text: string): string {
  const body = text.replace(/\s+/g, '').replace(/-----(BEGIN|END)[^-]*-----/g, '')
  if (!body) throw new Error('Private key content is empty after cleaning')
  if (/[^A-Za-z0-9+/=]/.test(body)) throw new Error('Private key contains invalid characters (not valid Base64)')
  return body
}

/**
 * Turns a service-account private key, as users paste it (escaped "\n" from JSON, odd line breaks, with or
 * without PEM markers), into a standard PKCS#8 PEM block.
 */
export function formatPrivateKey(key: string): string {
  if (typeof key !== 'string' || !key) throw new Error('Private key must be a non-empty string')
  const text = key.replace(/\\n/g, '\n')
  const hasMarkers = text.includes(BEGIN) && text.includes(END)
  return pem(hasMarkers ? bodyOfPem(text) : bodyOfBareKey(text))
}
