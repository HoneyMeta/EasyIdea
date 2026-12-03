import type { FormInstance } from 'antd'
import { useCallback, useState } from 'react'

/**
 * The 手动添加文献 dialog. Its form instance is shared with the reference editor in the detail pane,
 * so the dialog clears the form (and the picked PDF) whenever it opens or closes: otherwise it would
 * open pre-filled with the reference edited last.
 */
export function useManualReferenceDialog(form: Pick<FormInstance, 'resetFields'>) {
  const [open, setOpen] = useState(false)
  const [pdfPath, setPdfPath] = useState('')

  const reset = useCallback(() => {
    setPdfPath('')
    form.resetFields()
  }, [form])

  const openDialog = useCallback(() => {
    reset()
    setOpen(true)
  }, [reset])

  const closeDialog = useCallback(() => {
    setOpen(false)
    reset()
  }, [reset])

  return { closeDialog, open, openDialog, pdfPath, setPdfPath }
}
