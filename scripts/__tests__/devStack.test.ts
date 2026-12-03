import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = path.join(__dirname, '..', '..')
const devScript = fs.readFileSync(path.join(ROOT, 'scripts', 'dev.js'), 'utf8')

// scripts/dev.js names the private server stack with path.join(ROOT_DIR, 'server', 'scripts', '<file>').
const stackParts = /DEV_STACK_PATH\s*=\s*path\.join\(ROOT_DIR,\s*((?:'[^']+',?\s*)+)\)/.exec(devScript)
const stackPath = stackParts ? path.join(ROOT, ...[...stackParts[1].matchAll(/'([^']+)'/g)].map((m) => m[1])) : ''

describe('pnpm dev and the private server stack', () => {
  it('names the stack file in scripts/dev.js', () => {
    expect(stackPath).not.toBe('')
  })

  // The public repository has no server/ folder; there dev.js just skips the stack.
  it.skipIf(!stackPath || !fs.existsSync(path.join(ROOT, 'server', 'package.json')))(
    'loads the stack with require() the way scripts/dev.js does, although server/ is an ES module package',
    () => {
      expect(fs.existsSync(stackPath)).toBe(true)
      const code = [
        'let out',
        `try { const m = require(${JSON.stringify(stackPath)}); out = [typeof m.start, typeof m.stop, typeof m.childEnv].join(',') }`,
        "catch (e) { out = 'threw: ' + String(e && e.message).split('\\n')[0] }",
        'process.stdout.write(out)'
      ].join('\n')
      const probe = spawnSync(process.execPath, ['--input-type=commonjs', '-e', code], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, EASYIDEA_DEV_SKIP_DOCKER: '1' }
      })
      expect(probe.stdout).toBe('function,function,function')
    }
  )
})
