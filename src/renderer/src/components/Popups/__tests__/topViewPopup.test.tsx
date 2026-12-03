/**
 * The shared popup plumbing: show() hands TopView an element under the popup's id and settles once
 * the modal reports it has closed; hide() closes the shown popup, or drops the id when none is shown.
 */
import { act, cleanup, render } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  shown: [] as Array<{ element: unknown; id: string }>,
  hidden: [] as string[]
}))

vi.mock('@renderer/components/TopView', () => ({
  TopView: {
    show: (element: unknown, id: string) => hoisted.shown.push({ element, id }),
    hide: (id: string) => hoisted.hidden.push(id)
  }
}))

import { topViewPopup, usePopupOpen } from '../topViewPopup'

function Probe({ label, onClosed }: { label: string; onClosed: () => void }) {
  const [open, close] = usePopupOpen('Probe')
  return (
    <div>
      <span data-testid="state">{open ? `${label}: open` : `${label}: closing`}</span>
      <button type="button" onClick={close}>
        close
      </button>
      <button type="button" onClick={() => onClosed()}>
        closed
      </button>
    </div>
  )
}

const ProbePopup = topViewPopup('Probe', (closed, label: string) => <Probe label={label} onClosed={closed} />)

afterEach(() => {
  cleanup()
  hoisted.shown.length = 0
  hoisted.hidden.length = 0
})

describe('topViewPopup', () => {
  it('shows under its id with the arguments given, and resolves once closed', async () => {
    const result = ProbePopup.show('first')
    expect(hoisted.shown.map((entry) => entry.id)).toEqual(['Probe'])
    const view = render(hoisted.shown[0].element as React.ReactElement)
    expect(view.getByTestId('state').textContent).toBe('first: open')

    act(() => ProbePopup.hide())
    expect(view.getByTestId('state').textContent).toBe('first: closing')
    expect(hoisted.hidden).toEqual([])

    act(() => view.getByText('closed').click())
    expect(hoisted.hidden).toEqual(['Probe'])
    await expect(result).resolves.toEqual({})
  })

  it('drops the id from TopView when hide() is called with nothing shown', () => {
    ProbePopup.hide()
    expect(hoisted.hidden).toEqual(['Probe'])
    const view = render(<Probe label="later" onClosed={() => undefined} />)
    view.unmount()
    ProbePopup.hide()
    expect(hoisted.hidden).toEqual(['Probe', 'Probe'])
  })
})
