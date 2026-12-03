/**
 * Static OpenCode V2 configuration for EasyIdea's engine (passed to the host at startup).
 * Per-directory, per-turn settings (providers with credentials, MCP servers) are pushed separately
 * through `PUT /easyidea/location-config`.
 *
 * Prompts: the primary `build` agent and OpenCode's built-in `general`/`explore` sub-agents keep
 * OpenCode 2's own harness prompt (it knows its tools, including background sub-agents). EasyIdea's
 * rules and the sub-agent dispatch guidance are added as a global instructions file, which OpenCode
 * loads for every agent. Only agents that need a different role (`plan`, `code-reviewer`, EasyIdea's
 * research sub-agents, the hidden `noop`) get their own system prompt.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { app } from 'electron'

import { buildEasyIdeaOpenCodeAgentConfig } from './agentConfig'
import { listCustomAgents } from './agentRegistry'
import { buildSubagentDispatchGuidance, EASYIDEA_BUILTIN_SUBAGENTS } from './builtinAgents'

type JsonRecord = Record<string, any>

const INSTRUCTIONS_FILE = path.join(os.homedir(), '.easyidea', 'opencode-v2', 'config', 'easyidea-instructions.md')

/** Agents whose EasyIdea prompt replaces OpenCode's (a different role, not just extra rules). */
const OWN_SYSTEM_PROMPT = new Set(['plan', 'code-reviewer', 'noop'])

function v1PermissionToRules(permission: unknown): JsonRecord[] {
  if (!permission || typeof permission !== 'object') return []
  const rules: JsonRecord[] = []
  for (const [key, value] of Object.entries(permission as JsonRecord)) {
    const action =
      key === 'bash' ? 'shell' : key === 'task' ? 'subagent' : key === 'write' || key === 'patch' ? 'edit' : key
    if (typeof value === 'string') rules.push({ action, resource: '*', effect: value })
  }
  return rules
}

/** The EasyIdea rules from the V1 build prompt (minus its "You are the build agent" line). */
function easyIdeaRules(): string {
  const build = (buildEasyIdeaOpenCodeAgentConfig() as Record<string, JsonRecord>).build
  return String(build?.prompt ?? '')
    .split('\n')
    .filter((line) => line.trim() && !/^You are the build agent/i.test(line.trim()))
    .map((line) => (line.startsWith('- ') ? line : `- ${line}`))
    .join('\n')
}

function buildAgents(): JsonRecord {
  const v1 = buildEasyIdeaOpenCodeAgentConfig() as Record<string, JsonRecord>
  const agents: JsonRecord = {}
  for (const [id, agent] of Object.entries(v1)) {
    if (!OWN_SYSTEM_PROMPT.has(id)) continue
    agents[id] = {
      ...(agent.description ? { description: agent.description } : {}),
      ...(agent.mode ? { mode: agent.mode } : {}),
      ...(agent.hidden ? { hidden: true } : {}),
      ...(agent.prompt ? { system: agent.prompt } : {}),
      ...(agent.permission ? { permissions: v1PermissionToRules(agent.permission) } : {})
    }
  }
  return agents
}

function buildSubagents(): JsonRecord {
  const agents: JsonRecord = {}
  for (const agent of EASYIDEA_BUILTIN_SUBAGENTS as readonly JsonRecord[]) {
    if (!agent?.id) continue
    agents[agent.id] = {
      description: agent.description,
      mode: 'subagent',
      system: agent.system,
      ...(agent.permissions?.length ? { permissions: agent.permissions } : {}),
      ...(agent.color ? { color: agent.color } : {}),
      ...(agent.model ? { model: agent.model } : {})
    }
  }
  return agents
}

async function writeInstructions(): Promise<string | undefined> {
  // Custom agents are Markdown files OpenCode discovers itself; the guidance just has to name them.
  const custom = await listCustomAgents().catch(() => [])
  const guidance = buildSubagentDispatchGuidance([...(EASYIDEA_BUILTIN_SUBAGENTS as readonly any[]), ...custom])
  const content = ['# EasyIdea', '', easyIdeaRules(), '', guidance]
    .filter((part) => part !== undefined)
    .join('\n')
    .trim()
  try {
    fs.mkdirSync(path.dirname(INSTRUCTIONS_FILE), { recursive: true })
    const current = fs.existsSync(INSTRUCTIONS_FILE) ? fs.readFileSync(INSTRUCTIONS_FILE, 'utf8') : ''
    if (current !== `${content}\n`) fs.writeFileSync(INSTRUCTIONS_FILE, `${content}\n`, 'utf8')
    return INSTRUCTIONS_FILE
  } catch {
    return undefined
  }
}

/**
 * OpenCode reads a location's skills from these folders when it first opens that location, and only
 * folders listed here at engine start are read at all. EasyIdea installs its built-in skills into
 * `.claude/skills` from the renderer, usually after the engine has started; on a new profile that
 * folder did not exist yet, so it was left out and no built-in skill could be loaded until a restart.
 * It is therefore always listed (and created).
 */
function globalSkillDirs(): string[] {
  const userData = app.getPath('userData')
  try {
    fs.mkdirSync(path.join(userData, '.claude', 'skills'), { recursive: true })
  } catch {
    // left out below when it cannot be created
  }
  return [
    path.join(userData, '.claude', 'skills'),
    path.join(userData, '.agents', 'skills'),
    path.join(userData, '.opencode', 'skill'),
    path.join(userData, '.opencode', 'skills')
  ].filter((dir) => {
    try {
      return fs.statSync(dir).isDirectory()
    } catch {
      return false
    }
  })
}

export async function buildOpenCodeEngineConfig(): Promise<JsonRecord> {
  const instructions = await writeInstructions()
  return {
    update: 'disable',
    snapshots: true,
    // EasyIdea runs agents with everything allowed (the old sidecar used "bypassPermissions" too) and
    // keeps its own confirmations in the UI. Code Mode is off: EasyIdea's prompts call tools directly.
    permissions: [
      { action: '*', resource: '*', effect: 'allow' },
      { action: 'execute', resource: '*', effect: 'deny' }
    ],
    compaction: { auto: true },
    websearch: { provider: 'random' },
    // Sub-agents may start their own sub-agents once (main → sub-agent → sub-sub-agent).
    experimental: { todo: true, subagent_depth: 2, location_idle_timeout: '30 minutes' },
    skills: globalSkillDirs(),
    ...(instructions ? { instructions: [instructions] } : {}),
    agents: { ...buildSubagents(), ...buildAgents() }
  }
}
