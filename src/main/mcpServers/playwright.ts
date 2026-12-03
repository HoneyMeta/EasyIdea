import { createRequire } from 'node:module'

import { loggerService } from '@logger'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { app } from 'electron'
import { mkdir } from 'fs/promises'
import { join } from 'path'

import { toolServer } from './toolServer'

const requireFromHere = createRequire(import.meta.url)

const logger = loggerService.withContext('MCPServer:Playwright')

type CaptureArgs = {
  url: string
  outputPath?: string
  fullPage?: boolean
  waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'
  viewportWidth?: number
  viewportHeight?: number
  delayMs?: number
}

function safeFileName(value: string): string {
  return (
    value
      .replace(/[^a-z0-9-_]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'capture'
  )
}

function getPlaywrightChromium() {
  try {
    const playwright = requireFromHere('@playwright/test') as {
      chromium?: {
        launch: (options?: { headless?: boolean }) => Promise<any>
      }
    }

    if (!playwright.chromium) {
      throw new Error('缺少 chromium 导出')
    }

    return playwright.chromium
  } catch (error) {
    throw new McpError(
      ErrorCode.InternalError,
      `Playwright runtime unavailable: ${(error as Error).message}. 请先安装/保留 @playwright/test 依赖。`
    )
  }
}

class PlaywrightCaptureServer {
  readonly server: Server

  constructor() {
    this.server = toolServer('playwright-capture-server', '1.0.0')

    this.registerTools()
  }

  private registerTools() {
    const { server } = this
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'playwright_capture_page',
          description:
            'Open a web page with Playwright, capture a screenshot, and return page metadata plus a text preview.',
          inputSchema: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'Target URL to capture' },
              outputPath: { type: 'string', description: 'Optional absolute screenshot path' },
              fullPage: { type: 'boolean', default: true },
              waitUntil: {
                type: 'string',
                enum: ['load', 'domcontentloaded', 'networkidle'],
                default: 'networkidle'
              },
              viewportWidth: { type: 'number', default: 1440 },
              viewportHeight: { type: 'number', default: 960 },
              delayMs: { type: 'number', default: 1500 }
            },
            required: ['url']
          }
        }
      ]
    }))

    server.setRequestHandler(CallToolRequestSchema, async (call) => {
      if (call.params.name !== 'playwright_capture_page') {
        throw new McpError(ErrorCode.MethodNotFound, `Tool ${call.params.name} not found`)
      }

      const args = (call.params.arguments || {}) as CaptureArgs
      if (!args.url?.trim()) {
        throw new McpError(ErrorCode.InvalidParams, 'url is required')
      }

      const chromium = getPlaywrightChromium()
      const browser = await chromium.launch({ headless: true })
      try {
        const context = await browser.newContext({
          viewport: {
            width: Math.max(320, args.viewportWidth || 1440),
            height: Math.max(320, args.viewportHeight || 960)
          }
        })
        const page = await context.newPage()
        await page.goto(args.url, { waitUntil: args.waitUntil || 'networkidle', timeout: 90000 })
        if ((args.delayMs || 0) > 0) {
          await page.waitForTimeout(args.delayMs || 1500)
        }

        const title = await page.title()
        const textPreview = (
          (await page
            .locator('body')
            .innerText()
            .catch(() => '')) || ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 2000)
        const targetDir = join(app.getPath('temp'), 'easyidea-playwright-captures')
        await mkdir(targetDir, { recursive: true })
        const screenshotPath =
          args.outputPath || join(targetDir, `${safeFileName(title || args.url)}-${Date.now()}.png`)
        await page.screenshot({ path: screenshotPath, fullPage: args.fullPage ?? true })

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  url: args.url,
                  title,
                  screenshotPath,
                  textPreview
                },
                null,
                2
              )
            }
          ]
        }
      } catch (error) {
        logger.error('Playwright capture failed', error as Error, { url: args.url })
        throw new McpError(ErrorCode.InternalError, `Playwright capture failed: ${(error as Error).message}`)
      } finally {
        await browser.close()
      }
    })
  }
}

export default PlaywrightCaptureServer
