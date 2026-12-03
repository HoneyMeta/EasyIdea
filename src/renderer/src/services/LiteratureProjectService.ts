import { exportProjectData } from '@renderer/services/ProjectExportService'
import type { Project, Reference } from '@renderer/types/easyidea'

import { ProjectService } from './ProjectService'
import { lazyImportPdfReference, previewPdfMetadata, type ProgressCallback } from './ReferenceImportService'

function getFallbackNameFromPdf(pdfPath: string): string {
  return (
    pdfPath
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.pdf$/i, '') || 'Untitled'
  )
}

export async function suggestLiteratureProjectName(pdfPath: string): Promise<string> {
  try {
    const preview = await previewPdfMetadata(pdfPath)
    return preview.title || getFallbackNameFromPdf(pdfPath)
  } catch {
    return getFallbackNameFromPdf(pdfPath)
  }
}

export async function createProjectFromLiterature(params: {
  dataPath: string
  pdfPath: string
  onProgress?: ProgressCallback
}): Promise<{ project: Project; reference: Reference }> {
  const { dataPath, pdfPath } = params
  const preview = await previewPdfMetadata(pdfPath).catch(() => null)
  const previewTitle = String(preview?.title || '').trim() || getFallbackNameFromPdf(pdfPath)

  let createdProject: Project | null = null

  try {
    params.onProgress?.(2, 'creating_project')
    createdProject = await ProjectService.create({
      name: previewTitle,
      description: '',
      dataPath,
      template: 'custom',
      language: 'zh'
    })

    params.onProgress?.(5, 'preparing_reference')
    const { reference } = await lazyImportPdfReference({
      projectId: createdProject.id,
      pdfPath,
      projectDataPath: createdProject.dataPath,
      importance: 10,
      title: previewTitle,
      onProgress: params.onProgress
    })

    const finalTitle = String(reference.title || '').trim() || previewTitle
    if (finalTitle && finalTitle !== createdProject.name) {
      await ProjectService.update(createdProject.id, { name: finalTitle })
      createdProject = {
        ...createdProject,
        name: finalTitle,
        updatedAt: new Date().toISOString()
      }
    }

    const source = {
      type: 'reference' as const,
      referenceId: reference.id,
      referenceTitle: finalTitle,
      pdfPath: reference.pdfPath || pdfPath
    }

    await ProjectService.update(createdProject.id, { source })
    const updatedProject: Project = {
      ...createdProject,
      source,
      updatedAt: new Date().toISOString()
    }

    await exportProjectData(createdProject.id).catch(() => undefined)
    params.onProgress?.(100, 'completed')

    return {
      project: updatedProject,
      reference
    }
  } catch (error) {
    if (createdProject) {
      await ProjectService.remove(createdProject.id).catch(() => undefined)
      if (createdProject.dataPath && createdProject.dataPath !== dataPath) {
        await window.api.file.deleteExternalDir(createdProject.dataPath).catch(() => undefined)
      }
    }
    throw error
  }
}
