import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('plotly.js-dist-min', () => ({
  default: {}
}))

vi.mock('@renderer/hooks/useSettings', () => ({
  useSettings: () => ({ fontSize: 14 })
}))

vi.mock('@renderer/components/OpenCodeSession/OpenCodeTimelineMessageItem', () => ({
  default: ({
    body,
    children,
    content,
    timestamp
  }: {
    body?: ReactNode
    children?: ReactNode
    content?: string
    timestamp?: number
  }) => (
    <div>
      {body || content || ''}
      {timestamp ? <time>{timestamp}</time> : null}
      {children}
    </div>
  )
}))

vi.mock('@renderer/services/CodingWorkspaceGateway', () => ({
  default: {
    getActiveWorkspace: vi.fn().mockResolvedValue({ kind: 'local', rootPath: 'F:\\works\\EasyIdea' })
  }
}))

vi.mock('@renderer/pages/project/coding/codingFileOpenSupport', () => ({
  canOpenLocalCodingFile: vi.fn().mockResolvedValue(true)
}))

vi.mock('@renderer/utils/file', () => ({
  isTextFile: vi.fn().mockResolvedValue(true)
}))

import i18n from '@renderer/i18n'

import OpenCodeProjectedMessageItem from './OpenCodeProjectedMessageItem'

describe('OpenCodeProjectedMessageItem', () => {
  // jsdom 报 en-US，这里的断言按中文界面写
  beforeAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  it('renders waiting text for empty ResearchClaw assistant messages', () => {
    render(
      <OpenCodeProjectedMessageItem
        message={{
          content: '',
          id: 'assistant-empty',
          openCodeParts: [],
          role: 'assistant',
          timestamp: Date.now()
        }}
        route="researchclaw"
        total={1}
      />
    )

    expect(screen.getByText('AI 正在生成中…')).toBeInTheDocument()
  })

  it('falls back safely when openCodeParts is missing', () => {
    render(
      <OpenCodeProjectedMessageItem
        message={
          {
            content: '',
            id: 'assistant-no-parts',
            role: 'assistant',
            timestamp: Date.now()
          } as any
        }
        route="researchclaw"
        total={1}
      />
    )

    expect(screen.getByText('AI 正在生成中…')).toBeInTheDocument()
  })

  it('keeps real assistant content when available', () => {
    render(
      <OpenCodeProjectedMessageItem
        message={{
          content: '已收到请求',
          id: 'assistant-content',
          openCodeParts: [],
          role: 'assistant',
          timestamp: 1780736647000
        }}
        route="researchclaw"
        total={1}
      />
    )

    expect(screen.getByText('已收到请求')).toBeInTheDocument()
    expect(screen.getByText('1780736647000')).toBeInTheDocument()
    expect(screen.queryByText('AI 正在生成中…')).not.toBeInTheDocument()
  })

  it('renders changed files review blocks for OpenCode tool output', async () => {
    const user = userEvent.setup()
    render(
      <OpenCodeProjectedMessageItem
        message={{
          content: '',
          id: 'assistant-review',
          openCodeParts: [
            {
              id: 'tool-1',
              input: {
                content: 'console.log("hello")',
                fileName: 'src/generated/demo.ts'
              },
              output: {
                filePath: 'F:\\works\\EasyIdea\\src\\generated\\demo.ts'
              },
              status: 'done',
              toolCallId: 'tool-call-1',
              toolName: 'coding_create_file',
              type: 'tool'
            }
          ],
          role: 'assistant',
          timestamp: Date.now()
        }}
        projectDataPath={'F:\\works\\EasyIdea'}
        projectId="project-1"
        route="researchclaw"
        total={1}
      />
    )

    expect(screen.getByText('1 个文件已更改')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /1 个文件已更改/i }))
    expect(screen.getByText('F:/works/EasyIdea/src/generated/demo.ts')).toBeInTheDocument()
  })

  it('opens relative changed-file paths through the project coding page', async () => {
    const user = userEvent.setup()
    const navigateMainWindow = vi.fn().mockResolvedValue(undefined)
    ;(window as any).api = {
      file: {
        showInFolder: vi.fn().mockResolvedValue(undefined)
      },
      researchClaw: {
        navigateMainWindow
      }
    }

    render(
      <OpenCodeProjectedMessageItem
        message={{
          content: '',
          id: 'assistant-review-relative',
          openCodeParts: [
            {
              id: 'tool-1',
              input: {
                content: 'console.log("hello")',
                fileName: 'src/generated/demo.ts'
              },
              output: {},
              status: 'done',
              toolCallId: 'tool-call-1',
              toolName: 'coding_create_file',
              type: 'tool'
            }
          ],
          role: 'assistant',
          timestamp: Date.now()
        }}
        projectDataPath={'F:\\works\\EasyIdea'}
        projectId="project-1"
        route="researchclaw"
        total={1}
      />
    )

    await user.click(screen.getByRole('button', { name: /1 个文件已更改/i }))
    await user.click(screen.getByLabelText('打开文件'))

    expect(navigateMainWindow).toHaveBeenCalledTimes(1)
    const [url, options] = navigateMainWindow.mock.calls[0]
    expect(options).toEqual({ focus: true })
    expect(url).toContain('/project/project-1/coding?')
    const query = new URLSearchParams(String(url).split('?')[1])
    expect(query.get('openFile')).toBe('F:\\works\\EasyIdea\\src\\generated\\demo.ts')
  })

  it('renders changed files review blocks for path-only Edit tools', async () => {
    const user = userEvent.setup()
    render(
      <OpenCodeProjectedMessageItem
        message={{
          content: '',
          id: 'assistant-path-only-edit',
          openCodeParts: [
            {
              id: 'tool-1',
              input: {
                filePath: 'D:\\EasyIdeaProjects\\SIGPRO1103_20260427162521\\codes\\smoke_test.py'
              },
              output: 'The file has been updated.',
              status: 'done',
              toolCallId: 'tool-call-1',
              toolName: 'Edit',
              type: 'tool'
            }
          ],
          role: 'assistant',
          timestamp: Date.now()
        }}
        projectDataPath={'D:\\EasyIdeaProjects\\SIGPRO1103_20260427162521'}
        projectId="project-1"
        route="researchclaw"
        total={1}
      />
    )

    expect(screen.getByText('1 个文件已更改')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /1 个文件已更改/i }))
    expect(screen.getByText('D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py')).toBeInTheDocument()
    expect(screen.getAllByText('+0').length).toBeGreaterThan(0)
    expect(screen.getAllByText('-0').length).toBeGreaterThan(0)
  })

  it('renders changed files review blocks for EasyIdea domain file replace tools', async () => {
    const user = userEvent.setup()
    render(
      <OpenCodeProjectedMessageItem
        message={{
          content: '',
          id: 'assistant-domain-file-replace',
          openCodeParts: [
            {
              id: 'tool-1',
              input: {
                filePath: 'D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py',
                newContent: '    waveform = torch.randn(2, config.train.waveform_length)',
                oldContent: '    waveform = torch.randn(2, config.train.waveaveform_length)'
              },
              output: '{"success":true,"verified":true,"replacedChars":62,"newChars":59}',
              status: 'done',
              toolCallId: 'tool-call-1',
              toolName: 'EasyideaDomainFileReplace',
              type: 'tool'
            }
          ],
          role: 'assistant',
          timestamp: Date.now()
        }}
        projectDataPath={'D:\\EasyIdeaProjects\\SIGPRO1103_20260427162521'}
        projectId="project-1"
        route="researchclaw"
        total={1}
      />
    )

    expect(screen.getByText('1 个文件已更改')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /1 个文件已更改/i }))
    expect(screen.getByText('D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py')).toBeInTheDocument()
    expect(screen.getAllByText('+1').length).toBeGreaterThan(0)
    expect(screen.getAllByText('-1').length).toBeGreaterThan(0)
  })

  it('renders terminal aggregate changed files after the final assistant message', async () => {
    const user = userEvent.setup()
    render(
      <OpenCodeProjectedMessageItem
        aggregateOpenCodeParts={[
          {
            id: 'tool-1',
            input: {
              filePath: 'D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py',
              newContent: 'line two',
              oldContent: 'line one'
            },
            output: '{"success":true}',
            status: 'done',
            toolCallId: 'tool-call-1',
            toolName: 'EasyideaDomainFileReplace',
            type: 'tool'
          },
          {
            id: 'tool-2',
            input: {
              filePath: 'D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py',
              newContent: 'line three',
              oldContent: 'line two'
            },
            output: '{"success":true}',
            status: 'done',
            toolCallId: 'tool-call-2',
            toolName: 'EasyideaDomainFileReplace',
            type: 'tool'
          }
        ]}
        message={{
          content: '已完成。',
          finish: 'stop',
          id: 'assistant-final',
          openCodeParts: [
            {
              id: 'text-1',
              text: '已完成。',
              type: 'text'
            },
            {
              id: 'step-finish-1',
              status: 'info',
              title: '步骤结束',
              type: 'status'
            }
          ],
          role: 'assistant',
          timestamp: Date.now()
        }}
        projectDataPath={'D:\\EasyIdeaProjects\\SIGPRO1103_20260427162521'}
        projectId="project-1"
        route="researchclaw"
        total={1}
      />
    )

    expect(screen.getByText('全部文件更改 · 1 个文件已更改')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /全部文件更改/i }))
    expect(screen.getByText('D:/EasyIdeaProjects/SIGPRO1103_20260427162521/codes/smoke_test.py')).toBeInTheDocument()
    expect(screen.getAllByText('+2').length).toBeGreaterThan(0)
    expect(screen.getAllByText('-2').length).toBeGreaterThan(0)
  })
})
