import { db } from '@renderer/databases'
import { ProjectService, type RemoveProjectOptions } from '@renderer/services/ProjectService'
import type { Project } from '@renderer/types/easyidea'
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback } from 'react'

export function useProjects() {
  const projects = useLiveQuery(() => db.projects.orderBy('updatedAt').reverse().toArray(), [])

  const createProject = useCallback(
    async (data: Pick<Project, 'name' | 'description' | 'dataPath'> & Partial<Project>) => {
      return ProjectService.create(data)
    },
    []
  )

  const updateProject = useCallback(async (id: string, data: Partial<Project>) => {
    return ProjectService.update(id, data)
  }, [])

  const deleteProject = useCallback(async (id: string, options?: RemoveProjectOptions) => {
    return ProjectService.remove(id, options)
  }, [])

  return {
    projects: projects ?? [],
    loading: projects === undefined,
    createProject,
    updateProject,
    deleteProject
  }
}

export function useProject(id: string | undefined) {
  const project = useLiveQuery(() => (id ? db.projects.get(id) : undefined), [id])

  return {
    project,
    loading: project === undefined && id !== undefined
  }
}
