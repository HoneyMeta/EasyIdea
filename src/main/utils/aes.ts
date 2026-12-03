import { createCipheriv, createDecipheriv } from 'node:crypto'

// AES-256-CBC: the key is 32 raw bytes (given as a string), the IV is 16 bytes given as hex,
// and the ciphertext travels as a hex string.
const CIPHER = 'aes-256-cbc'

export function encrypt(text: string, secretKey: string, iv: string): { iv: string; encryptedData: string } {
  const ivBytes = Buffer.from(iv, 'hex')
  const cipher = createCipheriv(CIPHER, Buffer.from(secretKey), ivBytes)
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return { iv: ivBytes.toString('hex'), encryptedData: sealed.toString('hex') }
}

export function decrypt(encryptedData: string, iv: string, secretKey: string): string {
  const decipher = createDecipheriv(CIPHER, Buffer.from(secretKey), Buffer.from(iv, 'hex'))
  const opened = Buffer.concat([decipher.update(encryptedData, 'hex'), decipher.final()])
  return opened.toString('utf8')
}
