/**
 * The three tools of the browser server. Each tool has a JSON schema for the model and a zod schema that
 * checks (and fills defaults into) the arguments it actually receives.
 */
import * as z from 'zod'

import type { CdpBrowserController } from './controller'
import { logger } from './types'

type ToolReply = { content: { type: string; text: string }[]; isError: boolean }

const reply = (text: string, isError = false): ToolReply => ({ content: [{ type: 'text', text }], isError })
const failure = (error: unknown) => reply(error instanceof Error ? error.message : String(error), true)

const field = (type: string, description: string, extra: Record<string, unknown> = {}) => ({
  type,
  description,
  ...extra
})

const openArgs = z.object({
  url: z.url().describe('Address to load'),
  format: z
    .enum(['html', 'txt', 'markdown', 'json'])
    .optional()
    .describe('Return the page in this format; leave out to only open it'),
  timeout: z.number().optional().describe('How long to wait for the page, in ms (default 10000)'),
  privateMode: z.boolean().optional().describe('Use the private window, which keeps nothing (default false)'),
  newTab: z.boolean().optional().describe('Open in a new tab; needed for loading pages in parallel (default false)'),
  showWindow: z.boolean().optional().default(true).describe('Bring the browser window on screen (default true)')
})

const executeArgs = z.object({
  code: z.string().describe('JavaScript evaluated in the page'),
  timeout: z.number().default(5000).describe('How long the script may run, in ms (default 5000)'),
  privateMode: z.boolean().optional().describe('Run in the private window (default false)'),
  tabId: z.string().optional().describe('Tab to run in (from an open result); default is the visible tab')
})

const resetArgs = z.object({
  privateMode: z.boolean().optional().describe('true: the private window, false: the normal one, omitted: both'),
  tabId: z.string().optional().describe('Close only this tab (privateMode must be given too)')
})

export const toolDefinitions = [
  {
    name: 'open',
    description:
      'Load a URL in a browser window. With `format`, the reply is { tabId, content } holding the page in that ' +
      'format; without it the reply is { currentUrl, title, tabId } for follow-up calls to `execute`. ' +
      'Pass newTab=true when opening several URLs at the same time.',
    inputSchema: {
      type: 'object',
      properties: {
        url: field('string', 'Address to load'),
        format: field('string', 'Return the page in this format; leave out to only open it and get its tabId', {
          enum: ['html', 'txt', 'markdown', 'json']
        }),
        timeout: field('number', 'How long to wait for the page, in ms (default 10000)'),
        privateMode: field('boolean', 'Use the private window, which keeps no cookies or storage (default false)'),
        newTab: field('boolean', 'Open in a new tab; needed for loading pages in parallel (default false)'),
        showWindow: field('boolean', 'Bring the browser window on screen (default true)')
      },
      required: ['url']
    }
  },
  {
    name: 'execute',
    description:
      'Run JavaScript in a page that `open` has loaded: click things, fill in forms, read content ' +
      '(document.body.innerText) and so on. Open the page first.',
    inputSchema: {
      type: 'object',
      properties: {
        code: field(
          'string',
          'JavaScript to evaluate, e.g. document.title, document.body.innerText, document.querySelector("button").click()'
        ),
        timeout: field('number', 'How long the script may run, in ms (default 5000)'),
        privateMode: field('boolean', 'Run in the private window (default false)'),
        tabId: field('string', 'Tab to run in, as returned by open; default is the visible tab')
      },
      required: ['code']
    }
  },
  {
    name: 'reset',
    description:
      'Close browser tabs or windows and free their resources. Call it when you are done browsing; with no ' +
      'arguments everything is closed.',
    inputSchema: {
      type: 'object',
      properties: {
        privateMode: field('boolean', 'true: the private window, false: the normal window, omitted: both'),
        tabId: field('string', 'Close only this tab (privateMode must be given too)')
      }
    }
  }
]

async function open(browser: CdpBrowserController, input: unknown): Promise<ToolReply> {
  try {
    const { url, format, ...where } = openArgs.parse(input)
    const result = format ? await browser.fetch(url, format, where) : await browser.open(url, where)
    return reply(JSON.stringify(result))
  } catch (error) {
    logger.error('Open failed', { error, url: (input as { url?: unknown } | null)?.url })
    return failure(error)
  }
}

async function execute(browser: CdpBrowserController, input: unknown): Promise<ToolReply> {
  const { code, timeout, privateMode = false, tabId } = executeArgs.parse(input)
  try {
    const value = await browser.execute(code, { timeout, privateMode, tabId })
    return reply(typeof value === 'string' ? value : JSON.stringify(value))
  } catch (error) {
    logger.error('Execute failed', { error, code: code.slice(0, 100), privateMode, tabId })
    return failure(error)
  }
}

async function reset(browser: CdpBrowserController, input: unknown): Promise<ToolReply> {
  try {
    await browser.reset(resetArgs.parse(input))
    return reply('reset')
  } catch (error) {
    logger.error('Reset failed', { error })
    return failure(error)
  }
}

export const toolHandlers: Record<string, (browser: CdpBrowserController, input: unknown) => Promise<ToolReply>> = {
  open,
  execute,
  reset
}
