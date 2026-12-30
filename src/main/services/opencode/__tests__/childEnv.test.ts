import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { applyOpenCodeNpmDefaults, buildOpenCodeChildEnv } from '../childEnv'

vi.unmock('node:fs')
vi.unmock('node:os')
vi.unmock('node:path')

describe('applyOpenCodeNpmDefaults', () => {
  const tempHomes: string[] = []
  const makeHome = (npmrc?: string) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-npmrc-'))
    tempHomes.push(home)
    if (npmrc !== undefined) {
      fs.writeFileSync(path.join(home, '.npmrc'), npmrc)
    }
    return home
  }

  afterEach(() => {
    for (const home of tempHomes.splice(0)) {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })

  it('uses the China mirror when the country is CN or still unknown', () => {
    for (const country of ['CN', undefined]) {
      const env: NodeJS.ProcessEnv = {}
      applyOpenCodeNpmDefaults(env, country, makeHome())
      expect(env.npm_config_registry).toBe('https://registry.npmmirror.com')
    }
  })

  it('keeps the default registry outside China', () => {
    const env: NodeJS.ProcessEnv = {}
    applyOpenCodeNpmDefaults(env, 'US', makeHome())
    expect(env.npm_config_registry).toBeUndefined()
  })

  it('never overrides a registry the user configured', () => {
    const fromEnv: NodeJS.ProcessEnv = { NPM_CONFIG_REGISTRY: 'https://npm.corp.example/' }
    applyOpenCodeNpmDefaults(fromEnv, 'CN', makeHome())
    expect(fromEnv.npm_config_registry).toBeUndefined()

    const fromNpmrc: NodeJS.ProcessEnv = {}
    applyOpenCodeNpmDefaults(fromNpmrc, 'CN', makeHome('registry=https://npm.corp.example/\n'))
    expect(fromNpmrc.npm_config_registry).toBeUndefined()
  })

  it('caps npm retries without overriding explicit settings', () => {
    const env: NodeJS.ProcessEnv = { npm_config_fetch_retries: '4' }
    applyOpenCodeNpmDefaults(env, 'US', makeHome())
    expect(env.npm_config_fetch_retries).toBe('4')
    expect(env.npm_config_fetch_retry_maxtimeout).toBe('15000')
  })
})

describe('buildOpenCodeChildEnv', () => {
  it('lets Python write UTF-8 to the shell, unless the user chose another encoding', () => {
    vi.stubEnv('PYTHONIOENCODING', undefined)
    expect(buildOpenCodeChildEnv({}).PYTHONIOENCODING).toBe('utf-8')
    expect(buildOpenCodeChildEnv({ PYTHONIOENCODING: 'gbk' }).PYTHONIOENCODING).toBe('gbk')
    // the encoding of files stays the system's
    expect(buildOpenCodeChildEnv({}).PYTHONUTF8).toBe(process.env.PYTHONUTF8)
  })

  it('keeps the bytecode of the Python the AI runs out of the app folder', () => {
    // the electron mock reports /mock/userData
    const env = buildOpenCodeChildEnv({})
    expect(env.PYTHONPYCACHEPREFIX?.split(path.sep).join('/')).toBe('/mock/userData/python-pycache')
  })
})
