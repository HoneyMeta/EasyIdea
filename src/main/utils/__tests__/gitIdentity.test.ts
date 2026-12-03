import { describe, expect, it } from 'vitest'

import {
  applyGitEmailFallback,
  buildFallbackGitIdentity,
  buildGitIdentityEnv,
  FALLBACK_GIT_EMAIL_DOMAIN,
  FALLBACK_GIT_NAME
} from '../gitIdentity'

describe('buildFallbackGitIdentity', () => {
  it('uses the account username and a placeholder email', () => {
    expect(buildFallbackGitIdentity({ id: 'u1', username: 'Zhang.San' })).toEqual({
      name: 'Zhang.San',
      email: `zhang.san@${FALLBACK_GIT_EMAIL_DOMAIN}`
    })
  })

  it('falls back to the user id when the username has no ASCII characters', () => {
    const identity = buildFallbackGitIdentity({ id: 'cm9abcdef1234567', username: '张三' })
    expect(identity.name).toBe('张三')
    expect(identity.email).toBe(`user-cm9abcdef123@${FALLBACK_GIT_EMAIL_DOMAIN}`)
  })

  it('works without a signed-in account', () => {
    expect(buildFallbackGitIdentity(null)).toEqual({
      name: FALLBACK_GIT_NAME,
      email: `user@${FALLBACK_GIT_EMAIL_DOMAIN}`
    })
  })
})

describe('buildGitIdentityEnv', () => {
  const fallback = { name: 'stu', email: `stu@${FALLBACK_GIT_EMAIL_DOMAIN}` }

  it('adds nothing when the user configured both fields', () => {
    expect(buildGitIdentityEnv({ name: 'Real Name', email: 'real@example.com' }, fallback)).toEqual({})
  })

  it('only fills the missing field', () => {
    expect(buildGitIdentityEnv({ name: 'Real Name', email: '' }, fallback)).toEqual({
      GIT_AUTHOR_EMAIL: fallback.email,
      GIT_COMMITTER_EMAIL: fallback.email
    })
    expect(buildGitIdentityEnv({ name: ' ', email: 'real@example.com' }, fallback)).toEqual({
      GIT_AUTHOR_NAME: 'stu',
      GIT_COMMITTER_NAME: 'stu'
    })
  })
})

describe('applyGitEmailFallback', () => {
  it('sets EMAIL only when it is not set already', () => {
    const env: NodeJS.ProcessEnv = {}
    applyGitEmailFallback(env, { username: 'stu' })
    expect(env.EMAIL).toBe(`stu@${FALLBACK_GIT_EMAIL_DOMAIN}`)

    const userEnv: NodeJS.ProcessEnv = { EMAIL: 'me@example.com' }
    applyGitEmailFallback(userEnv, { username: 'stu' })
    expect(userEnv.EMAIL).toBe('me@example.com')
  })
})
