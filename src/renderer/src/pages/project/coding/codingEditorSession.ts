export type {
  ProjectEditorTabLike as CodingEditorTabLike,
  OpenProjectEditorTabOptions as OpenCodingEditorTabOptions,
  OpenProjectEditorTabResult as OpenCodingEditorTabResult
} from '../shared/projectEditorSession'
export {
  getProjectEditorMruIds as getCodingEditorMruIds,
  openProjectEditorTab as openCodingEditorTab,
  pickNextProjectEditorTabId as pickNextCodingEditorTabId,
  pinProjectEditorTab as pinCodingEditorTab,
  reorderProjectEditorTabs as reorderCodingEditorTabs,
  touchProjectEditorTab as touchCodingEditorTab
} from '../shared/projectEditorSession'
