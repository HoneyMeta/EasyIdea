/**
 * `@easyidea/sequentialthinking`: a scratchpad for step-by-step reasoning, modelled on the sequential-thinking
 * server of modelcontextprotocol/servers. The model records numbered thoughts, may revise earlier ones or branch
 * off; the server only keeps count and echoes the bookkeeping back.
 */
import { loggerService } from '@logger'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'

import { toolServer } from './toolServer'

const log = loggerService.withContext('MCPServer:SequentialThinkingServer')

type Core = { thought: string; thoughtNumber: number; totalThoughts: number; nextThoughtNeeded: boolean }
type Revision = { isRevision?: boolean; revisesThought?: number; needsMoreThoughts?: boolean }
type Branching = { branchFromThought?: number; branchId?: string }
type Thought = Core & Revision & Branching

const TOOL_NAME = 'sequentialthinking'
const REQUIRED_FIELDS = ['thought', 'nextThoughtNeeded', 'thoughtNumber', 'totalThoughts']

const counter = (description: string) => ({ type: 'integer', description, minimum: 1 })

const THINK_TOOL: Tool = {
  name: TOOL_NAME,
  description: [
    'Think a problem through one recorded step at a time, revising and branching as understanding grows.',
    '',
    'Useful for:',
    '- breaking a complex problem into steps, and planning with room to change course',
    '- problems whose scope only becomes clear along the way, or that need several steps',
    '- keeping context across many steps and setting irrelevant information aside',
    '',
    'How it works:',
    '- Start with an estimate in totalThoughts and raise or lower it whenever you like',
    '- A thought may question or revise an earlier one (isRevision, revisesThought) or branch off from one',
    '  (branchFromThought, branchId); you can keep adding thoughts after what looked like the last one',
    '  (needsMoreThoughts)',
    '- Thoughts need not be linear: express doubt, explore alternatives, backtrack',
    '- Form a hypothesis, check it against the earlier steps, and repeat until it holds',
    '',
    'Parameters:',
    '- thought: the current step (analysis, a revision, a question, a change of approach, a hypothesis or its check)',
    '- nextThoughtNeeded: true while more thinking is needed, even if the end seemed reached',
    '- thoughtNumber: the number of this step; it may go beyond the first estimate',
    '- totalThoughts: the current estimate of how many steps are needed',
    '- isRevision / revisesThought: this step reconsiders thought number revisesThought',
    '- branchFromThought / branchId: this step starts or continues a branch from that thought',
    '- needsMoreThoughts: the end was reached, but more steps turn out to be needed',
    '',
    'Finish with one answer that is as correct as you can make it, and set nextThoughtNeeded to false only when',
    'you are really done and satisfied with it.'
  ].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      thought: { type: 'string', description: 'The current thinking step' },
      nextThoughtNeeded: { type: 'boolean', description: 'Whether another step is needed' },
      thoughtNumber: counter('Number of this step'),
      totalThoughts: counter('Current estimate of the steps needed'),
      isRevision: { type: 'boolean', description: 'Whether this step revises an earlier one' },
      revisesThought: counter('The step being reconsidered'),
      branchFromThought: counter('The step this branch starts from'),
      branchId: { type: 'string', description: 'Name of the branch' },
      needsMoreThoughts: { type: 'boolean', description: 'Whether more steps turned out to be needed' }
    },
    required: REQUIRED_FIELDS
  }
}

/** Checks the required fields; the optional ones are passed through as given. */
function readThought(input: unknown): Thought {
  const fields = (input ?? {}) as Record<string, unknown>
  const { thought, thoughtNumber, totalThoughts, nextThoughtNeeded } = fields
  if (!thought || typeof thought !== 'string') throw new Error('Invalid thought: must be a string')
  if (!thoughtNumber || typeof thoughtNumber !== 'number') throw new Error('Invalid thoughtNumber: must be a number')
  if (!totalThoughts || typeof totalThoughts !== 'number') throw new Error('Invalid totalThoughts: must be a number')
  if (typeof nextThoughtNeeded !== 'boolean') throw new Error('Invalid nextThoughtNeeded: must be a boolean')
  return {
    thought,
    thoughtNumber,
    totalThoughts,
    nextThoughtNeeded,
    isRevision: fields.isRevision as boolean | undefined,
    revisesThought: fields.revisesThought as number | undefined,
    branchFromThought: fields.branchFromThought as number | undefined,
    branchId: fields.branchId as string | undefined,
    needsMoreThoughts: fields.needsMoreThoughts as boolean | undefined
  }
}

/** A one-line summary of a thought for the debug log. */
function headline(step: Thought): string {
  const position = `${step.thoughtNumber}/${step.totalThoughts}`
  if (step.isRevision) return `Revision ${position} (revising thought ${step.revisesThought})`
  if (step.branchFromThought) return `Branch ${position} (from thought ${step.branchFromThought}, ID: ${step.branchId})`
  return `Thought ${position}`
}

/** The thoughts of one server instance (that is, one connection). */
export class ThoughtLog {
  private readonly history: Thought[] = []
  private readonly branches = new Map<string, Thought[]>()

  record(input: unknown) {
    const asText = (value: unknown) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
    try {
      const step = readThought(input)
      // Going past the estimate simply raises it.
      step.totalThoughts = Math.max(step.totalThoughts, step.thoughtNumber)
      this.history.push(step)
      if (step.branchFromThought && step.branchId) {
        this.branches.set(step.branchId, [...(this.branches.get(step.branchId) ?? []), step])
      }
      log.debug(`${headline(step)}: ${step.thought}`)
      const { thought, thoughtNumber, totalThoughts, nextThoughtNeeded } = step
      return {
        content: asText({
          thought,
          thoughtNumber,
          totalThoughts,
          nextThoughtNeeded,
          branches: [...this.branches.keys()],
          thoughtHistoryLength: this.history.length
        })
      }
    } catch (error) {
      return {
        content: asText({ error: error instanceof Error ? error.message : String(error), status: 'failed' }),
        isError: true
      }
    }
  }
}

export default class ThinkingServer {
  readonly server: Server
  private readonly thoughts = new ThoughtLog()

  constructor() {
    this.server = toolServer('sequential-thinking-server', '0.2.0')
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [THINK_TOOL] }))
    this.server.setRequestHandler(CallToolRequestSchema, async ({ params }) =>
      params.name === THINK_TOOL.name
        ? this.thoughts.record(params.arguments)
        : { content: [{ type: 'text', text: `Unknown tool: ${params.name}` }], isError: true }
    )
  }
}
