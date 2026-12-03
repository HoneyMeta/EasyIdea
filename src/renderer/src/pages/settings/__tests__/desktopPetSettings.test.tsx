/**
 * The desktop pet settings with and without an installed skin. The app ships no pet skin, so with
 * none installed the page explains how to add one.
 */
import { screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 30_000 })

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/i18n', async () => (await import('./harness/mocks')).rendererI18n)
vi.mock('i18next', async () => (await import('./harness/mocks')).i18next)
vi.mock('@renderer/store', async () => (await import('./harness/storeModule')).storeModule)
vi.mock('@renderer/components/TopView', async () => (await import('./harness/mocks')).topView)
vi.mock('@renderer/context/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', settedTheme: 'light', setTheme: () => undefined }),
  ThemeProvider: ({ children }: { children?: ReactNode }) => children
}))

import DesktopPetSettings from '../DesktopPetSettings'
import { onApi, uiCalls } from './harness/env'
import { renderScreen, settle } from './harness/render'

const classic = { slug: 'classic', displayName: '经典悬浮球', description: '原版科研Claw 悬浮球', source: 'classic' }
const labCat = {
  slug: 'lab-cat',
  displayName: 'Lab Cat',
  spritesheetUrl: 'file:///pets/lab-cat/spritesheet.webp',
  source: 'user'
}

async function show(config: { skin: string; size: number }, skins: unknown[]) {
  renderScreen(<DesktopPetSettings />, {
    setup: () => {
      onApi('desktopPet.getConfig', async () => config)
      onApi('desktopPet.listSkins', async () => skins)
    }
  })
  await settle(5)
}

const errorToasts = () => uiCalls.filter(([kind]) => kind === 'toast.error')

describe('desktop pet settings', () => {
  it('explains how to add a skin when none is installed', async () => {
    await show({ skin: 'classic', size: 128 }, [classic])

    expect(screen.getByText('settings.desktopPet.noSkin')).toBeTruthy()
    expect(screen.getByText('settings.desktopPet.noSkinHint')).toBeTruthy()
    // the hint points to these two buttons
    expect(screen.getByText('settings.desktopPet.import')).toBeTruthy()
    expect(screen.getByText('settings.desktopPet.openFolder')).toBeTruthy()
    expect(errorToasts()).toEqual([])
  })

  it('shows the hint, and no error, when the stored skin is the removed "boxcat"', async () => {
    await show({ skin: 'boxcat', size: 168 }, [classic])

    expect(screen.getByText('settings.desktopPet.noSkin')).toBeTruthy()
    expect(screen.queryByText(/boxcat/i)).toBeNull()
    expect(errorToasts()).toEqual([])
  })

  it('lists an installed skin and shows no hint', async () => {
    await show({ skin: 'lab-cat', size: 168 }, [classic, labCat])

    expect(screen.queryByText('settings.desktopPet.noSkin')).toBeNull()
    expect(screen.getByText('Lab Cat')).toBeTruthy()
    expect(screen.getByText('settings.desktopPet.sourceUser')).toBeTruthy()
  })

  // the main process names the classic ball in Chinese; the English UI showed it, and the platform list, in Chinese
  it('shows the classic ball and the skin platforms through locale keys', async () => {
    await show({ skin: 'classic', size: 128 }, [classic])

    expect(screen.getByText('settings.desktopPet.classicName')).toBeTruthy()
    expect(screen.getByText('settings.desktopPet.platformList.petdex')).toBeTruthy()
    expect(screen.getByText('settings.desktopPet.platformList.hatchPetName')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/[一-鿿]/)
  })
})
