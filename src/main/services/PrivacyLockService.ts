import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import { IpcChannel } from '@shared/IpcChannel'
import type {
  PrivacyLockOwner,
  PrivacyLockSetPasswordPayload,
  PrivacyLockStatus,
  PrivacyLockVerifyResult
} from '@shared/privacyLock'
import { BrowserWindow, safeStorage } from 'electron'
import Store from 'electron-store'

const logger = loggerService.withContext('PrivacyLockService')

const STORE_KEY = 'privacyLock.state'
const SHORT_LOCK_MS = 60 * 1000
const LONG_LOCK_MS = 30 * 60 * 1000
const SHORT_LOCK_FAILURE_THRESHOLD = 3
const PASSWORD_MIN_LENGTH = 6
const PASSWORD_MAX_LENGTH = 64
const SCRYPT_KEY_LENGTH = 64
const SCRYPT_OPTIONS = {
  N: 16384,
  r: 8,
  p: 1
}

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keyLength: number,
  options: typeof SCRYPT_OPTIONS
) => Promise<Buffer>

type SecretEnvelope = {
  encrypted: boolean
  value: string
}

type PasswordSecretRecord = {
  algorithm: 'scrypt'
  hash: string
  keyLength: number
  options: typeof SCRYPT_OPTIONS
  salt: string
  version: 1
}

type PersistedPrivacyLockState = {
  enabled: boolean
  failureCount: number
  lockedUntil?: number
  ownerIdentifier?: string
  ownerUserId?: string
  penaltyLevel: 0 | 1 | 2
  secret?: SecretEnvelope
}

type PrivacyLockStore = {
  get(key: string, defaultValue?: unknown): unknown
  set(key: string, value: unknown): void
}
type AuthProvider = () => PrivacyLockOwner | null | undefined
type SafeStorageLike = Pick<typeof safeStorage, 'decryptString' | 'encryptString' | 'isEncryptionAvailable'>

const defaultState: PersistedPrivacyLockState = {
  enabled: false,
  failureCount: 0,
  penaltyLevel: 0
}

function cloneDefaultState(): PersistedPrivacyLockState {
  return { ...defaultState }
}

function normalizeIdentifier(value?: string | null): string {
  return (value || '').trim().toLowerCase()
}

function passwordLength(value: string): number {
  return Array.from(value).length
}

function maskIdentifier(identifier?: string): string | undefined {
  if (!identifier) {
    return undefined
  }

  if (identifier.includes('@')) {
    const [name, domain] = identifier.split('@')
    if (!domain) {
      return identifier
    }

    const visiblePrefix = name.slice(0, Math.min(2, name.length))
    return `${visiblePrefix}${'*'.repeat(Math.max(2, name.length - visiblePrefix.length))}@${domain}`
  }

  if (/^\d{11}$/.test(identifier)) {
    return `${identifier.slice(0, 3)}****${identifier.slice(-4)}`
  }

  if (identifier.length <= 4) {
    return `${identifier.slice(0, 1)}***`
  }

  return `${identifier.slice(0, 2)}***${identifier.slice(-2)}`
}

export class PrivacyLockService {
  private authProvider: AuthProvider = () => null
  private readonly safeStorage: SafeStorageLike
  private readonly store: PrivacyLockStore
  private unlocked = false

  constructor(options?: {
    authProvider?: AuthProvider
    safeStorage?: SafeStorageLike
    store?: PrivacyLockStore
  }) {
    this.store = options?.store || new Store()
    this.safeStorage = options?.safeStorage || safeStorage
    if (options?.authProvider) {
      this.authProvider = options.authProvider
    }
  }

  public setAuthProvider(provider: AuthProvider): void {
    this.authProvider = provider
  }

  public getStatus(): PrivacyLockStatus {
    return this.toStatus(this.readState())
  }

  public requestLock(): PrivacyLockStatus {
    const state = this.readState()
    if (state.enabled && state.secret) {
      this.unlocked = false
      this.broadcastStateChanged()
    }

    return this.toStatus(state)
  }

  public async setPassword(payload: PrivacyLockSetPasswordPayload): Promise<PrivacyLockStatus> {
    this.assertPasswordFormat(payload.password)

    const previousState = this.readState()
    if (previousState.secret && !this.unlocked) {
      throw new Error('请先解锁隐私锁')
    }

    this.assertCurrentOwner(payload.ownerUserId, payload.ownerIdentifier)

    const nextState: PersistedPrivacyLockState = {
      ...previousState,
      failureCount: 0,
      lockedUntil: undefined,
      ownerIdentifier: payload.ownerIdentifier,
      ownerUserId: payload.ownerUserId,
      penaltyLevel: 0,
      secret: await this.createSecretEnvelope(payload.password)
    }

    this.unlocked = true
    this.writeState(nextState)
    this.broadcastStateChanged()
    return this.toStatus(nextState)
  }

  public setEnabled(enabled: boolean): PrivacyLockStatus {
    const state = this.readState()

    if (enabled) {
      if (!state.secret || !state.ownerUserId) {
        throw new Error('请先设置隐私密码')
      }
      this.assertCurrentOwner(state.ownerUserId, state.ownerIdentifier)
      this.unlocked = true
    } else if (state.enabled && !this.unlocked) {
      throw new Error('请先解锁隐私锁')
    }

    const nextState: PersistedPrivacyLockState = {
      ...state,
      enabled,
      failureCount: enabled ? state.failureCount : 0,
      lockedUntil: enabled ? state.lockedUntil : undefined,
      penaltyLevel: enabled ? state.penaltyLevel : 0
    }

    if (!enabled) {
      this.unlocked = true
    }

    this.writeState(nextState)
    this.broadcastStateChanged()
    return this.toStatus(nextState)
  }

  public async verifyPassword(password: string): Promise<PrivacyLockVerifyResult> {
    const state = this.readState()
    if (!state.enabled) {
      return { ok: false, reason: 'disabled', status: this.toStatus(state) }
    }

    if (!state.secret) {
      return { ok: false, reason: 'not-configured', status: this.toStatus(state) }
    }

    if (this.isLockoutActive(state)) {
      return {
        ok: false,
        lockedUntil: state.lockedUntil,
        reason: 'locked',
        status: this.toStatus(state)
      }
    }

    const secret = this.decodeSecret(state.secret)
    if (!secret) {
      logger.error('Privacy lock secret is missing or unreadable')
      return { ok: false, reason: 'not-configured', status: this.toStatus(state) }
    }

    const matched = await this.verifySecret(password, secret)
    if (matched) {
      const nextState = this.clearFailureState(state)
      this.unlocked = true
      this.writeState(nextState)
      this.broadcastStateChanged()
      return { ok: true, status: this.toStatus(nextState) }
    }

    const nextState = this.applyFailedAttempt(state)
    this.unlocked = false
    this.writeState(nextState)
    this.broadcastStateChanged()

    return {
      ok: false,
      attemptsRemaining: this.getAttemptsRemaining(nextState),
      lockedUntil: nextState.lockedUntil,
      reason: nextState.lockedUntil && nextState.lockedUntil > Date.now() ? 'locked' : 'invalid-password',
      status: this.toStatus(nextState)
    }
  }

  public async resetPassword(password: string): Promise<PrivacyLockStatus> {
    this.assertPasswordFormat(password)

    const state = this.readState()
    if (!state.ownerUserId) {
      throw new Error('隐私锁尚未绑定账号')
    }

    const currentUser = this.assertCurrentOwner(state.ownerUserId)
    const nextOwnerIdentifier =
      state.ownerIdentifier || currentUser.email || currentUser.phone || currentUser.username || undefined

    const nextState: PersistedPrivacyLockState = {
      ...state,
      failureCount: 0,
      lockedUntil: undefined,
      ownerIdentifier: nextOwnerIdentifier,
      ownerUserId: currentUser.id,
      penaltyLevel: 0,
      secret: await this.createSecretEnvelope(password)
    }

    this.unlocked = true
    this.writeState(nextState)
    this.broadcastStateChanged()
    return this.toStatus(nextState)
  }

  private readState(): PersistedPrivacyLockState {
    const persisted = this.store.get(STORE_KEY, cloneDefaultState()) as Partial<PersistedPrivacyLockState> | undefined
    return {
      enabled: Boolean(persisted?.enabled),
      failureCount: Number(persisted?.failureCount || 0),
      lockedUntil: typeof persisted?.lockedUntil === 'number' ? persisted.lockedUntil : undefined,
      ownerIdentifier: typeof persisted?.ownerIdentifier === 'string' ? persisted.ownerIdentifier : undefined,
      ownerUserId: typeof persisted?.ownerUserId === 'string' ? persisted.ownerUserId : undefined,
      penaltyLevel: persisted?.penaltyLevel === 1 || persisted?.penaltyLevel === 2 ? persisted.penaltyLevel : 0,
      secret: persisted?.secret
    }
  }

  private writeState(state: PersistedPrivacyLockState): void {
    this.store.set(STORE_KEY, state)
  }

  private toStatus(state: PersistedPrivacyLockState): PrivacyLockStatus {
    const hasPassword = Boolean(state.secret && this.decodeSecret(state.secret))
    const lockedUntil = this.isLockoutActive(state) ? state.lockedUntil : undefined
    return {
      attemptsRemaining: this.getAttemptsRemaining(state),
      enabled: state.enabled,
      hasPassword,
      locked: Boolean(state.enabled && hasPassword && !this.unlocked),
      lockedUntil,
      ownerIdentifier: state.ownerIdentifier,
      ownerIdentifierMasked: maskIdentifier(state.ownerIdentifier),
      ownerUserId: state.ownerUserId
    }
  }

  private assertPasswordFormat(password: string): void {
    const length = passwordLength(password)
    if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) {
      throw new Error('隐私密码长度需为 6-64 个字符')
    }
  }

  private assertCurrentOwner(ownerUserId?: string, ownerIdentifier?: string): PrivacyLockOwner {
    const currentUser = this.authProvider()
    if (!currentUser?.id) {
      throw new Error('请先登录账号')
    }

    if (ownerUserId && currentUser.id !== ownerUserId) {
      throw new Error('当前登录账号与隐私锁绑定账号不一致')
    }

    const normalizedOwnerIdentifier = normalizeIdentifier(ownerIdentifier)
    if (normalizedOwnerIdentifier) {
      const currentIdentifiers = [currentUser.email, currentUser.phone].map(normalizeIdentifier).filter(Boolean)
      if (!currentIdentifiers.includes(normalizedOwnerIdentifier)) {
        throw new Error('当前登录账号与隐私锁绑定账号不一致')
      }
    }

    return currentUser
  }

  private async createSecretEnvelope(password: string): Promise<SecretEnvelope> {
    const secret: PasswordSecretRecord = {
      algorithm: 'scrypt',
      hash: '',
      keyLength: SCRYPT_KEY_LENGTH,
      options: SCRYPT_OPTIONS,
      salt: randomBytes(16).toString('base64'),
      version: 1
    }
    const key = await scryptAsync(password, secret.salt, secret.keyLength, secret.options)
    secret.hash = key.toString('hex')
    const serialized = JSON.stringify(secret)

    if (this.safeStorage.isEncryptionAvailable()) {
      return {
        encrypted: true,
        value: this.safeStorage.encryptString(serialized).toString('base64')
      }
    }

    logger.warn('safeStorage is unavailable; privacy lock secret record will use base64 storage')
    return {
      encrypted: false,
      value: Buffer.from(serialized, 'utf8').toString('base64')
    }
  }

  private decodeSecret(envelope: SecretEnvelope | undefined): PasswordSecretRecord | null {
    if (!envelope?.value) {
      return null
    }

    try {
      const buffer = Buffer.from(envelope.value, 'base64')
      const serialized = envelope.encrypted ? this.safeStorage.decryptString(buffer) : buffer.toString('utf8')
      const secret = JSON.parse(serialized) as PasswordSecretRecord
      if (
        secret.version !== 1 ||
        secret.algorithm !== 'scrypt' ||
        typeof secret.salt !== 'string' ||
        typeof secret.hash !== 'string'
      ) {
        return null
      }
      return secret
    } catch (error) {
      logger.error('Failed to decode privacy lock secret', error as Error)
      return null
    }
  }

  private async verifySecret(password: string, secret: PasswordSecretRecord): Promise<boolean> {
    const expected = Buffer.from(secret.hash, 'hex')
    const actual = await scryptAsync(password, secret.salt, secret.keyLength, secret.options)
    if (expected.length !== actual.length) {
      return false
    }
    return timingSafeEqual(expected, actual)
  }

  private isLockoutActive(state: PersistedPrivacyLockState): boolean {
    return typeof state.lockedUntil === 'number' && state.lockedUntil > Date.now()
  }

  private getAttemptsRemaining(state: PersistedPrivacyLockState): number {
    if (this.isLockoutActive(state)) {
      return 0
    }

    if (state.penaltyLevel > 0) {
      return 1
    }

    return Math.max(0, SHORT_LOCK_FAILURE_THRESHOLD - state.failureCount)
  }

  private clearFailureState(state: PersistedPrivacyLockState): PersistedPrivacyLockState {
    return {
      ...state,
      failureCount: 0,
      lockedUntil: undefined,
      penaltyLevel: 0
    }
  }

  private applyFailedAttempt(state: PersistedPrivacyLockState): PersistedPrivacyLockState {
    if (state.penaltyLevel > 0) {
      return {
        ...state,
        failureCount: state.failureCount + 1,
        lockedUntil: Date.now() + LONG_LOCK_MS,
        penaltyLevel: 2
      }
    }

    const nextFailureCount = state.failureCount + 1
    if (nextFailureCount >= SHORT_LOCK_FAILURE_THRESHOLD) {
      return {
        ...state,
        failureCount: nextFailureCount,
        lockedUntil: Date.now() + SHORT_LOCK_MS,
        penaltyLevel: 1
      }
    }

    return {
      ...state,
      failureCount: nextFailureCount
    }
  }

  private broadcastStateChanged(): void {
    const status = this.getStatus()
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(IpcChannel.PrivacyLock_StateChanged, status)
      }
    }
  }
}

export const privacyLockService = new PrivacyLockService()
