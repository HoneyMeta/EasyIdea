import { ArrowDown, ArrowUp, CaretDown, CaretRight, X } from '@phosphor-icons/react'
import type { InputRef } from 'antd'
import { Button, Checkbox, Input, Slider, Tooltip } from 'antd'
import type { FC } from 'react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'

import type { DocxEditorController } from '../controller'
import { findKey } from '../plugins'
import { PaneBody, PaneHeader, SidePane } from './styles'
import { useT } from './useEditorState'

// ---------------------------------------------------------------------------- navigation pane

const OutlineItem = styled.button<{ $level: number; $active: boolean }>`
  display: block; width: 100%; border: 0; border-radius: 5px;
  padding: 4px 6px 4px ${({ $level }) => 6 + ($level - 1) * 12}px;
  background: ${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 12%, transparent)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text)')};
  font-size: 12px;
  font-weight: ${({ $level }) => ($level === 1 ? 600 : 400)};
  text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
  &:hover { background: color-mix(in srgb, var(--color-text) 6%, transparent); }
`

export const NavigationPane: FC<{ controller: DocxEditorController; version: string; onClose(): void }> = memo(
  ({ controller, version, onClose }) => {
    const T = useT()
    const doc = controller.state.doc
    const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const outline = useMemo(() => controller.getOutline(), [controller, doc])
    const head = controller.view?.state.selection.head ?? 0
    let activeIndex = -1
    outline.forEach((item, index) => {
      if (item.pos <= head) activeIndex = index
    })
    const visible: Array<(typeof outline)[number] & { hasChildren: boolean }> = []
    let hideBelow = 99
    outline.forEach((item, index) => {
      if (item.level > hideBelow) return
      hideBelow = 99
      const hasChildren = Boolean(outline[index + 1] && outline[index + 1].level > item.level)
      visible.push({ ...item, hasChildren })
      if (collapsed.has(item.paraId)) hideBelow = item.level
    })
    void version
    return (
      <SidePane $width={220}>
        <PaneHeader>
          {T('view.navigation')}
          <Button type="text" size="small" icon={<X size={13} />} onClick={onClose} />
        </PaneHeader>
        <PaneBody>
          {!visible.length && <div style={{ color: 'var(--color-text-3)', padding: 8 }}>{T('view.noHeadings')}</div>}
          {visible.map((item) => (
            <div key={item.paraId} style={{ display: 'flex', alignItems: 'center' }}>
              <span
                style={{
                  width: 14,
                  flex: '0 0 14px',
                  cursor: item.hasChildren ? 'pointer' : 'default',
                  color: 'var(--color-text-3)'
                }}
                onClick={() => {
                  if (!item.hasChildren) return
                  const next = new Set(collapsed)
                  if (next.has(item.paraId)) next.delete(item.paraId)
                  else next.add(item.paraId)
                  setCollapsed(next)
                }}>
                {item.hasChildren ? (
                  collapsed.has(item.paraId) ? (
                    <CaretRight size={10} />
                  ) : (
                    <CaretDown size={10} />
                  )
                ) : null}
              </span>
              <OutlineItem
                $level={item.level}
                $active={outline[activeIndex]?.paraId === item.paraId}
                title={item.text}
                onClick={() => controller.scrollToParaId(item.paraId)}>
                {item.text}
              </OutlineItem>
            </div>
          ))}
        </PaneBody>
      </SidePane>
    )
  }
)

// ---------------------------------------------------------------------------- status bar

const Status = styled.div`
  display: flex; align-items: center; gap: 14px; height: 26px; padding: 0 10px;
  border-top: 1px solid var(--color-border); background: var(--color-background-soft);
  color: var(--color-text-2); font-size: 11px; white-space: nowrap; min-width: 0; overflow: hidden;
`

const Pill = styled.span<{ $tone: 'warn' | 'info' | 'ok' }>`
  padding: 0 7px; border-radius: 9px; font-weight: 600;
  background: ${({ $tone }) => ($tone === 'warn' ? '#fff7ed' : $tone === 'info' ? '#eff6ff' : '#f0fdf4')};
  color: ${({ $tone }) => ($tone === 'warn' ? '#c2410c' : $tone === 'info' ? '#1d4ed8' : '#15803d')};
`

export const StatusBar: FC<{
  controller: DocxEditorController
  version: string
  effectiveZoom: number
  /** The page scroller: the page number follows what is in view, not the cursor. */
  scroller?: HTMLElement | null
}> = memo(({ controller, version, effectiveZoom, scroller }) => {
  const T = useT()
  const doc = controller.state.doc
  // counting walks the whole text: do it once typing pauses
  const [counts, setCounts] = useState(() => controller.counts())
  useEffect(() => {
    const timer = setTimeout(() => setCounts(controller.counts()), 700)
    return () => clearTimeout(timer)
  }, [controller, doc])
  const [viewPage, setViewPage] = useState<number | null>(null)
  useEffect(() => {
    if (!scroller) return
    let frame = 0
    const update = () => {
      frame = 0
      // ZoomBox has 20px top padding; look at the middle of the viewport
      const y = (scroller.scrollTop + scroller.clientHeight / 2 - 20) / (effectiveZoom || 1)
      setViewPage(controller.pageIndexAtY(y))
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [controller, scroller, effectiveZoom, version])
  const page = (viewPage ?? controller.currentPageIndex()) + 1
  const pages = controller.pageCount()
  void version
  return (
    <Status>
      <span>{T('status.page', { page, pages })}</span>
      <Tooltip title={T('status.charsNoSpaces', { count: counts.charactersNoSpaces })}>
        <span>{T('status.words', { count: counts.words })}</span>
      </Tooltip>
      <span>{T('status.chars', { count: counts.characters })}</span>
      {controller.trackChanges && <Pill $tone="info">{T('review.trackingOn')}</Pill>}
      {controller.saving ? (
        <Pill $tone="info">{T('status.saving')}</Pill>
      ) : controller.isDirty() ? (
        <Pill $tone="warn">{T('status.unsaved')}</Pill>
      ) : null}
      <span style={{ flex: 1 }} />
      <Button type="text" size="small" style={{ fontSize: 11, height: 20 }} onClick={() => controller.setZoom('fit')}>
        {T('view.fitWidth')}
      </Button>
      <Slider
        style={{ width: 110, margin: '0 4px' }}
        min={50}
        max={200}
        step={5}
        value={Math.round(effectiveZoom * 100)}
        tooltip={{ formatter: (value) => `${value}%` }}
        onChange={(value) => controller.setZoom((value as number) / 100)}
      />
      <span style={{ minWidth: 36, textAlign: 'right' }}>{Math.round(effectiveZoom * 100)}%</span>
    </Status>
  )
})

// ---------------------------------------------------------------------------- find / replace

const FindPanel = styled.div`
  position: absolute; top: 8px; right: 18px; z-index: 12; width: 400px; max-width: calc(100% - 36px);
  padding: 8px; border: 1px solid var(--color-border);
  .ant-checkbox-wrapper { white-space: nowrap; font-size: 12px; }
  border-radius: 8px; background: var(--color-background); box-shadow: 0 10px 28px rgba(15, 23, 42, 0.18);
  font-size: 12px; display: flex; flex-direction: column; gap: 6px;
`

const FindRow = styled.div`
  display: flex; align-items: center; gap: 4px;
`

export const FindBar: FC<{
  controller: DocxEditorController
  version: number
  replace: boolean
  onClose(): void
  onToggleReplace(): void
}> = ({ controller, version, replace, onClose, onToggleReplace }) => {
  const T = useT()
  const [query, setQuery] = useState(() => {
    const view = controller.view
    if (!view || view.state.selection.empty) return findKey.getState(controller.state)?.query ?? ''
    const text = view.state.doc.textBetween(view.state.selection.from, view.state.selection.to, ' ')
    return text.length < 200 ? text : ''
  })
  const [replacement, setReplacement] = useState('')
  const [options, setOptions] = useState({ caseSensitive: false, wholeWord: false, regex: false })
  const inputRef = useRef<InputRef>(null)

  useEffect(() => {
    inputRef.current?.focus({ cursor: 'all' })
  }, [replace])

  useEffect(() => {
    const timer = setTimeout(() => controller.find(query, options), 150)
    return () => clearTimeout(timer)
  }, [controller, query, options])

  useEffect(() => () => controller.clearFind(), [controller])

  const state = controller.view ? findKey.getState(controller.view.state) : undefined
  const total = state?.matches.length ?? 0
  const current = state && state.current >= 0 ? state.current + 1 : 0
  void version

  return (
    <FindPanel
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
          controller.focus()
        }
      }}>
      <FindRow>
        <Input
          ref={inputRef}
          size="small"
          value={query}
          placeholder={T('find.placeholder')}
          onChange={(event) => setQuery(event.target.value)}
          onPressEnter={(event) => controller.findStep(event.shiftKey ? -1 : 1)}
          suffix={
            <span style={{ color: 'var(--color-text-3)', fontSize: 11 }}>{query ? `${current}/${total}` : ''}</span>
          }
        />
        <Button
          size="small"
          type="text"
          icon={<ArrowUp size={13} />}
          title={T('find.previous')}
          onClick={() => controller.findStep(-1)}
        />
        <Button
          size="small"
          type="text"
          icon={<ArrowDown size={13} />}
          title={T('find.next')}
          onClick={() => controller.findStep(1)}
        />
        <Button size="small" type="text" icon={<X size={13} />} title={T('common.close')} onClick={onClose} />
      </FindRow>
      {replace && (
        <FindRow>
          <Input
            size="small"
            value={replacement}
            placeholder={T('find.replacePlaceholder')}
            onChange={(event) => setReplacement(event.target.value)}
            onPressEnter={() => controller.replaceCurrent(replacement)}
          />
          <Button size="small" onClick={() => controller.replaceCurrent(replacement)} disabled={!total}>
            {T('find.replace')}
          </Button>
          <Button size="small" onClick={() => controller.replaceAll(query, replacement, options)} disabled={!total}>
            {T('find.replaceAll')}
          </Button>
        </FindRow>
      )}
      <FindRow style={{ gap: 10 }}>
        <Checkbox
          checked={options.caseSensitive}
          onChange={(event) => setOptions({ ...options, caseSensitive: event.target.checked })}>
          {T('find.matchCase')}
        </Checkbox>
        <Checkbox
          checked={options.wholeWord}
          onChange={(event) => setOptions({ ...options, wholeWord: event.target.checked })}>
          {T('find.wholeWord')}
        </Checkbox>
        <Checkbox checked={options.regex} onChange={(event) => setOptions({ ...options, regex: event.target.checked })}>
          {T('find.regex')}
        </Checkbox>
        <span style={{ flex: 1 }} />
        <Button size="small" type="link" style={{ padding: 0, fontSize: 12 }} onClick={onToggleReplace}>
          {replace ? T('find.hideReplace') : T('find.showReplace')}
        </Button>
      </FindRow>
    </FindPanel>
  )
}
