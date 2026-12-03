import { describe, expect, it } from 'vitest'

import {
  EASYIDEA_DOMAIN_MAIN_TIMEOUT_GRACE_MS,
  EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS,
  EASYIDEA_DOMAIN_TOOL_DEFAULT_TIMEOUT_MS,
  EASYIDEA_DOMAIN_TOOL_LONG_TIMEOUT_MS,
  resolveEasyIdeaDomainMainTimeoutMs,
  resolveEasyIdeaDomainToolTimeoutMs
} from '../easyideaDomainMcp'

describe('resolveEasyIdeaDomainToolTimeoutMs', () => {
  it('gives known long tools a longer budget than ordinary tools', () => {
    expect(resolveEasyIdeaDomainToolTimeoutMs('references_get_all')).toBe(EASYIDEA_DOMAIN_TOOL_DEFAULT_TIMEOUT_MS)
    expect(resolveEasyIdeaDomainToolTimeoutMs('references_add')).toBe(EASYIDEA_DOMAIN_TOOL_LONG_TIMEOUT_MS)
    expect(resolveEasyIdeaDomainToolTimeoutMs('easyidea-domain_writing_compile_latex')).toBe(
      EASYIDEA_DOMAIN_TOOL_LONG_TIMEOUT_MS
    )
  })

  it('uses the inner tool for mcp_call_tool', () => {
    expect(
      resolveEasyIdeaDomainToolTimeoutMs('mcp_call_tool', { toolId: 'domain:references_parse_pdf_with_paddleocr' })
    ).toBe(EASYIDEA_DOMAIN_TOOL_LONG_TIMEOUT_MS)
    expect(
      resolveEasyIdeaDomainToolTimeoutMs('mcp_call_tool', {
        toolId: 'terminal_exec',
        arguments: { timeout: 20 * 60_000 }
      })
    ).toBe(21 * 60_000)
  })

  it('follows the timeout the model asked for on terminal_exec, within limits', () => {
    expect(resolveEasyIdeaDomainToolTimeoutMs('terminal_exec', { timeout: 30_000 })).toBe(
      EASYIDEA_DOMAIN_TOOL_DEFAULT_TIMEOUT_MS
    )
    expect(resolveEasyIdeaDomainToolTimeoutMs('terminal_exec', { timeout: 10 * 60_000 })).toBe(11 * 60_000)
    expect(resolveEasyIdeaDomainToolTimeoutMs('terminal_exec', { timeout: 10 * 60 * 60_000 })).toBe(30 * 60_000)
  })

  it('keeps main-process and OpenCode client limits longer than the renderer limit', () => {
    expect(resolveEasyIdeaDomainMainTimeoutMs('references_add')).toBe(
      EASYIDEA_DOMAIN_TOOL_LONG_TIMEOUT_MS + EASYIDEA_DOMAIN_MAIN_TIMEOUT_GRACE_MS
    )
    const longest = resolveEasyIdeaDomainMainTimeoutMs('terminal_exec', { timeout: Number.MAX_SAFE_INTEGER })
    expect(EASYIDEA_DOMAIN_MCP_CLIENT_TIMEOUT_SECONDS * 1000).toBeGreaterThan(longest)
  })
})
