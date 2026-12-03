import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// An ES module script run by `node`; loaded the way node loads it. Importing it must not download anything.
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'ensure-drawio-assets.mjs')).href)

let scratch: string

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'easyidea-drawio-assets-'))
})

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

describe('ensure-drawio-assets', () => {
  it('pins the SHA-256 that GitHub publishes for draw.war', async () => {
    const { DRAWIO_WAR_SHA256 } = await load()
    expect(DRAWIO_WAR_SHA256).toMatch(/^[0-9a-f]{64}$/)
  })

  // The download goes through third-party GitHub proxies first, so a file from any source must match the pin.
  it('rejects a file that is not the pinned draw.war and accepts one that is', async () => {
    const { verifyDrawioArchive } = await load()
    const file = path.join(scratch, 'draw.war')
    fs.writeFileSync(file, 'not draw.io')
    expect(() => verifyDrawioArchive(file)).toThrow(/SHA-256 mismatch/)
    const sha = crypto.createHash('sha256').update('not draw.io').digest('hex')
    expect(() => verifyDrawioArchive(file, sha)).not.toThrow()
  })
})
