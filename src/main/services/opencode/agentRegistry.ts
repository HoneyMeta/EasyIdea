/**
 * Sub-agent registry: EasyIdea built-ins plus user agents stored as Markdown files with OpenCode 2
 * frontmatter in OPENCODE_V2_AGENTS_DIR (OpenCode 2 discovers that directory itself).
 *
 * File format:
 *   ---
 *   description: What the agent does and when to use it
 *   mode: subagent
 *   model: provider/model          (optional)
 *   color: "#2563eb"
 *   name: 显示名                    (optional, EasyIdea display name)
 *   permissions:                   (optional)
 *     - action: edit
 *       resource: "*"
 *       effect: deny
 *   ---
 *   System prompt...
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import {
  applyReadOnlyPermissions,
  isReadOnlyPermissionSet,
  type OpenCodeAgentInfo,
  type OpenCodeAgentPermissionEffect,
  type OpenCodeAgentPermissionRule,
  type OpenCodeAgentSaveInput,
  validateOpenCodeAgentId
} from '@shared/openCodeAgents'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'

import { EASYIDEA_BUILTIN_SUBAGENT_IDS, EASYIDEA_BUILTIN_SUBAGENTS } from './builtinAgents'

const logger = loggerService.withContext('OpenCodeAgentRegistry')

export const OPENCODE_V2_AGENTS_DIR = path.join(os.homedir(), '.easyidea', 'opencode-v2', 'config', 'agents')

const CUSTOM_AGENT_COLORS = ['#2563eb', '#0891b2', '#7c3aed', '#ea580c', '#db2777', '#16a34a', '#ca8a04', '#475569']
const MAX_DESCRIPTION_LENGTH = 1000
const PERMISSION_EFFECTS = new Set<OpenCodeAgentPermissionEffect>(['allow', 'ask', 'deny'])

export class OpenCodeAgentRegistryError extends Error {
  constructor(
    readonly code:
      | 'invalid_id'
      | 'reserved_id'
      | 'exists'
      | 'not_found'
      | 'empty_description'
      | 'empty_system'
      | 'builtin_readonly',
    message: string
  ) {
    super(`${code}: ${message}`)
    this.name = 'OpenCodeAgentRegistryError'
  }
}

export interface ParsedAgentMarkdown {
  name?: string
  description: string
  mode: 'subagent'
  model?: string
  color?: string
  permissions?: OpenCodeAgentPermissionRule[]
  system: string
  /** Frontmatter keys EasyIdea does not manage; kept as they are on save. */
  extra: Record<string, unknown>
}

const MANAGED_KEYS = new Set(['name', 'description', 'mode', 'model', 'color', 'permissions'])

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || undefined
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return undefined
}

function normalizePermissions(value: unknown): OpenCodeAgentPermissionRule[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  const rules = value.flatMap<OpenCodeAgentPermissionRule>((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const record = entry as Record<string, unknown>
    const action = asTrimmedString(record.action)
    const effect = asTrimmedString(record.effect) as OpenCodeAgentPermissionEffect | undefined
    if (!action || !effect || !PERMISSION_EFFECTS.has(effect)) return []
    return [{ action, resource: asTrimmedString(record.resource) ?? '*', effect }]
  })

  return rules.length > 0 ? rules : undefined
}

/** Splits `---\nfrontmatter\n---\nbody`. Files without frontmatter are all body. */
function splitFrontmatter(text: string): { frontmatter: string; body: string } {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n/g, '\n')
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(normalized)
  if (!match) {
    return { frontmatter: '', body: normalized }
  }
  return { frontmatter: match[1], body: normalized.slice(match[0].length) }
}

export function parseAgentMarkdown(text: string): ParsedAgentMarkdown {
  const { frontmatter, body } = splitFrontmatter(text)
  let data: Record<string, unknown> = {}
  if (frontmatter.trim()) {
    const parsed = parseYaml(frontmatter)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>
    }
  }

  const extra: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    if (!MANAGED_KEYS.has(key)) {
      extra[key] = value
    }
  }

  return {
    name: asTrimmedString(data.name),
    description: asTrimmedString(data.description) ?? '',
    mode: 'subagent',
    model: asTrimmedString(data.model),
    color: asTrimmedString(data.color),
    permissions: normalizePermissions(data.permissions),
    system: body.trim(),
    extra
  }
}

export function serializeAgentMarkdown(
  agent: Omit<ParsedAgentMarkdown, 'extra'> & { extra?: Record<string, unknown> }
) {
  const frontmatter: Record<string, unknown> = {
    description: agent.description.trim(),
    mode: 'subagent'
  }
  if (agent.name?.trim()) frontmatter.name = agent.name.trim()
  if (agent.model?.trim()) frontmatter.model = agent.model.trim()
  if (agent.color?.trim()) frontmatter.color = agent.color.trim()
  if (agent.permissions?.length) {
    frontmatter.permissions = agent.permissions.map((rule) => ({
      action: rule.action,
      resource: rule.resource || '*',
      effect: rule.effect
    }))
  }
  for (const [key, value] of Object.entries(agent.extra ?? {})) {
    if (!MANAGED_KEYS.has(key) && value !== undefined) {
      frontmatter[key] = value
    }
  }

  const yaml = stringifyYaml(frontmatter, { lineWidth: 0 }).trimEnd()
  return `---\n${yaml}\n---\n\n${agent.system.trim()}\n`
}

function pickCustomAgentColor(id: string): string {
  let hash = 0
  for (const char of id) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  }
  return CUSTOM_AGENT_COLORS[hash % CUSTOM_AGENT_COLORS.length]
}

export function listBuiltinAgents(): OpenCodeAgentInfo[] {
  return EASYIDEA_BUILTIN_SUBAGENTS.map((agent) => ({
    id: agent.id,
    name: agent.name,
    nameEn: agent.nameEn,
    description: agent.description,
    mode: 'subagent',
    system: agent.system,
    permissions: agent.permissions?.map((rule) => ({ ...rule })),
    color: agent.color,
    builtin: true,
    readOnly: isReadOnlyPermissionSet(agent.permissions)
  }))
}

function toCustomAgentInfo(id: string, filePath: string, parsed: ParsedAgentMarkdown): OpenCodeAgentInfo {
  return {
    id,
    name: parsed.name || id,
    description: parsed.description,
    mode: 'subagent',
    system: parsed.system,
    permissions: parsed.permissions,
    color: parsed.color,
    model: parsed.model,
    builtin: false,
    readOnly: isReadOnlyPermissionSet(parsed.permissions),
    filePath
  }
}

export async function listCustomAgents(dir: string = OPENCODE_V2_AGENTS_DIR): Promise<OpenCodeAgentInfo[]> {
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return []
    }
    throw error
  }

  const agents: OpenCodeAgentInfo[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
    const id = entry.name.slice(0, -3)
    const filePath = path.join(dir, entry.name)
    try {
      const parsed = parseAgentMarkdown(await fs.promises.readFile(filePath, 'utf8'))
      agents.push(toCustomAgentInfo(id, filePath, parsed))
    } catch (error) {
      logger.warn('Skipping unreadable sub-agent file', {
        filePath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return agents.sort((left, right) => left.id.localeCompare(right.id))
}

/** Built-ins first, then user agents (a user file that reuses a built-in id is ignored here). */
export async function listAgents(dir: string = OPENCODE_V2_AGENTS_DIR): Promise<OpenCodeAgentInfo[]> {
  const builtins = listBuiltinAgents()
  const builtinIds = new Set(builtins.map((agent) => agent.id))
  const custom = (await listCustomAgents(dir)).filter((agent) => !builtinIds.has(agent.id))
  return [...builtins, ...custom]
}

function assertValidCustomId(id: string) {
  const error = validateOpenCodeAgentId(id, EASYIDEA_BUILTIN_SUBAGENT_IDS)
  if (error === 'empty' || error === 'invalid') {
    throw new OpenCodeAgentRegistryError(
      'invalid_id',
      `Agent id must match ^[a-z0-9][a-z0-9-]{1,40}$, got ${JSON.stringify(id)}`
    )
  }
  if (error === 'reserved' || error === 'builtin') {
    throw new OpenCodeAgentRegistryError('reserved_id', `Agent id ${JSON.stringify(id)} is reserved`)
  }
}

async function readExisting(filePath: string): Promise<ParsedAgentMarkdown | null> {
  try {
    return parseAgentMarkdown(await fs.promises.readFile(filePath, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

export async function saveCustomAgent(
  input: OpenCodeAgentSaveInput,
  dir: string = OPENCODE_V2_AGENTS_DIR
): Promise<OpenCodeAgentInfo> {
  const id = String(input?.id ?? '').trim()
  assertValidCustomId(id)

  const description = String(input.description ?? '').trim()
  if (!description) {
    throw new OpenCodeAgentRegistryError('empty_description', 'Description is required')
  }
  const system = String(input.system ?? '').trim()
  if (!system) {
    throw new OpenCodeAgentRegistryError('empty_system', 'System prompt is required')
  }

  const filePath = path.join(dir, `${id}.md`)
  const existing = await readExisting(filePath)
  if (input.mode === 'create' && existing) {
    throw new OpenCodeAgentRegistryError('exists', `Agent ${id} already exists`)
  }
  if (input.mode === 'update' && !existing) {
    throw new OpenCodeAgentRegistryError('not_found', `Agent ${id} does not exist`)
  }

  const parsed: ParsedAgentMarkdown = {
    name: input.name?.trim() || undefined,
    description: description.slice(0, MAX_DESCRIPTION_LENGTH),
    mode: 'subagent',
    model: input.model?.trim() || existing?.model,
    color: input.color?.trim() || existing?.color || pickCustomAgentColor(id),
    permissions: applyReadOnlyPermissions(existing?.permissions, Boolean(input.readOnly)),
    system,
    extra: existing?.extra ?? {}
  }

  await fs.promises.mkdir(dir, { recursive: true })
  await fs.promises.writeFile(filePath, serializeAgentMarkdown(parsed), 'utf8')
  logger.info('Saved sub-agent', { id, mode: input.mode })
  return toCustomAgentInfo(id, filePath, parsed)
}

export async function deleteCustomAgent(id: string, dir: string = OPENCODE_V2_AGENTS_DIR): Promise<void> {
  const normalized = String(id ?? '').trim()
  if (EASYIDEA_BUILTIN_SUBAGENT_IDS.includes(normalized)) {
    throw new OpenCodeAgentRegistryError('builtin_readonly', `Built-in agent ${normalized} cannot be deleted`)
  }
  assertValidCustomId(normalized)

  try {
    await fs.promises.unlink(path.join(dir, `${normalized}.md`))
    logger.info('Deleted sub-agent', { id: normalized })
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new OpenCodeAgentRegistryError('not_found', `Agent ${normalized} does not exist`)
    }
    throw error
  }
}
