import * as path from 'path'

function appendUnique(target: string[], value: string) {
  if (!target.includes(value)) {
    target.push(value)
  }
}

function collectAncestors(workdir: string): string[] {
  const ancestors: string[] = []
  let current = path.resolve(workdir)
  while (true) {
    ancestors.push(current)
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  ancestors.reverse()
  return ancestors
}

export function buildClaudeSkillRoots(input: { localClaudeBasePath?: string; workdir: string }): string[] {
  const roots: string[] = []

  if (input.localClaudeBasePath) {
    appendUnique(roots, path.resolve(input.localClaudeBasePath))
  }

  collectAncestors(input.workdir).forEach((ancestor) => appendUnique(roots, path.join(ancestor, '.claude')))
  return roots
}

export function buildOpenCodeSkillPaths(input: {
  localAgentsBasePath?: string
  localClaudeBasePath?: string
  localOpenCodeBasePath?: string
  workdir: string
}): string[] {
  const paths: string[] = []

  if (input.localClaudeBasePath) {
    appendUnique(paths, path.resolve(path.join(input.localClaudeBasePath, 'skills')))
  }

  if (input.localAgentsBasePath) {
    appendUnique(paths, path.resolve(path.join(input.localAgentsBasePath, 'skills')))
  }

  if (input.localOpenCodeBasePath) {
    appendUnique(paths, path.resolve(path.join(input.localOpenCodeBasePath, 'skill')))
    appendUnique(paths, path.resolve(path.join(input.localOpenCodeBasePath, 'skills')))
  }

  for (const ancestor of collectAncestors(input.workdir)) {
    appendUnique(paths, path.join(ancestor, '.claude', 'skills'))
    appendUnique(paths, path.join(ancestor, '.agents', 'skills'))
    appendUnique(paths, path.join(ancestor, '.opencode', 'skill'))
    appendUnique(paths, path.join(ancestor, '.opencode', 'skills'))
  }

  return paths
}
