/**
 * The "add MCP server" dialog stays mounted, closed, on the MCP servers page. Reading its form while the
 * dialog was closed (no Form mounted) made antd warn "Instance created by `useForm` is not connected to any
 * Form element" every time the page opened.
 */
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async () => (await import('./harness/mocks')).reactI18next)
vi.mock('@renderer/store', () => ({ useAppDispatch: () => vi.fn() }))
vi.mock('@renderer/hooks/useTimer', () => ({ useTimer: () => ({ setTimeoutTimer: vi.fn(), clearAllTimers: vi.fn() }) }))
vi.mock('@renderer/components/CodeEditor', () => ({
  default: ({ value, placeholder }: { value?: string; placeholder?: string }) => (
    <textarea aria-label="server config" readOnly value={value ?? ''} placeholder={placeholder} />
  )
}))

import AddMcpServerModal from '../MCPSettings/AddMcpServerModal'

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const formWarnings = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((call) => call.map(String).join(' ')).filter((line) => line.includes('useForm'))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AddMcpServerModal', () => {
  it('does not use its form while the dialog is closed', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<AddMcpServerModal open={false} known={[]} onAdded={vi.fn()} onClose={vi.fn()} />)
    await settle()

    expect(formWarnings(errors)).toEqual([])
  })

  it('shows the JSON editor when opened', async () => {
    render(<AddMcpServerModal open known={[]} onAdded={vi.fn()} onClose={vi.fn()} />)
    await settle()

    expect(screen.getByLabelText('server config')).toBeInTheDocument()
  })
})
