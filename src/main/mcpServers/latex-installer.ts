import { loggerService } from '@logger'
import { latexInstallerService } from '@main/services/LaTeXInstallerService'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'

import { toolServer } from './toolServer'

const logger = loggerService.withContext('MCPServer:LaTeXInstaller')

class LaTeXInstallerServer {
  readonly server: Server

  constructor() {
    this.server = toolServer('latex-installer-server', '1.0.0')

    this.registerTools()
  }

  private registerTools() {
    const { server } = this
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'latex_installer_get_status',
            description:
              'Inspect current xelatex availability, whether EasyIdea already points its TeX compiler setting to xelatex, and determine the recommended next action for MiKTeX on Windows or BasicTeX on macOS.',
            inputSchema: {
              type: 'object',
              properties: {}
            }
          },
          {
            name: 'latex_installer_install_tex_distribution',
            description:
              'Download and open the official TeX installer for the current platform: MiKTeX on Windows or BasicTeX on macOS. The user may still need to complete OS or installer dialogs.',
            inputSchema: {
              type: 'object',
              properties: {}
            }
          },
          {
            name: 'latex_installer_install_miktex',
            description:
              'Legacy alias for latex_installer_install_tex_distribution. On macOS it should open BasicTeX instead of MiKTeX.',
            inputSchema: {
              type: 'object',
              properties: {}
            }
          },
          {
            name: 'latex_installer_wait_until_ready',
            description:
              "Poll until xelatex becomes available after installation, then optionally write EasyIdea's TeX compiler setting to xelatex automatically.",
            inputSchema: {
              type: 'object',
              properties: {
                timeoutMs: {
                  type: 'number',
                  description: 'Maximum wait time in milliseconds.',
                  default: 600000
                },
                autoConfigure: {
                  type: 'boolean',
                  description: 'Whether to configure EasyIdea to use xelatex when found.',
                  default: true
                }
              }
            }
          },
          {
            name: 'latex_installer_configure_xelatex',
            description:
              "Write EasyIdea's TeX compiler setting (`latexPdflatexPath`) to xelatex. Use this immediately when the user provides a concrete xelatex path; omit path to auto-discover.",
            inputSchema: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'Optional explicit xelatex path.'
                }
              }
            }
          },
          {
            name: 'latex_installer_open_manual_download',
            description:
              'Open the official platform-appropriate download page as a fallback when direct installation cannot proceed.',
            inputSchema: {
              type: 'object',
              properties: {}
            }
          }
        ]
      }
    })

    server.setRequestHandler(CallToolRequestSchema, async (call) => {
      const { name, arguments: args } = call.params

      try {
        switch (name) {
          case 'latex_installer_get_status': {
            return this.toTextResult(await latexInstallerService.getStatus())
          }
          case 'latex_installer_install_tex_distribution':
          case 'latex_installer_install_miktex': {
            return this.toTextResult(await latexInstallerService.installTeXDistribution())
          }
          case 'latex_installer_wait_until_ready': {
            const timeoutMs = Number((args as { timeoutMs?: number })?.timeoutMs || 600000)
            const autoConfigure = (args as { autoConfigure?: boolean })?.autoConfigure !== false
            return this.toTextResult(await latexInstallerService.waitUntilReady(timeoutMs, autoConfigure))
          }
          case 'latex_installer_configure_xelatex': {
            const preferredPath = String((args as { path?: string })?.path || '').trim() || undefined
            return this.toTextResult(await latexInstallerService.configureXeLaTeX(preferredPath))
          }
          case 'latex_installer_open_manual_download': {
            return this.toTextResult(await latexInstallerService.openManualDownloadPage())
          }
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Tool ${name} not found`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error(`LaTeX installer tool failed: ${name}`, error as Error)
        throw new McpError(ErrorCode.InternalError, message)
      }
    })
  }

  private toTextResult(payload: unknown) {
    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(payload, null, 2)
        }
      ]
    }
  }
}

export default LaTeXInstallerServer
