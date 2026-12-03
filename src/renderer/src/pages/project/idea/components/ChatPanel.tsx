/**
 * Chat Panel - 辅助对话框，支持节点上下文和节点操作
 */
import {
  ChatCircle,
  ChatDots,
  GitBranch,
  Paperclip,
  PaperPlaneTilt,
  Sparkle,
  SpinnerGap,
  X
} from '@phosphor-icons/react'
import { Button, Input, Tooltip } from 'antd'
import MarkdownIt from 'markdown-it'
import type { FC } from 'react'
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { renderMarkdownWithKatex } from '../../shared/renderMarkdownWithKatex'
import type { MindMapAction } from '../types/mindMapActions'
import { extractActionsFromChat } from '../utils/parseAIResponse'

const md = new MarkdownIt({ html: true, breaks: true, linkify: true })

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  images?: string[]
  timestamp: number
  actions?: MindMapAction[]
}

export interface ChatPanelProps {
  selectedNodes: Array<{ id: string; label: string }>
  messages: ChatMessage[]
  onSend: (
    message: string,
    context: string[],
    options?: { images?: string[]; enableReasoning?: boolean; enableWebSearch?: boolean }
  ) => Promise<void>
  onClear: () => void
  loading: boolean
  onClose?: () => void
  onExecuteActions?: (actions: MindMapAction[]) => void
  /** 一秒生成按钮插槽 */
  crossGenerateSlot?: React.ReactNode
  /** 回滚到指定消息索引 */
  onRollback?: (index: number) => void
}

export const ChatPanel: FC<ChatPanelProps> = ({
  selectedNodes,
  messages,
  onSend,
  onClear,
  loading,
  onClose,
  onExecuteActions,
  crossGenerateSlot,
  onRollback
}) => {
  const { t } = useTranslation()
  const [input, setInput] = useState('')
  const [pastedImages, setPastedImages] = useState<string[]>([])
  const [enableReasoning, setEnableReasoning] = useState(false)
  const [enableWebSearch, setEnableWebSearch] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items
    if (!items) return
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        const file = item.getAsFile()
        if (!file) continue
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setPastedImages((prev) => [...prev, reader.result as string])
          }
        }
        reader.readAsDataURL(file)
      }
    }
  }, [])

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files) return
    for (const file of Array.from(files)) {
      if (file.type.startsWith('image/')) {
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setPastedImages((prev) => [...prev, reader.result as string])
          }
        }
        reader.readAsDataURL(file)
      }
    }
    e.target.value = ''
  }, [])

  const handleSend = useCallback(async () => {
    if (!input.trim() || loading) return
    const nodeIds = selectedNodes.map((n) => n.id)
    const images = pastedImages.length > 0 ? [...pastedImages] : undefined
    await onSend(input.trim(), nodeIds, { images, enableReasoning, enableWebSearch })
    setInput('')
    setPastedImages([])
    // Scroll to bottom
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }, 100)
  }, [input, loading, selectedNodes, onSend, pastedImages, enableReasoning, enableWebSearch])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <Container>
      <Header>
        <HeaderTitle>
          <ChatCircle size={16} />
          <span>{t('idea.chat', '对话')}</span>
        </HeaderTitle>
        <HeaderActions>
          {crossGenerateSlot}
          <Tooltip title={t('idea.chatNewSession')}>
            <ClearButton onClick={onClear}>
              <ChatDots size={14} />
            </ClearButton>
          </Tooltip>
          {onClose && (
            <ClearButton onClick={onClose} title={t('common.close', '关闭')}>
              <X size={14} />
            </ClearButton>
          )}
        </HeaderActions>
      </Header>

      {selectedNodes.length > 0 && (
        <ContextBar>
          <ContextLabel>{t('idea.chatContext', '上下文')}:</ContextLabel>
          <ContextNodes>
            {selectedNodes.map((node) => (
              <ContextNode key={node.id}>{node.label}</ContextNode>
            ))}
          </ContextNodes>
        </ContextBar>
      )}

      <MessagesContainer>
        {messages.length === 0 ? (
          <EmptyState>
            <ChatCircle size={32} opacity={0.3} />
            <span>{t('idea.chatEmpty', '选择节点并开始对话')}</span>
          </EmptyState>
        ) : (
          messages.map((msg, idx) => {
            // Check for actions in assistant messages
            const actions = msg.role === 'assistant' ? msg.actions || extractActionsFromChat(msg.content) : null
            // Strip action blocks from display content (all formats)
            const displayContent =
              msg.role === 'assistant'
                ? msg.content
                    .replace(/```actions\s*\n?[\s\S]*?```/g, '')
                    .replace(/```json\s*\n?\s*\{[\s\S]*?"actions"\s*:[\s\S]*?\}\s*```/g, '')
                    .trim()
                : msg.content
            const html = msg.role === 'assistant' ? renderMarkdownWithKatex(md, displayContent) : ''
            return (
              <Message key={msg.id} $role={msg.role}>
                {msg.role === 'assistant' ? (
                  <MarkdownContent dangerouslySetInnerHTML={{ __html: html }} />
                ) : (
                  <MessageContent>{displayContent}</MessageContent>
                )}
                {actions && actions.length > 0 && (
                  <ActionDetailList>
                    {actions.map((action, i) => (
                      <ActionDetailItem key={i}>
                        <ActionType>{action.type}</ActionType>
                        <ActionInfo>
                          {action.type === 'add_node' && `→ ${(action as any).label || ''}`}
                          {action.type === 'edit_node' && `${(action as any).nodeId}: ${(action as any).label || ''}`}
                          {action.type === 'delete_node' && `${(action as any).nodeId}`}
                          {action.type === 'set_main_branch' && `${(action as any).nodeId}`}
                        </ActionInfo>
                      </ActionDetailItem>
                    ))}
                  </ActionDetailList>
                )}
                {actions && actions.length > 0 && onExecuteActions && (
                  <ActionApplyBar>
                    <ActionApplyButton onClick={() => onExecuteActions(actions)}>
                      <GitBranch size={12} />
                      {t('idea.chatApplyActions', { count: actions.length })}
                    </ActionApplyButton>
                  </ActionApplyBar>
                )}
                {msg.role === 'user' && idx > 0 && !loading && onRollback && (
                  <RollbackBtn className="rollback-btn" onClick={() => onRollback(idx)} title={t('idea.chatRollback')}>
                    ↩
                  </RollbackBtn>
                )}
              </Message>
            )
          })
        )}
        <div ref={messagesEndRef} />
      </MessagesContainer>

      <InputArea>
        {pastedImages.length > 0 && (
          <ImagePreviewRow>
            {pastedImages.map((img, i) => (
              <ImageThumb key={i}>
                <img src={img} alt="" />
                <RemoveImgBtn onClick={() => setPastedImages((prev) => prev.filter((_, j) => j !== i))}>
                  <X size={10} />
                </RemoveImgBtn>
              </ImageThumb>
            ))}
          </ImagePreviewRow>
        )}
        <InputRow>
          <ToggleRow>
            <Tooltip title={t('idea.chatDeepThinking')}>
              <ToggleBtn $active={enableReasoning} onClick={() => setEnableReasoning((v) => !v)}>
                <Sparkle size={14} />
              </ToggleBtn>
            </Tooltip>
            <Tooltip title={t('idea.chatWebSearch')}>
              <ToggleBtn $active={enableWebSearch} onClick={() => setEnableWebSearch((v) => !v)}>
                🌐
              </ToggleBtn>
            </Tooltip>
            <Tooltip title={t('idea.chatUploadImage')}>
              <ToggleBtn $active={false} onClick={() => fileInputRef.current?.click()}>
                <Paperclip size={14} />
              </ToggleBtn>
            </Tooltip>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={handleFileSelect}
            />
          </ToggleRow>
          <Input.TextArea
            placeholder={t('idea.chatPlaceholder', '输入消息或修改指令...')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            autoSize={{ minRows: 1, maxRows: 4 }}
            disabled={loading}
          />
          <SendButton
            type="primary"
            icon={loading ? <SpinnerGap size={16} className="spin" /> : <PaperPlaneTilt size={16} />}
            onClick={handleSend}
            disabled={!input.trim() || loading}
          />
        </InputRow>
      </InputArea>
    </Container>
  )
}

const Container = styled.div`
  display: flex; flex-direction: column; height: 100%; border: 0.5px solid var(--color-border);
  border-radius: 8px; background: var(--color-background); overflow: hidden;
`

const Header = styled.div`
  display: flex; align-items: center; justify-content: space-between; padding: 10px 12px;
  border-bottom: 0.5px solid var(--color-border);
`

const HeaderTitle = styled.div`
  display: flex; align-items: center; gap: 8px; font-weight: 500;
`

const HeaderActions = styled.div`
  display: flex; align-items: center; gap: 4px;
`

const ClearButton = styled.button`
  display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: none;
  border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer;
  &:hover { background: var(--color-background-soft); color: var(--color-text); }
`

const ContextBar = styled.div`
  display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: var(--color-primary-bg);
  border-bottom: 0.5px solid var(--color-border); font-size: 12px;
`

const ContextLabel = styled.span`
  color: var(--color-text-3); flex-shrink: 0;
`

const ContextNodes = styled.div`
  display: flex; flex-wrap: wrap; gap: 4px;
`

const ContextNode = styled.span`
  padding: 2px 8px; background: var(--color-primary); color: white; border-radius: 4px; font-size: 11px;
  max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const MessagesContainer = styled.div`
  flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 12px;
`

const EmptyState = styled.div`
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; height: 100%;
  color: var(--color-text-3); font-size: 13px;
`

const Message = styled.div<{ $role: 'user' | 'assistant' }>`
  max-width: 85%; padding: 10px 12px; border-radius: 12px;
  background: ${({ $role }) => ($role === 'user' ? 'var(--color-primary)' : 'var(--color-background-soft)')};
  color: ${({ $role }) => ($role === 'user' ? 'white' : 'var(--color-text)')};
  align-self: ${({ $role }) => ($role === 'user' ? 'flex-end' : 'flex-start')};
  font-size: 13px; line-height: 1.5; position: relative;
  &:hover .rollback-btn { opacity: 1; }
`

const RollbackBtn = styled.button`
  position: absolute; top: 2px; right: 2px; width: 20px; height: 20px; border: none; border-radius: 4px;
  background: rgba(0, 0, 0, 0.1); color: white; font-size: 12px; cursor: pointer; opacity: 0; display: flex;
  align-items: center; justify-content: center; transition: opacity 0.15s;
  &:hover { background: rgba(0, 0, 0, 0.25); }
`

const MessageContent = styled.div`
  white-space: pre-wrap; word-break: break-word; user-select: text;
`

const MarkdownContent = styled.div`
  font-size: 13px; line-height: 1.6; word-break: break-word; user-select: text;
  p { margin: 0 0 8px; &:last-child { margin-bottom: 0; } }
  ul, ol { margin: 4px 0; padding-left: 20px; }
  li { margin: 2px 0; }
  code { background: rgba(0, 0, 0, 0.06); padding: 1px 4px; border-radius: 3px; font-size: 12px; }
  pre { background: rgba(0, 0, 0, 0.06); padding: 8px; border-radius: 6px; overflow-x: auto; margin: 8px 0; }
  pre code { background: none; padding: 0; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  th, td { border: 1px solid var(--color-border); padding: 4px 8px; font-size: 12px; }
  th { background: rgba(0, 0, 0, 0.04); }
  blockquote { margin: 4px 0; padding-left: 12px; border-left: 3px solid var(--color-border); color: var(--color-text-2); }
  strong { font-weight: 600; }
  a { color: var(--color-primary); }
  .katex-display { margin: 8px 0; overflow-x: auto; overflow-y: hidden; }
  .katex { font-size: 1em; white-space: normal; }
`

const ActionDetailList = styled.div`
  margin-top: 8px; display: flex; flex-direction: column; gap: 4px;
`

const ActionDetailItem = styled.div`
  display: flex; align-items: center; gap: 6px; font-size: 11px; padding: 3px 6px;
  background: rgba(0, 0, 0, 0.04); border-radius: 4px;
`

const ActionType = styled.span`
  font-weight: 500; color: var(--color-primary); font-size: 10px; padding: 1px 4px;
  background: var(--color-primary-bg); border-radius: 3px; flex-shrink: 0;
`

const ActionInfo = styled.span`
  color: var(--color-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const ActionApplyBar = styled.div`
  margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--color-border);
`

const ActionApplyButton = styled.button`
  display: flex; align-items: center; gap: 6px; padding: 4px 10px; border: 1px solid var(--color-primary);
  border-radius: 4px; background: var(--color-primary-bg); color: var(--color-primary); font-size: 12px;
  cursor: pointer;
  &:hover { background: var(--color-primary); color: white; }
`

const InputArea = styled.div`
  display: flex; flex-direction: column; gap: 6px; padding: 12px; border-top: 0.5px solid var(--color-border);
  textarea { resize: none !important; }
`

const InputRow = styled.div`
  display: flex; align-items: flex-end; gap: 8px;
`

const ToggleRow = styled.div`
  display: flex; align-items: center; gap: 4px; flex-shrink: 0;
`

const ToggleBtn = styled.button<{ $active: boolean }>`
  display: flex; align-items: center; justify-content: center; width: 28px; height: 28px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 6px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-3)')};
  cursor: pointer; font-size: 14px;
  &:hover { border-color: var(--color-primary); color: var(--color-primary); }
`

const ImagePreviewRow = styled.div`
  display: flex; gap: 6px; flex-wrap: wrap;
`

const ImageThumb = styled.div`
  position: relative; width: 48px; height: 48px; border-radius: 6px; overflow: hidden;
  border: 1px solid var(--color-border);
  img { width: 100%; height: 100%; object-fit: cover; }
`

const RemoveImgBtn = styled.button`
  position: absolute; top: 1px; right: 1px; width: 16px; height: 16px; border: none; border-radius: 50%;
  background: rgba(0, 0, 0, 0.5); color: white; display: flex; align-items: center; justify-content: center;
  cursor: pointer; padding: 0;
`

const SendButton = styled(Button)`
  flex-shrink: 0;
  .spin { animation: spin 1s linear infinite; }
  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
`

export default ChatPanel
