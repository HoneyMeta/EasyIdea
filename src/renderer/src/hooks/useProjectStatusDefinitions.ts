import { db } from '@renderer/databases'
import {
  normalizeProjectStatusDefinitions,
  PROJECT_STATUS_DEFINITIONS_SETTING_KEY
} from '@renderer/services/ProjectWorkbenchService'
import type { ProjectStatusDefinition } from '@renderer/types/easyidea'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'

/** 全局课题状态定义（未保存过时返回内置默认列表） */
export function useProjectStatusDefinitions(): ProjectStatusDefinition[] {
  const record = useLiveQuery(() => db.settings.get(PROJECT_STATUS_DEFINITIONS_SETTING_KEY), [])
  return useMemo(() => normalizeProjectStatusDefinitions(record?.value), [record])
}

export default useProjectStatusDefinitions
