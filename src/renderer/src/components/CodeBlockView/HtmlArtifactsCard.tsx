import { loggerService } from '@logger'
import { Code, Download, Globe, Link, Sparkle } from '@phosphor-icons/react'
import { useTheme } from '@renderer/context/ThemeProvider'
import type { ThemeMode } from '@renderer/types'
import { extractHtmlTitle, getFileNameFromHtmlTitle } from '@renderer/utils/formats'
import { Button } from 'antd'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipLoader } from 'react-spinners'
import styled, { css, keyframes } from 'styled-components'

import HtmlArtifactDialog from './HtmlArtifactDialog'

const logger = loggerService.withContext('HtmlArtifactsCard')

/** Colours of the little terminal that shows the end of a page while it streams in. */
const TERMINAL = {
  dark: { background: '#1e1e1e', text: '#cccccc', prompt: '#00ff00' },
  light: { background: '#f0f0f0', text: '#333333', prompt: '#007700' }
}
const terminalOf = (theme: ThemeMode) => (theme === 'dark' ? TERMINAL.dark : TERMINAL.light)

interface HtmlArtifactsCardProps {
  /** The page from an ```html block. */
  html: string
  /** The block is still streaming in. */
  isStreaming?: boolean
}

/**
 * Card for an HTML page in a chat answer (fancy code blocks on): the page title and, while the page streams in,
 * a spinner or its last three lines; once it is complete, buttons to preview it in a popup, open it in the
 * browser or download it.
 */
export default function HtmlArtifactsCard({ html, isStreaming = false }: HtmlArtifactsCardProps) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const [popupOpen, setPopupOpen] = useState(false)
  const label = {
    preview: t('chat.artifacts.button.preview'),
    browser: t('chat.artifacts.button.openExternal'),
    download: t('code_block.download.label'),
    generating: t('html_artifacts.generating', 'Generating content...')
  }

  const page = html || ''
  const title = extractHtmlTitle(page) || 'HTML Artifacts'
  const filled = page.trim().length > 0
  const colours = terminalOf(theme)
  const openPopup = () => setPopupOpen(true)

  // the browser opens a temporary copy of the page
  const openInBrowser = async () => {
    const file = await window.api.file.createTempFile('artifacts-preview.html')
    await window.api.file.write(file, page)
    if (!window.api.shell?.openExternal) {
      logger.error(t('chat.artifacts.preview.openExternal.error.content'))
      return
    }
    window.api.shell.openExternal(`file://${file}`)
  }

  const savePage = async () => {
    await window.api.file.save(`${getFileNameFromHtmlTitle(title) || 'html-artifact'}.html`, page)
    window.toast.success(t('message.download.success'))
  }

  let body: ReactNode
  if (isStreaming && !filled) {
    body = (
      <Waiting>
        <ClipLoader color="var(--color-primary)" size={20} />
        <WaitingText>{label.generating}</WaitingText>
      </Waiting>
    )
  } else if (isStreaming) {
    body = (
      <>
        <Terminal $colours={colours}>
          <TerminalScreen $colours={colours}>
            <TerminalRow>
              <Prompt $colours={colours}>$</Prompt>
              <Tail $colours={colours}>
                {page.trim().split('\n').slice(-3).join('\n')}
                <Caret $colours={colours} />
              </Tail>
            </TerminalRow>
          </TerminalScreen>
        </Terminal>
        <Actions>
          <Button type="primary" icon={<Code />} onClick={openPopup}>
            {label.preview}
          </Button>
        </Actions>
      </>
    )
  } else {
    body = (
      <Actions>
        <Button type="text" icon={<Code />} disabled={!filled} onClick={openPopup}>
          {label.preview}
        </Button>
        <Button type="text" icon={<Link size={14} />} disabled={!filled} onClick={openInBrowser}>
          {label.browser}
        </Button>
        <Button type="text" icon={<Download size={14} />} disabled={!filled} onClick={savePage}>
          {label.download}
        </Button>
      </Actions>
    )
  }

  return (
    <>
      <Card>
        <Head>
          <Badge $streaming={isStreaming}>
            {isStreaming ? <Sparkle size={20} color="white" /> : <Globe size={20} color="white" />}
          </Badge>
          <Titles>
            <PageTitle>{title}</PageTitle>
            <Kind>
              <Code size={12} />
              <span>HTML</span>
            </Kind>
          </Titles>
        </Head>
        <Body>{body}</Body>
      </Card>
      <HtmlArtifactDialog open={popupOpen} title={title} html={page} onClose={() => setPopupOpen(false)} />
    </>
  )
}

type Colours = (typeof TERMINAL)['light']

const Card = styled.div`
  margin: 0 0 10px; overflow: hidden;
  background: var(--color-background); border: 1px solid var(--color-border); border-radius: 8px;
`

const Head = styled.div`
  display: flex; align-items: center; gap: 12px; padding: 20px 24px 16px;
  background: var(--color-background-soft); border-bottom: 1px solid var(--color-border); border-radius: 8px 8px 0 0;
`

// amber while the page streams in, blue when it is complete
const Badge = styled.div<{ $streaming: boolean }>`
  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
  width: 44px; height: 44px; border-radius: 12px; color: white; transition: background 0.3s ease;
  ${({ $streaming }) =>
    $streaming
      ? css`background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); box-shadow: 0 4px 6px -1px rgba(245, 158, 11, 0.3);`
      : css`background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%); box-shadow: 0 4px 6px -1px rgba(59, 130, 246, 0.3);`}
`

const Titles = styled.div`
  flex: 1; display: flex; flex-direction: column; gap: 6px;
`

// one line, cut with an ellipsis
const PageTitle = styled.span`
  font-family: 'Ubuntu'; font-size: 14px; font-weight: bold; line-height: 1.4; color: var(--color-text-1);
  display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden;
`

const Kind = styled.div`
  display: inline-flex; align-items: center; gap: 4px; width: fit-content; padding: 3px 6px;
  font-size: 10px; font-weight: 500; color: var(--color-text-secondary);
  background: var(--color-background-mute); border: 1px solid var(--color-border); border-radius: 6px;
`

const Body = styled.div`
  padding: 0; background: var(--color-background);
`

const Waiting = styled.div`
  display: flex; justify-content: center; align-items: center; gap: 8px; padding: 20px; min-height: 78px;
`

const WaitingText = styled.div`
  font-size: 14px; color: var(--color-text-secondary);
`

const Actions = styled.div`
  display: flex; flex-direction: row; margin: 10px 16px !important;
`

const Terminal = styled.div<{ $colours: Colours }>`
  margin: 16px; overflow: hidden; border-radius: 8px; font-family: var(--code-font-family);
  background: ${({ $colours }) => $colours.background};
`

const TerminalScreen = styled.div<{ $colours: Colours }>`
  padding: 12px; min-height: 80px; font-size: 13px; line-height: 1.4;
  background: ${({ $colours }) => $colours.background}; color: ${({ $colours }) => $colours.text};
`

const TerminalRow = styled.div`
  display: flex; align-items: flex-start; gap: 8px;
`

const Tail = styled.span<{ $colours: Colours }>`
  flex: 1; white-space: pre-wrap; word-break: break-word;
  color: ${({ $colours }) => $colours.text}; background-color: transparent !important;
`

const Prompt = styled.span<{ $colours: Colours }>`
  flex-shrink: 0; font-weight: bold; color: ${({ $colours }) => $colours.prompt};
`

const blink = keyframes`
  0%, 50% { opacity: 1 } 51%, 100% { opacity: 0 }
`

const Caret = styled.span<{ $colours: Colours }>`
  display: inline-block; width: 2px; height: 16px; margin-left: 2px;
  background: ${({ $colours }) => $colours.prompt}; animation: ${blink} 1s infinite;
`
