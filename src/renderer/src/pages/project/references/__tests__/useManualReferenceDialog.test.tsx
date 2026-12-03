import { act, cleanup, render } from '@testing-library/react'
import { Form, type FormInstance, Input } from 'antd'
import { afterEach, describe, expect, it } from 'vitest'

import { useManualReferenceDialog } from '../useManualReferenceDialog'

type Harness = { dialog: ReturnType<typeof useManualReferenceDialog>; form: FormInstance }

/** The references page: one form instance behind both the detail editor and the 手动添加文献 dialog. */
function renderReferencesForms(): Harness {
  const harness = {} as Harness
  const Page = () => {
    const [form] = Form.useForm()
    harness.form = form
    harness.dialog = useManualReferenceDialog(form)
    return (
      <Form form={form}>
        <Form.Item name="title">
          <Input aria-label="title" />
        </Form.Item>
        <Form.Item name="importance" initialValue={5}>
          <Input aria-label="importance" />
        </Form.Item>
      </Form>
    )
  }
  render(<Page />)
  return harness
}

afterEach(cleanup)

describe('the 手动添加文献 dialog', () => {
  it('opens empty after a reference was edited, not pre-filled with it', () => {
    const page = renderReferencesForms()
    act(() => {
      // what 编辑 in the detail pane does with the shared form
      page.form.setFieldsValue({ title: 'Sequential PatchCore', importance: 9 })
      page.dialog.setPdfPath('F:/papers/patchcore.pdf')
    })

    act(() => page.dialog.openDialog())

    expect(page.dialog.open).toBe(true)
    expect(page.form.getFieldsValue()).toEqual({ title: undefined, importance: 5 })
    expect(page.dialog.pdfPath).toBe('')
  })

  it('clears the draft again when it is closed', () => {
    const page = renderReferencesForms()
    act(() => page.dialog.openDialog())
    act(() => {
      page.form.setFieldsValue({ title: 'Draft title' })
      page.dialog.setPdfPath('F:/papers/draft.pdf')
    })

    act(() => page.dialog.closeDialog())

    expect(page.dialog.open).toBe(false)
    expect(page.form.getFieldValue('title')).toBeUndefined()
    expect(page.dialog.pdfPath).toBe('')
  })
})
