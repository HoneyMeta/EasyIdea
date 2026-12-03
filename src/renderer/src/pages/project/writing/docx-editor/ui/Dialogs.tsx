import { baseKeymap } from '@tiptap/pm/commands'
import { history, redo, undo } from '@tiptap/pm/history'
import { keymap } from '@tiptap/pm/keymap'
import { EditorState, NodeSelection } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import { Button, Checkbox, Input, InputNumber, Modal, Radio, Segmented, Select, Space } from 'antd'
import katex from 'katex'
import type { FC } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'

import * as cmd from '../commands'
import type { DocxEditorController } from '../controller'
import { blockToPm, modelToDoc, pmBlocksToModel } from '../convert'
import type { EditorBlock, HeaderFooterVariant, ParagraphProps, SectionModel } from '../engine/types'
import { numberingPlugin } from '../plugins'
import { DocSync } from '../sync'
import { blockAtPos, getTextIndex, posToOffset } from '../textIndex'
import { cmToTwips, PAGE_SIZES, twipsToCm } from '../units'
import { EditorHost } from './styles'
import { useT } from './useEditorState'

const Field = styled.div`
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 12px;
  > label {
    color: var(--color-text-2);
  }
`

const SectionTitle = styled.div`
  margin: 6px 0 8px;
  font-weight: 600;
  font-size: 12px;
`

// ---------------------------------------------------------------------------- paragraph

type Special = 'none' | 'firstLine' | 'hanging'
type LineMode = 'single' | 'onePointFive' | 'double' | 'multiple' | 'exact' | 'atLeast'

export const ParagraphDialog: FC<{ controller: DocxEditorController; open: boolean; onClose(): void }> = ({
  controller,
  open,
  onClose
}) => {
  const T = useT()
  const paragraph = cmd.currentParagraph(controller.state)
  const resolved = paragraph ? controller.styles.resolveParagraph(paragraph.attrs.props ?? {}).props : {}
  const [align, setAlign] = useState<ParagraphProps['align']>('left')
  const [left, setLeft] = useState(0)
  const [right, setRight] = useState(0)
  const [special, setSpecial] = useState<Special>('none')
  const [specialValue, setSpecialValue] = useState(2)
  const [before, setBefore] = useState(0)
  const [after, setAfter] = useState(0)
  const [lineMode, setLineMode] = useState<LineMode>('single')
  const [lineValue, setLineValue] = useState(1)
  const [keepNext, setKeepNext] = useState(false)
  const [keepLines, setKeepLines] = useState(false)
  const [pageBreakBefore, setPageBreakBefore] = useState(false)

  useEffect(() => {
    if (!open) return
    const indent = resolved.indent ?? {}
    const spacing = resolved.spacing ?? {}
    setAlign(resolved.align ?? 'left')
    setLeft(indent.leftChars !== undefined ? indent.leftChars / 100 : Math.round(((indent.left ?? 0) / 210) * 10) / 10)
    setRight(
      indent.rightChars !== undefined ? indent.rightChars / 100 : Math.round(((indent.right ?? 0) / 210) * 10) / 10
    )
    if (indent.hangingChars || indent.hanging) {
      setSpecial('hanging')
      setSpecialValue(
        indent.hangingChars ? indent.hangingChars / 100 : Math.round(((indent.hanging ?? 0) / 210) * 10) / 10
      )
    } else if (indent.firstLineChars || indent.firstLine) {
      setSpecial('firstLine')
      setSpecialValue(
        indent.firstLineChars ? indent.firstLineChars / 100 : Math.round(((indent.firstLine ?? 0) / 210) * 10) / 10
      )
    } else {
      setSpecial('none')
      setSpecialValue(2)
    }
    setBefore((spacing.before ?? 0) / 20)
    setAfter((spacing.after ?? 0) / 20)
    const rule = spacing.lineRule ?? 'auto'
    const line = spacing.line ?? 240
    if (rule === 'exact' || rule === 'atLeast') {
      setLineMode(rule)
      setLineValue(line / 20)
    } else if (line === 240) setLineMode('single')
    else if (line === 360) setLineMode('onePointFive')
    else if (line === 480) setLineMode('double')
    else {
      setLineMode('multiple')
      setLineValue(Math.round((line / 240) * 100) / 100)
    }
    setKeepNext(Boolean(resolved.keepNext))
    setKeepLines(Boolean(resolved.keepLines))
    setPageBreakBefore(Boolean(resolved.pageBreakBefore))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const apply = () => {
    const indent: NonNullable<ParagraphProps['indent']> = {
      leftChars: Math.round(left * 100),
      rightChars: Math.round(right * 100),
      left: Math.round(left * 210),
      right: Math.round(right * 210)
    }
    if (special === 'firstLine') {
      indent.firstLineChars = Math.round(specialValue * 100)
      indent.firstLine = Math.round(specialValue * 210)
    } else if (special === 'hanging') {
      indent.hangingChars = Math.round(specialValue * 100)
      indent.hanging = Math.round(specialValue * 210)
    }
    let line = 240
    let lineRule: 'auto' | 'exact' | 'atLeast' = 'auto'
    if (lineMode === 'onePointFive') line = 360
    else if (lineMode === 'double') line = 480
    else if (lineMode === 'multiple') line = Math.round(lineValue * 240)
    else if (lineMode === 'exact' || lineMode === 'atLeast') {
      lineRule = lineMode
      line = Math.round(lineValue * 20)
    }
    controller.run(
      cmd.updateParagraphs((props) => ({
        ...props,
        align,
        indent,
        spacing: { before: Math.round(before * 20), after: Math.round(after * 20), line, lineRule },
        keepNext: keepNext || undefined,
        keepLines: keepLines || undefined,
        pageBreakBefore: pageBreakBefore || undefined
      }))
    )
    onClose()
  }

  return (
    <Modal
      open={open}
      title={T('paragraph.title')}
      onCancel={onClose}
      onOk={apply}
      okText={T('common.ok')}
      cancelText={T('common.cancel')}
      width={460}
      destroyOnHidden>
      <SectionTitle>{T('paragraph.general')}</SectionTitle>
      <Field>
        <label>{T('paragraph.align')}</label>
        <Select
          size="small"
          value={align}
          onChange={setAlign}
          options={(['left', 'center', 'right', 'both', 'distribute'] as const).map((value) => ({
            value,
            label: T(`paragraph.alignOptions.${value}`)
          }))}
        />
      </Field>
      <SectionTitle>{T('paragraph.indentation')}</SectionTitle>
      <Field>
        <label>{T('paragraph.left')}</label>
        <InputNumber
          size="small"
          min={0}
          max={60}
          step={0.5}
          value={left}
          onChange={(value) => setLeft(Number(value ?? 0))}
          addonAfter={T('units.chars')}
        />
      </Field>
      <Field>
        <label>{T('paragraph.right')}</label>
        <InputNumber
          size="small"
          min={0}
          max={60}
          step={0.5}
          value={right}
          onChange={(value) => setRight(Number(value ?? 0))}
          addonAfter={T('units.chars')}
        />
      </Field>
      <Field>
        <label>{T('paragraph.special')}</label>
        <Space.Compact>
          <Select
            size="small"
            style={{ width: 110 }}
            value={special}
            onChange={setSpecial}
            options={(['none', 'firstLine', 'hanging'] as const).map((value) => ({
              value,
              label: T(`paragraph.specialOptions.${value}`)
            }))}
          />
          <InputNumber
            size="small"
            min={0}
            max={20}
            step={0.5}
            disabled={special === 'none'}
            value={specialValue}
            onChange={(value) => setSpecialValue(Number(value ?? 0))}
            addonAfter={T('units.chars')}
          />
        </Space.Compact>
      </Field>
      <SectionTitle>{T('paragraph.spacing')}</SectionTitle>
      <Field>
        <label>{T('paragraph.before')}</label>
        <InputNumber
          size="small"
          min={0}
          max={200}
          step={0.5}
          value={before}
          onChange={(value) => setBefore(Number(value ?? 0))}
          addonAfter={T('units.pt')}
        />
      </Field>
      <Field>
        <label>{T('paragraph.after')}</label>
        <InputNumber
          size="small"
          min={0}
          max={200}
          step={0.5}
          value={after}
          onChange={(value) => setAfter(Number(value ?? 0))}
          addonAfter={T('units.pt')}
        />
      </Field>
      <Field>
        <label>{T('paragraph.lineSpacing')}</label>
        <Space.Compact>
          <Select
            size="small"
            style={{ width: 110 }}
            value={lineMode}
            onChange={(value) => {
              setLineMode(value)
              if (value === 'exact' || value === 'atLeast') setLineValue(20)
              if (value === 'multiple') setLineValue(1.25)
            }}
            options={(['single', 'onePointFive', 'double', 'multiple', 'exact', 'atLeast'] as const).map((value) => ({
              value,
              label: T(`paragraph.lineOptions.${value}`)
            }))}
          />
          <InputNumber
            size="small"
            min={0.5}
            max={200}
            step={lineMode === 'multiple' ? 0.05 : 1}
            disabled={!['multiple', 'exact', 'atLeast'].includes(lineMode)}
            value={lineValue}
            onChange={(value) => setLineValue(Number(value ?? 1))}
            addonAfter={lineMode === 'exact' || lineMode === 'atLeast' ? T('units.pt') : T('units.times')}
          />
        </Space.Compact>
      </Field>
      <SectionTitle>{T('paragraph.pagination')}</SectionTitle>
      <Space direction="vertical" size={4}>
        <Checkbox checked={keepNext} onChange={(event) => setKeepNext(event.target.checked)}>
          {T('paragraph.keepNext')}
        </Checkbox>
        <Checkbox checked={keepLines} onChange={(event) => setKeepLines(event.target.checked)}>
          {T('paragraph.keepLines')}
        </Checkbox>
        <Checkbox checked={pageBreakBefore} onChange={(event) => setPageBreakBefore(event.target.checked)}>
          {T('paragraph.pageBreakBefore')}
        </Checkbox>
      </Space>
    </Modal>
  )
}

// ---------------------------------------------------------------------------- page setup

const NUMBER_FORMATS = [
  'decimal',
  'lowerRoman',
  'upperRoman',
  'lowerLetter',
  'upperLetter',
  'chineseCounting',
  'numberInDash'
]

export const PageSetupDialog: FC<{
  controller: DocxEditorController
  open: boolean
  sectionIndex: number
  onClose(): void
}> = ({ controller, open, sectionIndex, onClose }) => {
  const T = useT()
  const section = controller.model.sections[sectionIndex] ?? controller.model.sections[0]
  const [scope, setScope] = useState<'section' | 'all'>('all')
  const [size, setSize] = useState('A4')
  const [width, setWidth] = useState(21)
  const [height, setHeight] = useState(29.7)
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait')
  const [margins, setMargins] = useState({
    top: 2.54,
    bottom: 2.54,
    left: 3.17,
    right: 3.17,
    gutter: 0,
    header: 1.5,
    footer: 1.75
  })
  const [titlePage, setTitlePage] = useState(false)
  const [restart, setRestart] = useState(false)
  const [start, setStart] = useState(1)
  const [format, setFormat] = useState('decimal')

  useEffect(() => {
    if (!open || !section) return
    const w = Math.min(section.pageWidth, section.pageHeight)
    const h = Math.max(section.pageWidth, section.pageHeight)
    const match = PAGE_SIZES.find((item) => Math.abs(item.width - w) < 40 && Math.abs(item.height - h) < 40)
    setSize(match?.id ?? 'custom')
    setWidth(Math.round(twipsToCm(section.pageWidth) * 100) / 100)
    setHeight(Math.round(twipsToCm(section.pageHeight) * 100) / 100)
    setOrientation(section.pageWidth > section.pageHeight ? 'landscape' : 'portrait')
    const m = section.margins
    const cm = (value: number) => Math.round(twipsToCm(Math.abs(value)) * 100) / 100
    setMargins({
      top: cm(m.top),
      bottom: cm(m.bottom),
      left: cm(m.left),
      right: cm(m.right),
      gutter: cm(m.gutter),
      header: cm(m.header),
      footer: cm(m.footer)
    })
    setTitlePage(Boolean(section.titlePage))
    setRestart(section.pageNumberStart !== undefined)
    setStart(section.pageNumberStart ?? 1)
    setFormat(section.pageNumberFormat ?? 'decimal')
    setScope(controller.model.sections.length > 1 ? 'section' : 'all')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sectionIndex])

  const apply = () => {
    const pageW = cmToTwips(width)
    const pageH = cmToTwips(height)
    const patch: Partial<Omit<SectionModel, 'index'>> = {
      orientation,
      pageWidth: orientation === 'landscape' ? Math.max(pageW, pageH) : Math.min(pageW, pageH),
      pageHeight: orientation === 'landscape' ? Math.min(pageW, pageH) : Math.max(pageW, pageH),
      margins: {
        top: cmToTwips(margins.top),
        bottom: cmToTwips(margins.bottom),
        left: cmToTwips(margins.left),
        right: cmToTwips(margins.right),
        gutter: cmToTwips(margins.gutter),
        header: cmToTwips(margins.header),
        footer: cmToTwips(margins.footer)
      },
      titlePage,
      pageNumberStart: restart ? start : undefined,
      pageNumberFormat: format
    }
    controller.updateSection(scope === 'all' ? 'all' : sectionIndex, patch)
    onClose()
  }

  const marginField = (key: keyof typeof margins) => (
    <Field key={key}>
      <label>{T(`pageSetup.marginFields.${key}`)}</label>
      <InputNumber
        size="small"
        min={0}
        max={20}
        step={0.1}
        value={margins[key]}
        onChange={(value) => setMargins({ ...margins, [key]: Number(value ?? 0) })}
        addonAfter="cm"
      />
    </Field>
  )

  return (
    <Modal
      open={open}
      title={T('pageSetup.title')}
      onCancel={onClose}
      onOk={apply}
      okText={T('common.ok')}
      cancelText={T('common.cancel')}
      width={480}
      destroyOnHidden>
      <SectionTitle>{T('pageSetup.paper')}</SectionTitle>
      <Field>
        <label>{T('pageSetup.size')}</label>
        <Select
          size="small"
          value={size}
          onChange={(value) => {
            setSize(value)
            const preset = PAGE_SIZES.find((item) => item.id === value)
            if (preset) {
              setWidth(Math.round(twipsToCm(preset.width) * 100) / 100)
              setHeight(Math.round(twipsToCm(preset.height) * 100) / 100)
            }
          }}
          options={[
            ...PAGE_SIZES.map((item) => ({ value: item.id, label: item.id })),
            { value: 'custom', label: T('pageSetup.custom') }
          ]}
        />
      </Field>
      {size === 'custom' && (
        <Field>
          <label>{T('pageSetup.widthHeight')}</label>
          <Space.Compact>
            <InputNumber
              size="small"
              min={5}
              max={60}
              step={0.1}
              value={width}
              onChange={(value) => setWidth(Number(value ?? 21))}
              addonAfter="cm"
            />
            <InputNumber
              size="small"
              min={5}
              max={60}
              step={0.1}
              value={height}
              onChange={(value) => setHeight(Number(value ?? 29.7))}
              addonAfter="cm"
            />
          </Space.Compact>
        </Field>
      )}
      <Field>
        <label>{T('pageSetup.orientation')}</label>
        <Radio.Group size="small" value={orientation} onChange={(event) => setOrientation(event.target.value)}>
          <Radio.Button value="portrait">{T('pageSetup.portrait')}</Radio.Button>
          <Radio.Button value="landscape">{T('pageSetup.landscape')}</Radio.Button>
        </Radio.Group>
      </Field>
      <SectionTitle>{T('pageSetup.margins')}</SectionTitle>
      {(['top', 'bottom', 'left', 'right', 'gutter', 'header', 'footer'] as const).map(marginField)}
      <SectionTitle>{T('pageSetup.headerFooter')}</SectionTitle>
      <Space direction="vertical" size={6} style={{ width: '100%' }}>
        <Checkbox checked={titlePage} onChange={(event) => setTitlePage(event.target.checked)}>
          {T('pageSetup.differentFirst')}
        </Checkbox>
        <Space>
          <Checkbox checked={restart} onChange={(event) => setRestart(event.target.checked)}>
            {T('pageSetup.restartNumbering')}
          </Checkbox>
          <InputNumber
            size="small"
            min={0}
            max={9999}
            disabled={!restart}
            value={start}
            onChange={(value) => setStart(Number(value ?? 1))}
          />
        </Space>
        <Field style={{ marginBottom: 0 }}>
          <label>{T('pageSetup.numberFormat')}</label>
          <Select
            size="small"
            value={format}
            onChange={setFormat}
            options={NUMBER_FORMATS.map((value) => ({ value, label: T(`pageSetup.formats.${value}`) }))}
          />
        </Field>
      </Space>
      {controller.model.sections.length > 1 && (
        <Field style={{ marginTop: 12 }}>
          <label>{T('pageSetup.applyTo')}</label>
          <Segmented
            size="small"
            value={scope}
            onChange={(value) => setScope(value as 'section' | 'all')}
            options={[
              { value: 'section', label: T('pageSetup.thisSection', { index: sectionIndex + 1 }) },
              { value: 'all', label: T('pageSetup.wholeDocument') }
            ]}
          />
        </Field>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------- equation

const Preview = styled.div`
  min-height: 56px;
  margin-top: 10px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: #fff;
  color: #000;
  text-align: center;
  overflow-x: auto;
`

const LATEX_SNIPPETS = [
  '\\frac{a}{b}',
  'x^{2}',
  'x_{i}',
  '\\sqrt{x}',
  '\\sum_{i=1}^{n}',
  '\\int_{a}^{b}',
  '\\alpha',
  '\\beta',
  '\\lambda',
  '\\mathbf{W}',
  '\\hat{y}',
  '\\left( \\right)'
]

export const EquationDialog: FC<{ controller: DocxEditorController; open: boolean; onClose(): void }> = ({
  controller,
  open,
  onClose
}) => {
  const T = useT()
  const [latex, setLatex] = useState('')
  const [display, setDisplay] = useState(true)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!open) return
    const selection = controller.state.selection
    if (selection instanceof NodeSelection && selection.node.attrs.kind === 'math') {
      setEditing(true)
      setLatex(selection.node.attrs.data?.latex ?? selection.node.attrs.data?.linear ?? '')
      setDisplay(Boolean(selection.node.attrs.data?.display))
    } else {
      setEditing(false)
      setLatex('')
    }
  }, [open, controller])
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex || '\\,', {
        displayMode: display,
        throwOnError: false,
        output: 'htmlAndMathml'
      })
    } catch {
      return ''
    }
  }, [latex, display])
  const apply = () => {
    if (!latex.trim()) return
    if (editing) controller.replaceSelectedEquation(latex.trim())
    else controller.insertEquation(latex.trim(), { display })
    onClose()
  }
  return (
    <Modal
      open={open}
      title={editing ? T('equation.editTitle') : T('equation.title')}
      onCancel={onClose}
      onOk={apply}
      okText={T('common.ok')}
      cancelText={T('common.cancel')}
      width={560}
      destroyOnHidden>
      <Space wrap size={4} style={{ marginBottom: 8 }}>
        {LATEX_SNIPPETS.map((snippet) => (
          <Button key={snippet} size="small" onClick={() => setLatex((value) => `${value}${snippet}`)}>
            {snippet}
          </Button>
        ))}
      </Space>
      <Input.TextArea
        autoFocus
        autoSize={{ minRows: 3, maxRows: 8 }}
        value={latex}
        placeholder={T('equation.placeholder')}
        style={{ fontFamily: 'Consolas, monospace' }}
        onChange={(event) => setLatex(event.target.value)}
      />
      {!editing && (
        <Radio.Group
          size="small"
          style={{ marginTop: 8 }}
          value={display}
          onChange={(event) => setDisplay(event.target.value)}>
          <Radio value>{T('equation.display')}</Radio>
          <Radio value={false}>{T('equation.inline')}</Radio>
        </Radio.Group>
      )}
      <Preview dangerouslySetInnerHTML={{ __html: html }} />
    </Modal>
  )
}

// ---------------------------------------------------------------------------- hyperlink

export const HyperlinkDialog: FC<{ controller: DocxEditorController; open: boolean; onClose(): void }> = ({
  controller,
  open,
  onClose
}) => {
  const T = useT()
  const [href, setHref] = useState('')
  const [text, setText] = useState('')
  const hasSelection = !controller.state.selection.empty
  useEffect(() => {
    if (!open) return
    const { $from } = controller.state.selection
    const link = $from.marks().find((mark) => mark.type.name === 'link')
    setHref(link?.attrs.href ?? '')
    setText('')
  }, [open, controller])
  const apply = () => {
    const value = href.trim()
    const normalized = value && !/^[a-z][a-z0-9+.-]*:/i.test(value) ? `https://${value}` : value
    controller.run(cmd.setLink(normalized || null, text.trim() || undefined))
    onClose()
  }
  return (
    <Modal
      open={open}
      title={T('hyperlink.title')}
      onCancel={onClose}
      onOk={apply}
      okText={T('common.ok')}
      cancelText={T('common.cancel')}
      width={440}
      destroyOnHidden>
      <Field>
        <label>{T('hyperlink.address')}</label>
        <Input
          size="small"
          autoFocus
          value={href}
          placeholder="https://"
          onChange={(event) => setHref(event.target.value)}
          onPressEnter={apply}
        />
      </Field>
      {!hasSelection && (
        <Field>
          <label>{T('hyperlink.text')}</label>
          <Input size="small" value={text} onChange={(event) => setText(event.target.value)} onPressEnter={apply} />
        </Field>
      )}
      {hasSelection && href && (
        <Button
          size="small"
          danger
          onClick={() => {
            controller.run(cmd.setLink(null))
            onClose()
          }}>
          {T('hyperlink.remove')}
        </Button>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------- symbols

const SYMBOLS: Record<string, string> = {
  greek: 'αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ',
  math: '±×÷≤≥≠≈≡∝∞∑∏∫∬∮√∂∇∈∉⊂⊃⊆⊇∪∩∀∃∅∧∨¬∠⊥∥°′″',
  arrows: '←→↑↓↔↕⇐⇒⇑⇓⇔↗↘↙↖',
  units: '℃℉‰Ω℧µÅ㎡㎥㎏㎎㎜㎝㎞㏄',
  punctuation: '、。，；：？！“”‘’《》〈〉「」『』【】〔〕…—·～',
  scripts: '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎',
  shapes: '★☆●○◆◇■□▲△▼▽※§№①②③④⑤⑥⑦⑧⑨⑩'
}

const SymbolGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  gap: 4px;
`

const SymbolButton = styled.button`
  height: 30px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: var(--color-background);
  color: var(--color-text);
  font-size: 15px;
  cursor: pointer;
  &:hover {
    border-color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary) 8%, var(--color-background));
  }
`

export const SymbolDialog: FC<{ controller: DocxEditorController; open: boolean; onClose(): void }> = ({
  controller,
  open,
  onClose
}) => {
  const T = useT()
  const [group, setGroup] = useState('greek')
  return (
    <Modal open={open} title={T('symbol.title')} onCancel={onClose} footer={null} width={480} destroyOnHidden>
      <Segmented
        size="small"
        style={{ marginBottom: 10 }}
        value={group}
        onChange={(value) => setGroup(String(value))}
        options={Object.keys(SYMBOLS).map((key) => ({ value: key, label: T(`symbol.groups.${key}`) }))}
      />
      <SymbolGrid>
        {[...SYMBOLS[group]].map((ch) => (
          <SymbolButton
            key={ch}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => controller.run(cmd.insertText(ch))}>
            {ch}
          </SymbolButton>
        ))}
      </SymbolGrid>
    </Modal>
  )
}

// ---------------------------------------------------------------------------- table / caption / text prompts

export const InsertTableDialog: FC<{ controller: DocxEditorController; open: boolean; onClose(): void }> = ({
  controller,
  open,
  onClose
}) => {
  const T = useT()
  const [rows, setRows] = useState(3)
  const [cols, setCols] = useState(3)
  const [threeLine, setThreeLine] = useState(false)
  return (
    <Modal
      open={open}
      title={T('ribbon.insertTable')}
      onCancel={onClose}
      okText={T('common.ok')}
      cancelText={T('common.cancel')}
      width={360}
      destroyOnHidden
      onOk={() => {
        controller.insertTable(rows, cols)
        if (threeLine) controller.run(cmd.applyTableBorders('threeLine'))
        onClose()
      }}>
      <Field>
        <label>{T('table.rows')}</label>
        <InputNumber size="small" min={1} max={200} value={rows} onChange={(value) => setRows(Number(value ?? 1))} />
      </Field>
      <Field>
        <label>{T('table.cols')}</label>
        <InputNumber size="small" min={1} max={40} value={cols} onChange={(value) => setCols(Number(value ?? 1))} />
      </Field>
      <Checkbox checked={threeLine} onChange={(event) => setThreeLine(event.target.checked)}>
        {T('table.threeLine')}
      </Checkbox>
    </Modal>
  )
}

export const CaptionDialog: FC<{ controller: DocxEditorController; open: boolean; onClose(): void }> = ({
  controller,
  open,
  onClose
}) => {
  const T = useT()
  const [label, setLabel] = useState('图')
  const [text, setText] = useState('')
  const apply = () => {
    const captionStyle = controller.styles.findStyleIdByName('caption') ?? 'Caption'
    if (!controller.styles.getStyle(captionStyle)) controller.applyStyle(captionStyle)
    controller.insertCaption(label, text.trim(), captionStyle)
    onClose()
  }
  return (
    <Modal
      open={open}
      title={T('caption.title')}
      onCancel={onClose}
      onOk={apply}
      okText={T('common.ok')}
      cancelText={T('common.cancel')}
      width={400}
      destroyOnHidden>
      <Field>
        <label>{T('caption.label')}</label>
        <Select
          size="small"
          value={label}
          onChange={setLabel}
          options={['图', '表', '公式', 'Figure', 'Table', 'Equation'].map((value) => ({ value, label: value }))}
        />
      </Field>
      <Field>
        <label>{T('caption.text')}</label>
        <Input
          size="small"
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          onPressEnter={apply}
        />
      </Field>
    </Modal>
  )
}

/**
 * antd moves focus to the modal wrapper once its open animation ends, which defeats `autoFocus`:
 * focus the first text field after that instead.
 */
function useFocusOnOpen() {
  const ref = useRef<HTMLDivElement>(null)
  const afterOpenChange = (visible: boolean) => {
    if (!visible) return
    const field = ref.current?.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')
    field?.focus()
  }
  return { ref, afterOpenChange }
}

export const TextPromptDialog: FC<{
  open: boolean
  title: string
  placeholder?: string
  onSubmit(text: string): void
  onClose(): void
}> = ({ open, title, placeholder, onSubmit, onClose }) => {
  const T = useT()
  const [text, setText] = useState('')
  const focus = useFocusOnOpen()
  useEffect(() => {
    if (open) setText('')
  }, [open])
  return (
    <Modal
      open={open}
      title={title}
      onCancel={onClose}
      okText={T('common.ok')}
      cancelText={T('common.cancel')}
      width={420}
      destroyOnHidden
      afterOpenChange={focus.afterOpenChange}
      onOk={() => {
        onSubmit(text.trim())
        onClose()
      }}>
      <div ref={focus.ref}>
        <Input.TextArea
          autoFocus
          autoSize={{ minRows: 3, maxRows: 8 }}
          value={text}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------- story editor (header / footer / footnote)

export interface StoryEditRequest {
  kind: 'header' | 'footer' | 'footnote'
  storyId: string
  sectionIndex?: number
  variant?: HeaderFooterVariant
  pageNumberText?: string
}

const StoryToolbar = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
`

const StoryPage = styled.div<{ $width: number }>`
  position: relative;
  width: ${({ $width }) => $width}px;
  max-width: 100%;
  min-height: 80px;
  margin: 0 auto;
  padding: 10px 12px;
  background: #fff;
  border: 1px dashed #93c5fd;
  border-radius: 4px;
  .ProseMirror {
    min-height: 60px;
  }
`

export const StoryEditorModal: FC<{
  controller: DocxEditorController
  request: StoryEditRequest | null
  onClose(changed: boolean): void
}> = ({ controller, request, onClose }) => {
  const T = useT()
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const syncRef = useRef<DocSync | null>(null)
  const [titlePage, setTitlePage] = useState(false)
  const [fieldsAdded, setFieldsAdded] = useState(false)

  const blocks: EditorBlock[] | null = useMemo(() => {
    if (!request) return null
    if (request.kind === 'footnote') return controller.model.notes[`footnote:${request.storyId}`]?.blocks ?? []
    return controller.model.stories[request.storyId]?.blocks ?? []
  }, [controller, request])

  useEffect(() => {
    if (!request || !blocks) return
    setTitlePage(Boolean(controller.model.sections[request.sectionIndex ?? 0]?.titlePage))
    if (!host) return
    const doc = modelToDoc(controller.schema, blocks)
    const storyKey = request.kind === 'footnote' ? `footnote:${request.storyId}` : request.storyId
    const sync = new DocSync(controller.engine, controller.doc, { story: storyKey }, controller.ids)
    sync.setBaseline(doc)
    syncRef.current = sync
    const view = new EditorView(host, {
      state: EditorState.create({
        doc,
        plugins: [
          history(),
          keymap({
            'Mod-z': undo,
            'Mod-y': redo,
            'Mod-Shift-z': redo,
            'Mod-b': cmd.toggleFlag(controller.styles, 'bold'),
            'Mod-i': cmd.toggleFlag(controller.styles, 'italic'),
            'Mod-u': cmd.toggleUnderline(controller.styles)
          }),
          keymap(baseKeymap),
          numberingPlugin(controller.styles)
        ]
      }),
      attributes: { class: 'docx-editor-content' }
    })
    viewRef.current = view
    view.focus()
    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [controller, request, blocks, host])

  const close = (save: boolean) => {
    const view = viewRef.current
    const sync = syncRef.current
    let changed = false
    if (save && view && sync && request) {
      const stats = sync.flush(view)
      changed = stats.paragraphEdits + stats.inserted + stats.deleted + stats.tablesReplaced > 0
      const next = pmBlocksToModel(view.state.doc)
      if (request.kind === 'footnote') {
        const note = controller.model.notes[`footnote:${request.storyId}`]
        if (note) note.blocks = next
      } else if (controller.model.stories[request.storyId]) {
        controller.model.stories[request.storyId] = { ...controller.model.stories[request.storyId], blocks: next }
      }
    } else if (fieldsAdded && request && request.kind !== 'footnote') {
      // cancelled after a field was written: show what the engine has
      const story = controller.engine.getStory(controller.doc, request.storyId)
      if (story) controller.model.stories[request.storyId] = story
    }
    onClose(changed || fieldsAdded)
  }

  const runInStory = (command: Parameters<DocxEditorController['run']>[0]) => {
    const view = viewRef.current
    if (!view) return
    command(view.state, (tr) => view.dispatch(tr), view)
    view.focus()
  }

  /** Fields are created by the engine: write the story, insert at the caret, reload the paragraph. */
  const insertStoryField = (instr: string, text: string) => {
    const view = viewRef.current
    const sync = syncRef.current
    if (!view || !sync) return
    sync.flush(view)
    const index = getTextIndex(view.state.doc)
    const block = blockAtPos(index, view.state.selection.from)
    if (!block?.paraId) return
    try {
      controller.engine.insertFieldAt(
        controller.doc,
        { paraId: block.paraId, offset: posToOffset(index, view.state.selection.from) - block.offset },
        instr,
        text
      )
      const fresh = controller.engine.getBlock(controller.doc, block.paraId)
      const node = view.state.doc.nodeAt(block.pos)
      if (fresh && node) {
        const tr = view.state.tr.replaceWith(block.pos, block.pos + node.nodeSize, blockToPm(controller.schema, fresh))
        view.dispatch(tr.setMeta('addToHistory', false))
        sync.setBaseline(view.state.doc)
      }
      setFieldsAdded(true)
    } catch (error) {
      controller.emit('error', { message: error instanceof Error ? error.message : String(error), detail: error })
    }
    view.focus()
  }

  const title = request ? T(`story.${request.kind}`) : ''
  const width = Math.min(760, controller.sectionGeometries()[request?.sectionIndex ?? 0]?.textWidth ?? 600)
  return (
    <Modal
      open={Boolean(request)}
      title={title}
      width={Math.max(520, width + 64)}
      onCancel={() => close(false)}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={() => close(false)}>
          {T('common.cancel')}
        </Button>,
        <Button key="ok" type="primary" onClick={() => close(true)}>
          {T('common.ok')}
        </Button>
      ]}>
      {request && request.kind !== 'footnote' && (
        <StoryToolbar>
          <Button size="small" onClick={() => insertStoryField('PAGE', request.pageNumberText ?? '1')}>
            {T('story.insertPage')}
          </Button>
          <Button size="small" onClick={() => insertStoryField('NUMPAGES', String(controller.pageCount()))}>
            {T('story.insertNumPages')}
          </Button>
          <Button size="small" onClick={() => runInStory(cmd.setAlign('left'))}>
            {T('ribbon.alignLeft')}
          </Button>
          <Button size="small" onClick={() => runInStory(cmd.setAlign('center'))}>
            {T('ribbon.alignCenter')}
          </Button>
          <Button size="small" onClick={() => runInStory(cmd.setAlign('right'))}>
            {T('ribbon.alignRight')}
          </Button>
          <Checkbox
            checked={titlePage}
            onChange={(event) => {
              setTitlePage(event.target.checked)
              controller.updateSection(request.sectionIndex ?? 0, { titlePage: event.target.checked })
            }}>
            {T('pageSetup.differentFirst')}
          </Checkbox>
          <span style={{ color: 'var(--color-text-3)', fontSize: 11 }}>
            {T('story.scope', {
              section: (request.sectionIndex ?? 0) + 1,
              variant: T(`story.variants.${request.variant ?? 'default'}`)
            })}
          </span>
        </StoryToolbar>
      )}
      <EditorHost style={{ position: 'relative' }}>
        <StoryPage $width={width} ref={setHost} />
      </EditorHost>
    </Modal>
  )
}
