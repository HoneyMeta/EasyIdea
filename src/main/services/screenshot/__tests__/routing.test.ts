import { describe, expect, it } from 'vitest'

import { askRoute, routeForVisiblePanel } from '../routing'

describe('askRoute', () => {
  it('sends a capture started from a chat panel back to that panel', () => {
    expect(askRoute({ origin: 'panel', panelId: 'p1', senderId: 7, mainWasFocused: false })).toEqual({
      kind: 'panel',
      webContentsId: 7,
      panelId: 'p1'
    })
  })

  it('sends a capture started from the Claw button to the Claw', () => {
    expect(askRoute({ origin: 'claw', senderId: 9, mainWasFocused: true })).toEqual({ kind: 'claw' })
  })

  it('asks the main window for its visible panel when the shortcut was pressed in the main window', () => {
    expect(askRoute({ origin: 'shortcut', mainWasFocused: true })).toEqual({ kind: 'visible-panel' })
  })

  it('goes to the Claw when the shortcut was pressed elsewhere', () => {
    expect(askRoute({ origin: 'shortcut', mainWasFocused: false })).toEqual({ kind: 'claw' })
  })

  it('goes to the Claw when a panel request lacks its panel or sender', () => {
    expect(askRoute({ origin: 'panel', senderId: 7, mainWasFocused: false })).toEqual({ kind: 'claw' })
    expect(askRoute({ origin: 'panel', panelId: 'p1', mainWasFocused: false })).toEqual({ kind: 'claw' })
  })
})

describe('routeForVisiblePanel', () => {
  it('uses the panel the main window named', () => {
    expect(routeForVisiblePanel('p2', 3)).toEqual({ kind: 'panel', webContentsId: 3, panelId: 'p2' })
  })

  it('goes to the Claw when no panel is on screen, nobody answered or the main window is gone', () => {
    expect(routeForVisiblePanel(null, 3)).toEqual({ kind: 'claw' })
    expect(routeForVisiblePanel(undefined, 3)).toEqual({ kind: 'claw' })
    expect(routeForVisiblePanel('', 3)).toEqual({ kind: 'claw' })
    expect(routeForVisiblePanel('p2', null)).toEqual({ kind: 'claw' })
  })
})
