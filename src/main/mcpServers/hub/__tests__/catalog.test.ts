import { asText, jsToolName, nameTools, renderToolPage, schemaToJSDoc, toolIdFor } from '../catalog'

describe('hub catalog', () => {
  it('builds camelCase names from server and tool', () => {
    expect(jsToolName('GitHub', 'search_repos')).toBe('githubSearchRepos')
    expect(jsToolName('@easyidea/browser', 'execute')).toBe('EasyideaBrowserExecute')
    expect(jsToolName(undefined, 'run_it')).toBe('runIt')
  })

  it('numbers colliding names in id order', () => {
    const mapping = nameTools([
      { id: 'b__x', serverName: 'Srv', toolName: 'x' },
      { id: 'a__x', serverName: 'Srv', toolName: 'x' }
    ])
    expect(mapping.byId.get('a__x')).toBe('srvX')
    expect(mapping.byId.get('b__x')).toBe('srvX_2')
    expect(toolIdFor(mapping, 'srvX_2')).toBe('b__x')
    expect(toolIdFor(mapping, 'any__id')).toBe('any__id')
    expect(toolIdFor(mapping, 'unknown')).toBeUndefined()
  })

  it('pages with clamped limit and offset', () => {
    const tools = Array.from({ length: 5 }, (_, i) => ({
      id: `s__t${i}`,
      serverId: 's',
      serverName: 'S',
      toolName: `t${i}`,
      jsName: `sT${i}`,
      summary: i === 0 ? Array.from({ length: 60 }, () => 'word').join(' ') : undefined
    }))
    const page = renderToolPage(tools, { limit: 2.9, offset: -3 })
    expect(page.split('\n').slice(0, 4)).toEqual(['Total: 5 tools', 'Offset: 0', 'Limit: 2', 'Returned: 2'])
    expect(page).toMatch(/- sT0 \(s__t0\): (word ){49}word…/)
    expect(page).toContain('- sT1 (s__t1): sT1')
    expect(renderToolPage(tools, { offset: 10 })).toBe('Total: 5 tools\nOffset: 10\nLimit: 30\n\nNo tools available')
  })

  it('documents parameters, optional ones in brackets', () => {
    const doc = schemaToJSDoc('demo', '  Does things  ', {
      type: 'object',
      properties: {
        mode: { enum: ['a', 'b'], description: 'Which mode\nmore text' },
        count: { type: 'integer' },
        tags: { type: ['string', 'null'] }
      },
      required: ['mode']
    })
    expect(doc.split('\n')).toEqual([
      '/**',
      ' * Does things',
      ' *',
      ' * @param {Object} params - Parameters',
      ' * @param {number} [params.count]',
      ' * @param {"a"|"b"} params.mode - Which mode (required)',
      ' * @param {string|*} [params.tags]',
      ' */',
      'function demo(params) {}'
    ])
    expect(schemaToJSDoc('bare', undefined, undefined)).toBe('/**\n * bare\n */\nfunction bare(params) {}')
  })

  it('formats results as text', () => {
    expect(asText('plain')).toBe('plain')
    expect(asText(null)).toBe('null')
    expect(asText(undefined)).toBe('undefined')
    expect(asText({ a: 1 })).toBe('{\n  "a": 1\n}')
  })
})
