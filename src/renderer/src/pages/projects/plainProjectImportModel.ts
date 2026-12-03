import {
  collapseNestedSelectionPaths,
  getRangeSelectionPaths,
  normalizeTreePath,
  sortSelectionPaths
} from '@renderer/pages/project/shared/treeUtils'
import type { NotesTreeNode } from '@renderer/types/note'

export interface PlainImportSelectionInput {
  sourceNodes: NotesTreeNode[]
  expandedKeys: string[]
  selectedPaths: string[]
  selectionAnchorPath: string | null
  targetPath: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
}

export interface PlainImportSelectionResult {
  selectedPaths: string[]
  selectionAnchorPath: string | null
}

export interface PlainImportAssignmentLike {
  sourcePath: string
}

export function buildPlainImportSelection(input: PlainImportSelectionInput): PlainImportSelectionResult {
  const normalizedTargetPath = normalizeTreePath(input.targetPath)
  const isToggleSelection = Boolean(input.ctrlKey || input.metaKey)
  const isRangeSelection = Boolean(input.shiftKey)
  const isAlreadySelected = input.selectedPaths.some((entry) => normalizeTreePath(entry) === normalizedTargetPath)
  let nextSelectedPaths = input.selectedPaths
  let nextAnchorPath = input.selectionAnchorPath

  if (isRangeSelection && input.selectionAnchorPath) {
    const rangePaths = getRangeSelectionPaths(
      input.sourceNodes,
      input.expandedKeys,
      input.selectionAnchorPath,
      input.targetPath
    )
    nextSelectedPaths = isToggleSelection
      ? sortSelectionPaths([...input.selectedPaths, ...rangePaths], input.sourceNodes, input.expandedKeys)
      : rangePaths
  } else if (isToggleSelection) {
    nextSelectedPaths = isAlreadySelected
      ? sortSelectionPaths(
          input.selectedPaths.filter((entry) => normalizeTreePath(entry) !== normalizedTargetPath),
          input.sourceNodes,
          input.expandedKeys
        )
      : sortSelectionPaths([...input.selectedPaths, input.targetPath], input.sourceNodes, input.expandedKeys)
    nextAnchorPath = input.targetPath
  } else {
    nextSelectedPaths = [input.targetPath]
    nextAnchorPath = input.targetPath
  }

  if (nextSelectedPaths.length === 0) {
    nextAnchorPath = null
  }

  return {
    selectedPaths: nextSelectedPaths,
    selectionAnchorPath: nextAnchorPath
  }
}

export function getPlainImportDragPaths(selectedPaths: string[], nodePath: string): string[] {
  const normalizedNodePath = normalizeTreePath(nodePath)
  const includesNode = selectedPaths.some((entry) => normalizeTreePath(entry) === normalizedNodePath)
  const paths = includesNode ? selectedPaths : [nodePath]

  return collapseNestedSelectionPaths(paths)
}

export function removeOverlappingPlainImportAssignments<TAssignment extends PlainImportAssignmentLike>(
  assignments: TAssignment[],
  candidatePaths: string[]
): TAssignment[] {
  return assignments.filter((assignment) => {
    return !candidatePaths.some((path) => {
      const normalizedCandidate = normalizeTreePath(path)
      const normalizedAssignment = normalizeTreePath(assignment.sourcePath)
      return (
        normalizedAssignment === normalizedCandidate ||
        normalizedAssignment.startsWith(`${normalizedCandidate}/`) ||
        normalizedCandidate.startsWith(`${normalizedAssignment}/`)
      )
    })
  })
}
