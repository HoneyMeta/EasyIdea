/**
 * `@easyidea/memory`: a small knowledge graph the model can write to and query across conversations.
 *
 * The graph lives in memory and is written back to a JSON file after every change:
 * `{ "entities": [{ name, entityType, observations }], "relations": [{ from, to, relationType }] }`.
 * The file is ~/.easyidea/config/memory.json unless the server's MEMORY_FILE_PATH says otherwise.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { getConfigDir } from '@main/utils/file'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'

const log = loggerService.withContext('MCP:Memory')

const defaultMemoryFile = () => path.join(getConfigDir(), 'memory.json')

/**
 * The file to keep the graph in. The built-in server ships with the placeholder MEMORY_FILE_PATH
 * "YOUR_MEMORY_FILE_PATH"; taken literally it pointed at the working directory (read-only `/` on macOS, the install
 * folder on Windows). Any `YOUR_...` value therefore means "the default file", and a graph that was already
 * written at the placeholder location is copied there once.
 */
export async function resolveMemoryPath(configured: string): Promise<string> {
  const value = configured.trim()
  const placeholder = /^YOUR_/i.test(value)
  if (value && !placeholder) return path.isAbsolute(value) ? value : path.resolve(value)

  const target = defaultMemoryFile()
  if (placeholder && !(await exists(target))) {
    const legacy = path.resolve(value)
    try {
      if ((await fs.stat(legacy)).isFile()) {
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.copyFile(legacy, target)
        log.info('Moved the memory graph from the placeholder path to the default location', { legacy })
      }
    } catch {
      // nothing was ever written at the placeholder path
    }
  }
  return target
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}

type Entity = { name: string; entityType: string; observations: string[] }
type Relation = { from: string; to: string; relationType: string }

type Graph = { entities: Entity[]; relations: Relation[] }

const internalError = (what: string, error: unknown) =>
  new McpError(ErrorCode.InternalError, `${what}: ${error instanceof Error ? error.message : String(error)}`)

/** Two relations are the same when all three fields match. */
const relationId = ({ from, to, relationType }: Relation) => JSON.stringify([from, to, relationType])

/** The graph and its file. Every mutation that changes something is written out before it returns. */
class KnowledgeGraph {
  private readonly entities = new Map<string, Entity>()
  private readonly relations = new Map<string, Relation>()
  /** Writes are queued so two quick changes can never interleave in the file. */
  private writeQueue: Promise<void> = Promise.resolve()

  private constructor(private readonly file: string) {}

  static async open(file: string): Promise<KnowledgeGraph> {
    const graph = new KnowledgeGraph(file)
    await graph.load()
    return graph
  }

  private async load() {
    let text = ''
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      text = await fs.readFile(this.file, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw internalError('Failed to load graph', error)
    }
    if (!text.trim()) {
      await this.save() // new or empty file: start it with an empty graph
      return
    }
    let stored: Graph
    try {
      stored = JSON.parse(text)
    } catch (error) {
      // A damaged file cannot be used; it is replaced by an empty graph rather than blocking the server.
      log.error('Failed to parse memory.json, initializing with empty graph:', error as Error)
      await this.save()
      return
    }
    for (const entity of stored.entities ?? []) this.entities.set(entity.name, entity)
    for (const relation of stored.relations ?? []) this.relations.set(relationId(relation), relation)
  }

  private snapshot(): Graph {
    return { entities: [...this.entities.values()], relations: [...this.relations.values()] }
  }

  private save(): Promise<void> {
    const text = JSON.stringify(this.snapshot(), null, 2)
    const write = this.writeQueue.then(async () => {
      try {
        await fs.writeFile(this.file, text)
      } catch (error) {
        log.error('Failed to save knowledge graph:', error as Error)
        throw internalError('Failed to save graph', error)
      }
    })
    this.writeQueue = write.catch(() => undefined)
    return write
  }

  /** Runs `change`; the file is written when it reports that something changed. */
  private async mutate<T>(change: () => { result: T; changed: boolean }): Promise<T> {
    const { result, changed } = change()
    if (changed) await this.save()
    return result
  }

  /** The relations whose two ends are both among `names`. */
  private relationsWithin(names: Set<string>): Relation[] {
    return [...this.relations.values()].filter((r) => names.has(r.from) && names.has(r.to))
  }

  private subgraph(entities: Entity[]): Graph {
    return { entities, relations: this.relationsWithin(new Set(entities.map((e) => e.name))) }
  }

  createEntities(candidates: Entity[]) {
    return this.mutate(() => {
      const added: Entity[] = []
      for (const candidate of candidates.filter((c) => !this.entities.has(c.name))) {
        const entity = {
          ...candidate,
          observations: Array.isArray(candidate.observations) ? candidate.observations : []
        }
        this.entities.set(entity.name, entity)
        added.push(entity)
      }
      return { result: added, changed: added.length > 0 }
    })
  }

  createRelations(candidates: Relation[]) {
    return this.mutate(() => {
      const added: Relation[] = []
      for (const relation of candidates) {
        const known = (end: string) => this.entities.has(end)
        if (!known(relation.from) || !known(relation.to)) {
          log.warn(`Skipping relation ${relation.from} -> ${relation.to}: an entity is missing`)
          continue
        }
        const id = relationId(relation)
        if (this.relations.has(id)) continue
        this.relations.set(id, relation)
        added.push(relation)
      }
      return { result: added, changed: added.length > 0 }
    })
  }

  addObservations(requests: { entityName: string; contents: string[] }[]) {
    return this.mutate(() => {
      const report = requests.map(({ entityName, contents }) => {
        const entity = this.entities.get(entityName)
        if (!entity) throw new McpError(ErrorCode.InvalidParams, `Entity with name ${entityName} not found`)
        if (!Array.isArray(entity.observations)) entity.observations = []
        const fresh = contents.filter((text) => !entity.observations.includes(text))
        entity.observations.push(...fresh)
        return { entityName, addedObservations: fresh }
      })
      return { result: report, changed: report.some((entry) => entry.addedObservations.length > 0) }
    })
  }

  deleteEntities(names: string[]) {
    return this.mutate(() => {
      const doomed = new Set(names)
      let changed = false
      for (const name of doomed) changed = this.entities.delete(name) || changed
      for (const [id, relation] of this.relations) {
        if (doomed.has(relation.from) || doomed.has(relation.to)) changed = this.relations.delete(id) || changed
      }
      return { result: undefined, changed }
    })
  }

  deleteObservations(requests: { entityName: string; observations: string[] }[]) {
    return this.mutate(() => {
      let changed = false
      for (const { entityName, observations } of requests) {
        const entity = this.entities.get(entityName)
        if (!entity || !Array.isArray(entity.observations)) continue
        const drop = new Set(observations)
        const kept = entity.observations.filter((text) => !drop.has(text))
        changed ||= kept.length !== entity.observations.length
        entity.observations = kept
      }
      return { result: undefined, changed }
    })
  }

  deleteRelations(relations: Relation[]) {
    return this.mutate(() => {
      let changed = false
      for (const relation of relations) changed = this.relations.delete(relationId(relation)) || changed
      return { result: undefined, changed }
    })
  }

  /** A deep copy, so callers cannot change the graph by accident. */
  readGraph(): Graph {
    return structuredClone(this.snapshot())
  }

  /** Entities whose name, type or any observation contains `query` (ignoring case), with their relations. */
  searchNodes(query: string): Graph {
    const needle = query.toLowerCase()
    const hit = (text: string) => text.toLowerCase().includes(needle)
    return this.subgraph(
      [...this.entities.values()].filter(
        (e) => hit(e.name) || hit(e.entityType) || (Array.isArray(e.observations) && e.observations.some(hit))
      )
    )
  }

  openNodes(names: string[]): Graph {
    const wanted = new Set(names)
    return this.subgraph([...this.entities.values()].filter((e) => wanted.has(e.name)))
  }
}

// ---------------------------------------------------------------------------------------------
// Tools

const text = (description: string) => ({ type: 'string', description })
const list = (items: object, description?: string) => ({
  type: 'array',
  items,
  ...(description ? { description } : {})
})
const object = (properties: Record<string, object>, required: string[]) => ({ type: 'object', properties, required })

const relationShape = object(
  {
    from: text('Name of the entity the relation starts at'),
    to: text('Name of the entity the relation points to'),
    relationType: text('What kind of relation this is')
  },
  ['from', 'to', 'relationType']
)

type ToolInput = Record<string, unknown>

interface MemoryTool {
  description: string
  inputSchema: Record<string, unknown>
  /** The argument that must be present (and of the given kind) before `run` is called. */
  needs?: { key: string; kind: 'array' | 'string' }
  run: (graph: KnowledgeGraph, input: ToolInput) => Promise<unknown> | unknown
}

const asJson = (value: unknown) => JSON.stringify(value, null, 2)

const MEMORY_TOOLS: Record<string, MemoryTool> = {
  create_entities: {
    description: 'Add several new entities to the knowledge graph. Entities whose name already exists are left alone.',
    inputSchema: object(
      {
        entities: list(
          object(
            {
              name: text('Unique name of the entity'),
              entityType: text('Kind of entity, e.g. person or project'),
              observations: { ...list({ type: 'string' }, 'Facts recorded about the entity'), default: [] }
            },
            ['name', 'entityType']
          )
        )
      },
      ['entities']
    ),
    needs: { key: 'entities', kind: 'array' },
    run: async (graph, input) => asJson(await graph.createEntities(input.entities as Entity[]))
  },
  create_relations: {
    description:
      'Connect EXISTING entities with new relations. Relations that already exist, or whose entities do not, are skipped.',
    inputSchema: object({ relations: list(relationShape) }, ['relations']),
    needs: { key: 'relations', kind: 'array' },
    run: async (graph, input) => asJson(await graph.createRelations(input.relations as Relation[]))
  },
  add_observations: {
    description: 'Record more facts on existing entities. Facts the entity already has are not added twice.',
    inputSchema: object(
      {
        observations: list(
          object(
            {
              entityName: text('Entity that receives the facts'),
              contents: list({ type: 'string' }, 'The facts to add')
            },
            ['entityName', 'contents']
          )
        )
      },
      ['observations']
    ),
    needs: { key: 'observations', kind: 'array' },
    run: async (graph, input) =>
      asJson(await graph.addObservations(input.observations as { entityName: string; contents: string[] }[]))
  },
  delete_entities: {
    description: 'Remove entities together with every relation that involves them.',
    inputSchema: object({ entityNames: list({ type: 'string' }, 'Names of the entities to remove') }, ['entityNames']),
    needs: { key: 'entityNames', kind: 'array' },
    run: async (graph, input) => {
      await graph.deleteEntities(input.entityNames as string[])
      return 'Entities deleted successfully'
    }
  },
  delete_observations: {
    description: 'Remove particular facts from entities.',
    inputSchema: object(
      {
        deletions: list(
          object(
            {
              entityName: text('Entity that holds the facts'),
              observations: list({ type: 'string' }, 'The facts to remove')
            },
            ['entityName', 'observations']
          )
        )
      },
      ['deletions']
    ),
    needs: { key: 'deletions', kind: 'array' },
    run: async (graph, input) => {
      await graph.deleteObservations(input.deletions as { entityName: string; observations: string[] }[])
      return 'Observations deleted successfully'
    }
  },
  delete_relations: {
    description: 'Remove particular relations.',
    inputSchema: object({ relations: list(relationShape, 'The relations to remove') }, ['relations']),
    needs: { key: 'relations', kind: 'array' },
    run: async (graph, input) => {
      await graph.deleteRelations(input.relations as Relation[])
      return 'Relations deleted successfully'
    }
  },
  read_graph: {
    description: 'Return the whole knowledge graph.',
    inputSchema: { type: 'object', properties: {} },
    run: (graph) => asJson(graph.readGraph())
  },
  search_nodes: {
    description: 'Find entities (and the relations between them) whose name, type or facts mention the query.',
    inputSchema: object({ query: text('Text to look for in entity names, types and facts') }, ['query']),
    needs: { key: 'query', kind: 'string' },
    run: (graph, input) => asJson(graph.searchNodes(input.query as string))
  },
  open_nodes: {
    description: 'Return the named entities and the relations between them.',
    inputSchema: object({ names: list({ type: 'string' }, 'Names of the entities to return') }, ['names']),
    needs: { key: 'names', kind: 'array' },
    run: (graph, input) => asJson(graph.openNodes(input.names as string[]))
  }
}

const toolList = Object.entries(MEMORY_TOOLS).map(([name, { description, inputSchema }]) => ({
  name,
  description,
  inputSchema
}))

const NOT_READY = 'Memory server failed to initialize. Cannot process requests.'
const badInput = (message: string) => new McpError(ErrorCode.InvalidParams, message)

export default class MemoryServer {
  readonly server: Server
  /** Opening starts right away; requests wait for it. Null when the graph could not be opened. */
  private readonly graph: Promise<KnowledgeGraph | null>

  constructor(configuredPath = '') {
    const server = new Server({ name: 'memory-server', version: '1.1.0' }, { capabilities: { tools: {} } })
    this.server = server
    this.graph = resolveMemoryPath(configuredPath)
      .then((file) => KnowledgeGraph.open(file))
      .catch((error) => {
        log.error('The memory graph could not be opened', error as Error)
        return null
      })

    // An unusable graph offers no tools rather than tools that always fail.
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await this.graph) ? toolList : [] }))

    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const graph = await this.graph
      if (!graph) throw new McpError(ErrorCode.InternalError, NOT_READY)
      const { name, arguments: input } = params
      if (!input) throw badInput(`No arguments provided for tool: ${name}`)
      const tool = Object.hasOwn(MEMORY_TOOLS, name) ? MEMORY_TOOLS[name] : undefined
      if (!tool) throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`)

      const required = tool.needs
      if (required) {
        const value = input[required.key]
        const valid = required.kind === 'array' ? Array.isArray(value) : typeof value === 'string'
        if (!valid) {
          const what = required.kind === 'array' ? 'array' : 'string'
          throw badInput(`Invalid arguments for ${name}: '${required.key}' ${what} is required.`)
        }
      }

      try {
        return { content: [{ type: 'text', text: String(await tool.run(graph, input)) }] }
      } catch (error) {
        if (error instanceof McpError) throw error
        log.error(`Error executing tool ${name}:`, error as Error)
        throw internalError(`Error executing tool ${name}`, error)
      }
    })
  }
}
