/**
 * 提交身份兜底：EasyIdea 自带 git，大多数学生从没配过 user.name / user.email，
 * 于是归档、AI 的“提交检查点”全部报 "Author identity unknown"。
 * 这里在用户没配置时，只对 EasyIdea 发起的这一次提交补一个身份（环境变量方式，
 * 不写任何 git 配置文件）；用户自己配置过的身份始终优先、不被覆盖。
 */

export const FALLBACK_GIT_EMAIL_DOMAIN = 'users.easyidea.local'
export const FALLBACK_GIT_NAME = 'EasyIdea User'

export type GitIdentityAccount = {
  id?: string | null
  username?: string | null
}

export type GitIdentity = {
  name: string
  email: string
}

type GitIdentityProvider = () => GitIdentityAccount | null | undefined

let accountProvider: GitIdentityProvider = () => null

/** 由主进程启动时注入当前登录账号（避免 GitService 直接依赖账号服务） */
export function setGitIdentityAccountProvider(provider: GitIdentityProvider): void {
  accountProvider = provider
}

export function getGitIdentityAccount(): GitIdentityAccount | null {
  try {
    return accountProvider() ?? null
  } catch {
    return null
  }
}

function toEmailLocalPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 48)
}

/** 账号昵称作提交者名字；邮箱是不存在的占位地址，避免把真实邮箱写进提交历史 */
export function buildFallbackGitIdentity(account?: GitIdentityAccount | null): GitIdentity {
  const username = account?.username?.trim() || ''
  const id = account?.id?.trim() || ''
  const localPart = toEmailLocalPart(username) || (id ? `user-${toEmailLocalPart(id).slice(0, 12)}` : '') || 'user'
  return {
    name: username || FALLBACK_GIT_NAME,
    email: `${localPart}@${FALLBACK_GIT_EMAIL_DOMAIN}`
  }
}

/**
 * 只补缺失的那一半：已配置 user.name 但没配 email 时只补 email，反之亦然。
 * GIT_AUTHOR_* / GIT_COMMITTER_* 的优先级高于 git 配置，所以已配置的字段绝不能放进来。
 */
export function buildGitIdentityEnv(
  configured: { name?: string | null; email?: string | null },
  fallback: GitIdentity
): Record<string, string> {
  const env: Record<string, string> = {}
  if (!configured.name?.trim()) {
    env.GIT_AUTHOR_NAME = fallback.name
    env.GIT_COMMITTER_NAME = fallback.name
  }
  if (!configured.email?.trim()) {
    env.GIT_AUTHOR_EMAIL = fallback.email
    env.GIT_COMMITTER_EMAIL = fallback.email
  }
  return env
}

/**
 * 给 AI 会话（OpenCode bash 里直接跑 `git commit`）用：git 只在没有配置 user.email 时才读
 * EMAIL 环境变量，优先级低于任何 git 配置，所以设置它不会覆盖用户自己的身份。
 * 名字方面 git 会退回系统用户名，不会因此失败。
 */
export function applyGitEmailFallback(env: NodeJS.ProcessEnv, account?: GitIdentityAccount | null): void {
  if (env.EMAIL?.trim()) {
    return
  }
  env.EMAIL = buildFallbackGitIdentity(account).email
}
