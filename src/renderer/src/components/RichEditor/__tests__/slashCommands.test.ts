import { describe, expect, it } from 'vitest'

import { commandsInGroup, commandSuggestion, filterCommands } from '../slashCommands'

describe('slash commands', () => {
  it('opens on "/" at the start of a line and renders a menu with key handling', () => {
    expect(commandSuggestion.char).toBe('/')
    expect(commandSuggestion.startOfLine).toBe(true)
    const menu = commandSuggestion.render?.()
    expect(typeof menu?.onKeyDown).toBe('function')
  })

  it('closing a menu that never opened does nothing', () => {
    const menu = commandSuggestion.render?.()
    expect(() => menu?.onExit?.({} as any)).not.toThrow()
  })

  it('ranks exact titles first, then titles containing the query', () => {
    expect(filterCommands({ query: 'code' }).map((command) => command.id)).toEqual(['codeBlock', 'inlineCode'])
    expect(filterCommands({ query: 'Table' })[0].id).toBe('table')
    expect(filterCommands({ query: 'nothing like this' })).toEqual([])
  })

  it('puts the formatting commands in the toolbar in menu order', () => {
    expect(commandsInGroup('formatting').map((command) => command.id)).toEqual([
      'bold',
      'italic',
      'underline',
      'strike',
      'inlineCode'
    ])
    expect(commandsInGroup('history').map((command) => command.formattingCommand)).toEqual(['undo', 'redo'])
  })
})
