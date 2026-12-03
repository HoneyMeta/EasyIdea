/**
 * IdeaMapService - JSON file-based persistence for 一秒灵感 (IdeaMap)
 * Stores each map as a separate JSON file in {userData}/Data/ideamaps/
 */
import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { app } from 'electron'

interface IdeaMapData {
  id: string
  projectId: string
  title: string
  nodesJson: string
  edgesJson: string
  mode?: string
  referenceId?: string
  mainBranchNodeId?: string | null
  chatMessagesJson?: string | null
}

const logger = loggerService.withContext('IdeaMapService')

class IdeaMapService {
  private dataDir: string

  constructor() {
    this.dataDir = path.join(app.getPath('userData'), 'Data', 'ideamaps')
    this.ensureDir()
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true })
    }
  }

  private getFilePath(id: string): string {
    return path.join(this.dataDir, `${id}.json`)
  }

  async create(data: {
    id: string
    projectId: string
    title: string
    initialNodes: any[]
    initialEdges: any[]
    referenceId?: string
  }): Promise<IdeaMapData> {
    const mapData: IdeaMapData = {
      id: data.id,
      projectId: data.projectId,
      title: data.title,
      nodesJson: JSON.stringify(data.initialNodes),
      edgesJson: JSON.stringify(data.initialEdges),
      mode: 'mindmap',
      referenceId: data.referenceId
    }
    fs.writeFileSync(this.getFilePath(data.id), JSON.stringify(mapData, null, 2), 'utf-8')
    return mapData
  }

  async update(
    id: string,
    data: {
      nodesJson?: string
      edgesJson?: string
      mainBranchNodeId?: string | null
      chatMessagesJson?: string | null
      title?: string
      referenceId?: string
    }
  ): Promise<void> {
    const startedAt = Date.now()
    const filePath = this.getFilePath(id)
    logger.info('Idea map persistence started', {
      id,
      filePath,
      hasNodesJson: data.nodesJson !== undefined,
      hasEdgesJson: data.edgesJson !== undefined,
      hasMainBranchNodeId: data.mainBranchNodeId !== undefined,
      hasChatMessagesJson: data.chatMessagesJson !== undefined,
      nodesJsonLength: data.nodesJson?.length,
      edgesJsonLength: data.edgesJson?.length
    })

    const readStartedAt = Date.now()
    let existing: IdeaMapData
    if (fs.existsSync(filePath)) {
      existing = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
    } else {
      // Upsert: create a minimal record if file doesn't exist yet
      // This handles maps created before persistence was implemented
      existing = {
        id,
        projectId: '',
        title: '',
        nodesJson: '[]',
        edgesJson: '[]'
      }
    }
    const readDurationMs = Date.now() - readStartedAt

    if (data.nodesJson !== undefined) existing.nodesJson = data.nodesJson
    if (data.edgesJson !== undefined) existing.edgesJson = data.edgesJson
    if (data.mainBranchNodeId !== undefined) existing.mainBranchNodeId = data.mainBranchNodeId
    if (data.chatMessagesJson !== undefined) existing.chatMessagesJson = data.chatMessagesJson
    if (data.title !== undefined) existing.title = data.title
    if (data.referenceId !== undefined) existing.referenceId = data.referenceId

    const writeStartedAt = Date.now()
    fs.writeFileSync(filePath, JSON.stringify(existing, null, 2), 'utf-8')
    const writeDurationMs = Date.now() - writeStartedAt

    logger.info('Idea map persistence completed', {
      id,
      filePath,
      readDurationMs,
      writeDurationMs,
      totalDurationMs: Date.now() - startedAt,
      finalNodesJsonLength: existing.nodesJson?.length,
      finalEdgesJsonLength: existing.edgesJson?.length
    })
  }

  async list(projectId: string): Promise<IdeaMapData[]> {
    this.ensureDir()
    const files = fs.readdirSync(this.dataDir).filter((f) => f.endsWith('.json'))
    const results: IdeaMapData[] = []
    for (const file of files) {
      try {
        const content = fs.readFileSync(path.join(this.dataDir, file), 'utf-8')
        const mapData: IdeaMapData = JSON.parse(content)
        if (mapData.projectId === projectId) {
          results.push(mapData)
        }
      } catch {
        // skip corrupted files
      }
    }
    return results
  }

  async delete(id: string): Promise<void> {
    const filePath = this.getFilePath(id)
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath)
    }
  }
}

export const ideaMapService = new IdeaMapService()
