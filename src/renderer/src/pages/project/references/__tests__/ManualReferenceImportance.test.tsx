import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Form, type FormInstance } from 'antd'
import { afterEach, describe, expect, it } from 'vitest'

import { manualReferenceImportance, ManualReferenceImportanceField } from '../ManualReferenceImportance'

/** The 手动添加文献 form with only its importance stars. */
function renderDialogForm(): { form: FormInstance } {
  const harness = {} as { form: FormInstance }
  const Dialog = () => {
    const [form] = Form.useForm()
    harness.form = form
    return (
      <Form form={form} layout="vertical">
        <ManualReferenceImportanceField label="重要性 (0-10)" />
      </Form>
    )
  }
  render(<Dialog />)
  return harness
}

const star = (position: number) => screen.getAllByRole('radio')[position - 1]

afterEach(cleanup)

describe('the importance stars of the 手动添加文献 dialog', () => {
  it('start at 5 stars and hold 5 in the form', () => {
    const { form } = renderDialogForm()

    expect(screen.getAllByRole('radio')).toHaveLength(10)
    expect(star(5).getAttribute('aria-checked')).toBe('true')
    expect(star(6).getAttribute('aria-checked')).toBe('false')
    expect(form.getFieldValue('importance')).toBe(5)
  })

  it('put the clicked number of stars into the form', () => {
    const { form } = renderDialogForm()

    act(() => {
      fireEvent.click(star(8))
    })

    expect(form.getFieldValue('importance')).toBe(8)
    expect(star(8).getAttribute('aria-checked')).toBe('true')
    expect(star(9).getAttribute('aria-checked')).toBe('false')
  })

  it('show a value the form is given, as the reset on opening the dialog does', () => {
    const { form } = renderDialogForm()

    act(() => form.setFieldsValue({ importance: 2 }))
    expect(star(2).getAttribute('aria-checked')).toBe('true')
    expect(star(3).getAttribute('aria-checked')).toBe('false')

    act(() => form.resetFields())
    expect(form.getFieldValue('importance')).toBe(5)
    expect(star(5).getAttribute('aria-checked')).toBe('true')
  })

  it('can be cleared to 0 by clicking the chosen star again', () => {
    const { form } = renderDialogForm()

    act(() => {
      fireEvent.click(star(5))
    })

    expect(form.getFieldValue('importance')).toBe(0)
  })
})

describe('manualReferenceImportance', () => {
  it('keeps the chosen stars, including 0, and falls back to 5 without a number', () => {
    expect(manualReferenceImportance(8)).toBe(8)
    expect(manualReferenceImportance(0)).toBe(0)
    expect(manualReferenceImportance(undefined)).toBe(5)
    expect(manualReferenceImportance(null)).toBe(5)
  })
})
