import { ArrowsIn, ArrowsOut, Camera, Code, Columns, Eye, X } from '@phosphor-icons/react'
import CodeEditor from '@renderer/components/CodeEditor'
import { CopyIcon, FilePngIcon } from '@renderer/components/Icons'
import { isMac } from '@renderer/config/constant'
import { captureScrollableIframeAsBlob, captureScrollableIframeAsDataURL } from '@renderer/utils/image'
import type { ButtonProps } from 'antd'
import { Button, Dropdown, Modal, Splitter, Tooltip, Typography } from 'antd'
import type { MouseEvent, ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { css } from 'styled-components'

import { pageFileStem, withFallbackCss } from './htmlArtifact'

type Layout = 'split' | 'code' | 'preview'

const LAYOUTS: { layout: Layout; labelKey: string; icon: ReactNode }[] = [
  { layout: 'split', labelKey: 'html_artifacts.split', icon: <Columns size={14} /> },
  { layout: 'code', labelKey: 'html_artifacts.code', icon: <Code size={14} /> },
  { layout: 'preview', labelKey: 'html_artifacts.preview', icon: <Eye size={14} /> }
]

/** The page editor: line numbers and keys on, wrapped, and updated in place while the page streams in. */
const EDITOR_OPTIONS = { stream: true, lineNumbers: true, keymap: true }

const EDITOR_STYLE = { minHeight: 0 }
/** The page may run scripts and forms, and read its own (same-origin) frame for the screenshot. */
const FRAME_SANDBOX = 'allow-scripts allow-same-origin allow-forms'

/** A borderless icon button of the header; the window cannot be dragged by it. */
const HeaderButton = ({ className, ...props }: ButtonProps) => (
  <Button type="text" className={className ? `nodrag ${className}` : 'nodrag'} {...props} />
)

/** Double clicks on the controls must not reach the header, where they toggle full screen. */
const keepDoubleClick = (event: MouseEvent) => event.stopPropagation()

interface HtmlArtifactDialogProps {
  open: boolean
  title: string
  html: string
  onClose: () => void
}

/**
 * Popup of an HTML artifact: the page in a read-only editor, in a preview frame, or both side by side. Opens full
 * screen (the page behind it does not scroll); the header's button or a double click on the header switches
 * to a centred window and back. The camera menu saves a screenshot of the whole preview as PNG or copies it.
 */
export default function HtmlArtifactDialog({ open, title, html, onClose }: HtmlArtifactDialogProps) {
  const { t } = useTranslation()
  const label = {
    capture: t('html_artifacts.capture.label'),
    frame: t('common.html_preview'),
    empty: t('html_artifacts.empty_preview', 'No content to preview')
  }
  const [layout, setLayout] = useState<Layout>('split')
  const [fullScreen, setFullScreen] = useState(true)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const framed = useMemo(() => withFallbackCss(html), [html])
  const toggleFullScreen = () => setFullScreen(!fullScreen)

  useEffect(() => {
    if (!open || !fullScreen) return
    const { style } = document.body
    const before = style.overflow
    style.overflow = 'hidden'
    return () => {
      style.overflow = before
    }
  }, [open, fullScreen])

  const saveScreenshot = async () => {
    const picture = await captureScrollableIframeAsDataURL(frameRef)
    if (picture) window.api.file.saveImage(pageFileStem(html), picture)
  }

  const copyScreenshot = () =>
    captureScrollableIframeAsBlob(frameRef, async (png) => {
      if (!png) return
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      window.toast.success(t('message.copy.success'))
    })

  const screenshotMenu = (
    [
      ['capture_to_file', 'html_artifacts.capture.to_file', FilePngIcon, saveScreenshot],
      ['capture_to_clipboard', 'html_artifacts.capture.to_clipboard', CopyIcon, copyScreenshot]
    ] as const
  ).map(([key, labelKey, Icon, take]) => ({
    key,
    label: t(labelKey),
    icon: <Icon size={14} className="lucide-custom" />,
    onClick: () => void take()
  }))

  const header = (
    <TitleBar className={fullScreen ? 'drag' : undefined} onDoubleClick={toggleFullScreen}>
      <TitleSide $fullScreen={fullScreen}>
        <PageTitle ellipsis={{ tooltip: true }}>{title}</PageTitle>
      </TitleSide>
      <Middle>
        <LayoutSwitch className="nodrag" onDoubleClick={keepDoubleClick}>
          {LAYOUTS.map((choice) => (
            <LayoutButton
              key={choice.layout}
              size="small"
              type={layout === choice.layout ? 'primary' : 'default'}
              icon={choice.icon}
              onClick={() => setLayout(choice.layout)}>
              {t(choice.labelKey)}
            </LayoutButton>
          ))}
        </LayoutSwitch>
      </Middle>
      <ControlSide onDoubleClick={keepDoubleClick}>
        <Dropdown trigger={['click']} menu={{ items: screenshotMenu }}>
          <Tooltip title={label.capture} mouseLeaveDelay={0}>
            <HeaderButton icon={<Camera size={16} />} />
          </Tooltip>
        </Dropdown>
        <HeaderButton icon={fullScreen ? <ArrowsIn size={16} /> : <ArrowsOut size={16} />} onClick={toggleFullScreen} />
        <HeaderButton icon={<X size={16} />} onClick={onClose} />
      </ControlSide>
    </TitleBar>
  )

  const editor = (
    <EditorPane>
      <CodeEditor
        value={html}
        language="html"
        editable
        readOnly
        height="100%"
        expanded={false}
        wrapped
        style={EDITOR_STYLE}
        options={EDITOR_OPTIONS}
      />
    </EditorPane>
  )

  // a new page gets a new frame (key), so the preview never shows a half-updated document
  const preview = (
    <PreviewPane>
      {html.trim() ? (
        <Frame key={framed} ref={frameRef} srcDoc={framed} title={label.frame} sandbox={FRAME_SANDBOX} />
      ) : (
        <NothingToShow>
          <p>{label.empty}</p>
        </NothingToShow>
      )}
    </PreviewPane>
  )

  let content: ReactNode = null
  if (layout === 'code') content = editor
  else if (layout === 'preview') content = preview
  else if (layout === 'split') {
    content = (
      <Splitter>
        {[editor, preview].map((pane, side) => (
          <Splitter.Panel key={side} defaultSize="50%" min="25%">
            {pane}
          </Splitter.Panel>
        ))}
      </Splitter>
    )
  }

  return (
    <Window
      $fullScreen={fullScreen}
      title={header}
      open={open}
      afterClose={onClose}
      centered={!fullScreen}
      destroyOnHidden
      forceRender={fullScreen}
      mask={!fullScreen}
      maskClosable={false}
      width={fullScreen ? '100vw' : '90vw'}
      style={{ maxWidth: fullScreen ? '100vw' : '1400px', height: fullScreen ? '100vh' : 'auto' }}
      zIndex={fullScreen ? 10000 : 1000}
      footer={null}
      closable={false}>
      <Stage>{content}</Stage>
    </Window>
  )
}

const Window = styled(Modal)<{ $fullScreen: boolean }>`
  ${({ $fullScreen }) =>
    $fullScreen
      ? css`
          position: fixed !important; top: 0 !important; left: 0 !important; z-index: 10000 !important;
          .ant-modal-wrap { position: fixed !important; inset: 0 !important; padding: 0 !important; }
          .ant-modal { position: fixed !important; inset: 0 !important; margin: 0 !important; padding: 0 !important; max-width: none !important; }
          .ant-modal-body { height: calc(100vh - 45px) !important; }
        `
      : css`
          .ant-modal-body { height: 80vh !important; }
        `}

  .ant-modal-body {
    display: flex !important; flex-direction: column !important;
    padding: 0 !important; max-height: initial !important;
  }
  .ant-modal-content {
    overflow: hidden; padding: 0 !important;
    border-radius: ${({ $fullScreen }) => ($fullScreen ? '0px' : '12px')};
    height: ${({ $fullScreen }) => ($fullScreen ? '100vh' : 'auto')};
  }
  .ant-modal-header {
    margin-bottom: 0 !important; padding: 10px !important; border-radius: 0 !important;
    border-bottom: 1px solid var(--color-border); background: var(--color-background);
  }
  ::-webkit-scrollbar { width: 8px; }
`

const TitleBar = styled.div`
  position: relative; display: flex; align-items: center; justify-content: space-between; gap: 16px;
`

// full screen on macOS leaves room for the window buttons
const TitleSide = styled.div<{ $fullScreen: boolean }>`
  flex: 1; min-width: 0;
  padding-left: ${({ $fullScreen }) => ($fullScreen && isMac ? '65px' : '12px')};
`

const Middle = styled.div`
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
`

const ControlSide = styled.div`
  flex: 1; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding-right: 12px;
`

const PageTitle = styled(Typography.Text)`
  width: 50%; overflow: hidden; white-space: nowrap;
  font-size: 16px; font-weight: bold; color: var(--color-text);
`

const LayoutSwitch = styled.div`
  display: flex; gap: 8px; padding: 4px;
  background: var(--color-background-mute); border: 1px solid var(--color-border); border-radius: 8px;
  -webkit-app-region: no-drag;
`

const LayoutButton = styled(Button)`
  border: none; box-shadow: none;
  &.ant-btn-primary { background: var(--color-primary); color: white; }
  &.ant-btn-default { background: transparent; color: var(--color-text-secondary); }
  &.ant-btn-default:hover { background: var(--color-background); color: var(--color-text); }
`

const Stage = styled.div`
  display: flex; flex: 1; width: 100%; height: 100%; overflow: hidden; background: var(--color-background);
  .ant-splitter { width: 100%; height: 100%; border: none; }
  .ant-splitter .ant-splitter-pane { overflow: hidden; }
`

const EditorPane = styled.div`
  position: relative; display: grid; grid-template-rows: 1fr auto;
  width: 100%; height: 100%; overflow: hidden;
`

const PreviewPane = styled.div`
  width: 100%; height: 100%; overflow: hidden; background: white;
`

const Frame = styled.iframe`
  width: 100%; height: 100%; border: none; background: white;
`

const NothingToShow = styled.div`
  display: flex; justify-content: center; align-items: center; width: 100%; height: 100%;
  font-size: 14px; color: var(--color-text-secondary); background: var(--color-background-soft);
`
