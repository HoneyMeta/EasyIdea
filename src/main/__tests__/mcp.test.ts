import { buildFunctionCallToolName, buildMcpToolName, toCamelCase } from '@shared/mcp'
import { describe, expect, it } from 'vitest'

describe('toCamelCase()', () => {
  it.each([
    ['my-server', 'myServer'],
    ['my-tool-name', 'myToolName'],
    ['search_issues', 'searchIssues'],
    ['my-server_name', 'myServerName'],
    ['test@server!', 'testServer'],
    ['tool#name$', 'toolName'],
    ['  server  ', 'server'],
    ['', ''],
    ['SEARCH_ISSUES', 'searchIssues'],
    // Mixed case is lowered first, so inner capitals do not survive.
    ['MyServer', 'myserver'],
    ['myTOOL', 'mytool'],
    // A leading digit would not be a valid identifier.
    ['123server', '_123server']
  ])('%j -> %j', (input, expected) => {
    expect(toCamelCase(input)).toBe(expected)
  })
})

describe('buildMcpToolName()', () => {
  it.each([
    [['github', 'search_issues'], 'github_searchIssues'],
    [[undefined, 'search_issues'], 'searchIssues'],
    [['github', 'search', { prefix: 'mcp__', delimiter: '__' }], 'mcp__github__search']
  ] as const)('%j -> %s', (input, expected) => {
    expect(buildMcpToolName(...(input as unknown as Parameters<typeof buildMcpToolName>))).toBe(expected)
  })

  it('never exceeds maxLength', () => {
    expect(
      buildMcpToolName('averyveryverylongserver', 'andanequallylongtool', { maxLength: 20 }).length
    ).toBeLessThanOrEqual(20)
  })
})

describe('buildFunctionCallToolName()', () => {
  it.each([
    ['github', 'search_issues', 'mcp__github__searchIssues'],
    ['fetch', 'get_page', 'mcp__fetch__getPage'],
    ['database', 'query', 'mcp__database__query'],
    ['my-server', 'my-tool-name', 'mcp__myServer__myToolName'],
    ['test@server!', 'tool#name$', 'mcp__testServer__toolName'],
    ['server.name', 'tool.action', 'mcp__serverName__toolAction'],
    ['my server', 'my tool', 'mcp__myServer__myTool'],
    ['  server  ', '  tool  ', 'mcp__server__tool'],
    ['MyServer', 'MyTool', 'mcp__myserver__mytool'],
    ['MY_SERVER', 'SEARCH_ISSUES', 'mcp__myServer__searchIssues'],
    ['', 'tool', 'mcp__tool'],
    ['server', '', 'mcp__server__'],
    ['filesystem', 'read_file', 'mcp__filesystem__readFile'],
    ['easyidea-fetch', 'get_page', 'mcp__easyideaFetch__getPage'],
    ['mcp-server-github', 'search', 'mcp__mcpServerGithub__search'],
    ['@anthropic/mcp-server', 'chat', 'mcp__AnthropicMcpServer__chat']
  ])('(%j, %j) -> %j', (serverName, toolName, expected) => {
    expect(buildFunctionCallToolName(serverName, toolName)).toBe(expected)
  })

  it('always yields a valid JavaScript identifier starting with mcp__', () => {
    const awkward = ['123server', '456tool', 'my-server', 'fetch-data', 'a@b', 'c#d', 'x.y', 'z.w']
    for (let i = 0; i < awkward.length; i += 2) {
      const [serverName, toolName] = awkward.slice(i, i + 2)
      const name = buildFunctionCallToolName(serverName, toolName)
      expect(name).toMatch(/^mcp__/)
      expect(name).toMatch(/^[A-Za-z_]\w*$/)
    }
  })

  it('stays within 63 characters without trailing underscores', () => {
    for (const size of [30, 50]) {
      const name = buildFunctionCallToolName('s'.repeat(size), 't'.repeat(size))
      expect(name.length).toBeLessThanOrEqual(63)
      expect(name).not.toMatch(/_+$/)
    }
  })

  it('is deterministic and distinguishes servers', () => {
    expect(buildFunctionCallToolName('github', 'repos')).toBe(buildFunctionCallToolName('github', 'repos'))
    expect(buildFunctionCallToolName('one', 'tool')).not.toBe(buildFunctionCallToolName('two', 'tool'))
  })
})
