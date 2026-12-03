import type { GraphNode } from '@understand-anything/core/types'
import { createContext, type ReactNode, useContext } from 'react'

export interface CodeMapSourceFile {
  path: string
  language: string
  content: string
  sizeBytes: number
  lineCount: number
}

export interface CodeMapBridge {
  readSourceFile?: (node: GraphNode) => Promise<CodeMapSourceFile>
  openNode?: (node: GraphNode) => void
  addNodeToChat?: (node: GraphNode) => void
  explainNode?: (node: GraphNode) => void
  impactNode?: (node: GraphNode) => void
}

const CodeMapBridgeContext = createContext<CodeMapBridge>({})

export function CodeMapBridgeProvider({ bridge, children }: { bridge: CodeMapBridge; children: ReactNode }) {
  return <CodeMapBridgeContext.Provider value={bridge}>{children}</CodeMapBridgeContext.Provider>
}

export function useCodeMapBridge(): CodeMapBridge {
  return useContext(CodeMapBridgeContext)
}
