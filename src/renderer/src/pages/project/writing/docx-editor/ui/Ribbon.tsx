import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowLineDown,
  ArrowLineUp,
  ArrowsInLineHorizontal,
  ChatCircleText,
  CheckCircle,
  Columns,
  Eraser,
  Eye,
  FileDashed,
  FloppyDisk,
  Function as FunctionIcon,
  GitDiff,
  Hash,
  Highlighter,
  Image as ImageIcon,
  Link as LinkIcon,
  ListBullets,
  ListMagnifyingGlass,
  ListNumbers,
  MagnifyingGlass,
  Minus,
  Notebook,
  PaintBrush,
  PaintBucket,
  Paragraph as ParagraphIcon,
  Plus,
  Quotes,
  Rows,
  SidebarSimple,
  Sigma,
  SquaresFour,
  SquareSplitHorizontal,
  Table as TableIcon,
  TextAa,
  TextAlignCenter,
  TextAlignJustify,
  TextAlignLeft,
  TextAlignRight,
  TextB,
  TextColumns,
  TextIndent,
  TextItalic,
  TextOutdent,
  TextStrikethrough,
  TextSubscript,
  TextSuperscript,
  TextUnderline,
  Trash,
  TreeStructure,
  XCircle
} from '@phosphor-icons/react'
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  mergeCells,
  splitCell
} from '@tiptap/pm/tables'
import type { MenuProps } from 'antd'
import { AutoComplete, Button, ColorPicker, Divider, Dropdown, Popover, Select, Tooltip } from 'antd'
import type { FC, ReactNode } from 'react'
import { memo, useEffect, useMemo, useState } from 'react'
import styled from 'styled-components'

import * as cmd from '../commands'
import type { DocxEditorController } from '../controller'
import type { ReviewDisplayMode } from '../session'
import {
  CHINESE_FONT_SIZES,
  FONT_OPTIONS,
  fontSizeLabel,
  HIGHLIGHT_COLORS,
  parseFontSize,
  POINT_FONT_SIZES,
  resolveThemeFont
} from '../units'

const ENGLISH_FONT_NAMES: Record<string, string> = {
  simsun: '宋体',
  simhei: '黑体',
  kaiti: '楷体',
  fangsong: '仿宋',
  'microsoft yahei': '微软雅黑',
  dengxian: '等线'
}

/** The listed name of a font given by its English name (SimSun → 宋体); other names unchanged. */
function canonicalFontName(name: string): string {
  return ENGLISH_FONT_NAMES[name.toLowerCase()] ?? name
}
import { useT } from './useEditorState'

export type RibbonDialog =
  | 'paragraph'
  | 'pageSetup'
  | 'equation'
  | 'hyperlink'
  | 'symbol'
  | 'insertTable'
  | 'caption'
  | 'footnote'
  | 'comment'

type TabKey = 'home' | 'insert' | 'layout' | 'references' | 'review' | 'view' | 'table'

interface RibbonProps {
  controller: DocxEditorController
  version: string
  onDialog(dialog: RibbonDialog): void
  onFind(replace: boolean): void
  onPickImage(): void
  navOpen: boolean
  onToggleNav(): void
  reviewOpen: boolean
  onToggleReview(): void
  onSave(): void
  readOnly?: boolean
}

const Bar = styled.div`
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-background-soft);
  user-select: none;
`

const Tabs = styled.div`
  display: flex;
  align-items: center;
  gap: 2px;
  height: 28px;
  padding: 0 6px;
`

const TabButton = styled.button<{ $active: boolean; $contextual?: boolean }>`
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 5px 5px 0 0;
  background: ${({ $active }) => ($active ? 'var(--color-background)' : 'transparent')};
  color: ${({ $active, $contextual }) => ($contextual ? '#0f766e' : $active ? 'var(--color-text)' : 'var(--color-text-2)')};
  font-size: 12px;
  font-weight: ${({ $active }) => ($active ? 600 : 400)};
  cursor: pointer;
  &:hover {
    color: var(--color-text);
  }
`

const Row = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 4px;
  min-height: 36px;
  padding: 3px 8px;
  background: var(--color-background);
  border-top: 1px solid var(--color-border);
`

const Group = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 1px;
`

const Sep = styled(Divider)`
  height: 20px !important;
  margin: 0 3px !important;
`

const IconBtn = styled(Button)<{ $on?: boolean }>`
  &.ant-btn {
    height: 26px;
    min-width: 26px;
    padding: 0 5px;
    font-size: 12px;
    ${({ $on }) => ($on ? 'background: color-mix(in srgb, var(--color-primary) 14%, transparent); color: var(--color-primary);' : '')}
  }
`

const GridPicker = styled.div`
  display: grid;
  grid-template-columns: repeat(10, 16px);
  gap: 2px;
  padding: 2px;
`

const GridCell = styled.div<{ $on: boolean }>`
  width: 16px;
  height: 16px;
  border: 1px solid ${({ $on }) => ($on ? 'var(--color-primary)' : 'var(--color-border)')};
  background: ${({ $on }) => ($on ? 'color-mix(in srgb, var(--color-primary) 20%, transparent)' : 'var(--color-background)')};
  border-radius: 2px;
  cursor: pointer;
`

const Swatches = styled.div`
  display: grid;
  grid-template-columns: repeat(8, 20px);
  gap: 4px;
`

const Swatch = styled.button<{ $color: string }>`
  width: 20px;
  height: 20px;
  border: 1px solid var(--color-border);
  border-radius: 3px;
  background: ${({ $color }) => $color};
  cursor: pointer;
`

const BUILTIN_STYLE_LABELS: Record<string, string> = {
  normal: 'styles.normal',
  title: 'styles.title',
  subtitle: 'styles.subtitle',
  caption: 'styles.caption',
  quote: 'styles.quote',
  'list paragraph': 'styles.listParagraph',
  'toc heading': 'styles.tocHeading'
}

const Btn: FC<{
  title: string
  icon?: ReactNode
  label?: string
  on?: boolean
  disabled?: boolean
  onClick?(): void
}> = ({ title, icon, label, on, disabled, onClick }) => (
  <Tooltip title={title} mouseEnterDelay={0.4}>
    <IconBtn
      type="text"
      size="small"
      $on={on}
      disabled={disabled}
      icon={icon}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}>
      {label}
    </IconBtn>
  </Tooltip>
)

const Ribbon: FC<RibbonProps> = ({
  controller,
  version,
  onDialog,
  onFind,
  onPickImage,
  navOpen,
  onToggleNav,
  reviewOpen,
  onToggleReview,
  onSave,
  readOnly
}) => {
  const T = useT()
  const [tab, setTab] = useState<TabKey>('home')
  const [grid, setGrid] = useState({ rows: 0, cols: 0 })
  const [tablePickerOpen, setTablePickerOpen] = useState(false)
  // the editor keeps focus while the picker is open: close it on Escape from anywhere
  useEffect(() => {
    if (!tablePickerOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTablePickerOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [tablePickerOpen])
  const [sizeInput, setSizeInput] = useState<string | null>(null)
  const { styles } = controller
  const state = controller.view?.state ?? controller.state
  const run = cmd.currentRun(state, styles)
  const paragraph = cmd.currentParagraph(state)
  const props = paragraph ? styles.resolveParagraph(paragraph.attrs.props ?? {}).props : {}
  const inTable = Boolean(cmd.findTable(state))
  const disabled = Boolean(readOnly || controller.frozen)
  const exec = (command: Parameters<DocxEditorController['run']>[0]) => () => controller.run(command)
  const activeTab: TabKey = tab === 'table' && !inTable ? 'home' : tab

  const styleOptions = useMemo(() => {
    const list = styles
      .listStyles('paragraph')
      .filter((style) => !style.hidden)
      .sort((a, b) => (a.uiPriority ?? 99) - (b.uiPriority ?? 99) || a.name.localeCompare(b.name))
    const known = new Set(list.map((style) => style.styleId))
    for (let level = 1; level <= 6; level++) {
      if (!known.has(`Heading${level}`) && !list.some((style) => style.name.toLowerCase() === `heading ${level}`)) {
        list.push({ styleId: `Heading${level}`, name: `heading ${level}`, type: 'paragraph' })
      }
    }
    return list.map((style) => ({ value: style.styleId, label: styleLabel(style.name) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styles, styles.version, T])

  /** Display name of a style (localised for built-ins, w:name otherwise). */
  function styleLabel(name: string): string {
    const lower = name.toLowerCase()
    const heading = /^heading\s*([1-9])$/.exec(lower)
    const toc = /^toc\s*([1-9])$/.exec(lower)
    return heading
      ? T('styles.heading', { level: heading[1] })
      : toc
        ? T('styles.toc', { level: toc[1] })
        : BUILTIN_STYLE_LABELS[lower]
          ? T(BUILTIN_STYLE_LABELS[lower])
          : name
  }

  // the current paragraph's style is always listed (hidden styles, documents without a default)
  const currentStyleId = paragraph?.attrs.props?.styleId ?? styles.defaultParagraphStyleId ?? ''
  const currentStyleOptions = styleOptions.some((option) => option.value === currentStyleId)
    ? styleOptions
    : [
        {
          value: currentStyleId,
          label: styleLabel(styles.getStyle(currentStyleId)?.name ?? (currentStyleId || 'Normal'))
        },
        ...styleOptions
      ]

  /**
   * The dropdown value for a run font: theme references ("theme:minorEastAsia") show the font they
   * stand for, and English names of listed Chinese fonts (SimSun) select the listed entry (宋体).
   */
  const fontValue = (current?: string): string | undefined =>
    current ? canonicalFontName(resolveThemeFont(current, styles.themeFonts)) : undefined

  const fontOptions = (value?: string) => {
    const options = FONT_OPTIONS.map((font) => ({
      value: font.value,
      label: <span style={{ fontFamily: font.value }}>{font.label}</span>
    }))
    if (value && !FONT_OPTIONS.some((font) => font.value === value))
      options.unshift({ value, label: <span>{value}</span> })
    return options
  }

  const sizeOptions = [
    ...CHINESE_FONT_SIZES.map((size) => ({ value: size.name, label: `${size.name}` })),
    ...POINT_FONT_SIZES.map((size) => ({ value: String(size), label: String(size) }))
  ]

  const applySize = (value: string) => {
    const halfPoints = parseFontSize(value)
    setSizeInput(null)
    if (halfPoints) controller.run(cmd.setRunMark('size', { value: halfPoints }))
  }

  const lineSpacingItems: MenuProps['items'] = [
    ...[1, 1.15, 1.5, 2, 2.5, 3].map((value) => ({
      key: `auto-${value}`,
      label: value.toFixed(value % 1 ? 2 : 1).replace(/0$/, ''),
      onClick: () => controller.run(cmd.setLineSpacing(Math.round(value * 240), 'auto'))
    })),
    { type: 'divider' as const },
    {
      key: 'exact-20',
      label: T('ribbon.lineExact20'),
      onClick: () => controller.run(cmd.setLineSpacing(400, 'exact'))
    },
    { key: 'dialog', label: T('ribbon.paragraphSettings'), onClick: () => onDialog('paragraph') }
  ]

  const highlightPicker = (
    <Swatches>
      {Object.entries(HIGHLIGHT_COLORS).map(([name, color]) => (
        <Swatch
          key={name}
          $color={color}
          title={name}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => controller.run(cmd.setRunMark('highlight', { value: name }))}
        />
      ))}
      <Swatch
        $color="transparent"
        title={T('ribbon.noHighlight')}
        onClick={() => controller.run(cmd.setRunMark('highlight', null))}>
        ×
      </Swatch>
    </Swatches>
  )

  const tablePicker = (
    <div onMouseLeave={() => setGrid({ rows: 0, cols: 0 })}>
      <GridPicker>
        {Array.from({ length: 8 }, (_, row) =>
          Array.from({ length: 10 }, (__, col) => (
            <GridCell
              key={`${row}-${col}`}
              $on={row < grid.rows && col < grid.cols}
              onMouseEnter={() => setGrid({ rows: row + 1, cols: col + 1 })}
              onClick={() => {
                setTablePickerOpen(false)
                setGrid({ rows: 0, cols: 0 })
                controller.insertTable(row + 1, col + 1)
                controller.focus()
              }}
            />
          ))
        )}
      </GridPicker>
      <div style={{ marginTop: 6, fontSize: 12, textAlign: 'center' }}>
        {grid.rows ? `${grid.rows} × ${grid.cols}` : T('ribbon.insertTable')}
      </div>
      <Button
        size="small"
        type="link"
        block
        onClick={() => {
          setTablePickerOpen(false)
          onDialog('insertTable')
        }}>
        {T('ribbon.insertTableDialog')}
      </Button>
    </div>
  )

  const home = (
    <>
      <Group>
        <Btn title={T('ribbon.save')} icon={<FloppyDisk size={15} />} disabled={readOnly} onClick={onSave} />
        <Btn
          title={T('ribbon.undo')}
          icon={<ArrowCounterClockwise size={15} />}
          disabled={!controller.canUndo()}
          onClick={() => controller.undo()}
        />
        <Btn
          title={T('ribbon.redo')}
          icon={<ArrowClockwise size={15} />}
          disabled={!controller.canRedo()}
          onClick={() => controller.redo()}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('ribbon.formatPainter')}
          icon={<PaintBrush size={15} />}
          on={Boolean(controller.formatPainter)}
          disabled={disabled}
          onClick={() => controller.startFormatPainter()}
        />
        <Btn
          title={T('ribbon.clearFormatting')}
          icon={<Eraser size={15} />}
          disabled={disabled}
          onClick={exec(cmd.clearFormatting())}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Tooltip title={T('ribbon.fontEastAsia')} mouseEnterDelay={0.4}>
          <Select
            size="small"
            style={{ width: 92 }}
            value={fontValue(run.fontEastAsia ?? run.fontAscii)}
            options={fontOptions(fontValue(run.fontEastAsia ?? run.fontAscii))}
            disabled={disabled}
            popupMatchSelectWidth={160}
            onChange={(value) => controller.run(cmd.setFont(value, 'eastAsia'))}
          />
        </Tooltip>
        <Tooltip title={T('ribbon.fontLatin')} mouseEnterDelay={0.4}>
          <Select
            size="small"
            style={{ width: 118 }}
            value={fontValue(run.fontAscii ?? run.fontHAnsi)}
            options={fontOptions(fontValue(run.fontAscii ?? run.fontHAnsi))}
            disabled={disabled}
            popupMatchSelectWidth={180}
            onChange={(value) => controller.run(cmd.setFont(value, 'latin'))}
          />
        </Tooltip>
        <Tooltip title={T('ribbon.fontSize')} mouseEnterDelay={0.4}>
          <AutoComplete
            size="small"
            style={{ width: 64 }}
            value={sizeInput ?? fontSizeLabel(run.size)}
            options={sizeOptions}
            disabled={disabled}
            popupMatchSelectWidth={80}
            onChange={(value) => setSizeInput(value)}
            onSelect={(value) => applySize(String(value))}
            onBlur={() => sizeInput !== null && applySize(sizeInput)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && sizeInput !== null) applySize(sizeInput)
            }}
          />
        </Tooltip>
        <Btn
          title={T('ribbon.growFont')}
          icon={<TextAa size={15} />}
          label="+"
          disabled={disabled}
          onClick={exec(cmd.stepFont(styles, 1))}
        />
        <Btn
          title={T('ribbon.shrinkFont')}
          icon={<TextAa size={12} />}
          label="-"
          disabled={disabled}
          onClick={exec(cmd.stepFont(styles, -1))}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('ribbon.bold')}
          icon={<TextB size={15} weight="bold" />}
          on={Boolean(run.bold)}
          disabled={disabled}
          onClick={exec(cmd.toggleFlag(styles, 'bold'))}
        />
        <Btn
          title={T('ribbon.italic')}
          icon={<TextItalic size={15} />}
          on={Boolean(run.italic)}
          disabled={disabled}
          onClick={exec(cmd.toggleFlag(styles, 'italic'))}
        />
        <Btn
          title={T('ribbon.underline')}
          icon={<TextUnderline size={15} />}
          on={Boolean(run.underline && run.underline !== 'none')}
          disabled={disabled}
          onClick={exec(cmd.toggleUnderline(styles))}
        />
        <Btn
          title={T('ribbon.strike')}
          icon={<TextStrikethrough size={15} />}
          on={Boolean(run.strike)}
          disabled={disabled}
          onClick={exec(cmd.toggleFlag(styles, 'strike'))}
        />
        <Btn
          title={T('ribbon.superscript')}
          icon={<TextSuperscript size={15} />}
          on={run.vertAlign === 'superscript'}
          disabled={disabled}
          onClick={exec(cmd.toggleVertAlign(styles, 'superscript'))}
        />
        <Btn
          title={T('ribbon.subscript')}
          icon={<TextSubscript size={15} />}
          on={run.vertAlign === 'subscript'}
          disabled={disabled}
          onClick={exec(cmd.toggleVertAlign(styles, 'subscript'))}
        />
        <Tooltip title={T('ribbon.fontColor')} mouseEnterDelay={0.4}>
          <span>
            <ColorPicker
              size="small"
              disabled={disabled}
              value={run.color && run.color !== 'auto' ? `#${run.color}` : '#000000'}
              presets={[
                {
                  label: T('ribbon.standardColors'),
                  colors: [
                    '#000000',
                    '#C00000',
                    '#FF0000',
                    '#FFC000',
                    '#FFFF00',
                    '#92D050',
                    '#00B050',
                    '#00B0F0',
                    '#0070C0',
                    '#002060',
                    '#7030A0',
                    '#808080'
                  ]
                }
              ]}
              onChangeComplete={(color) =>
                controller.run(cmd.setRunMark('color', { value: color.toHex().slice(0, 6).toUpperCase() }))
              }
              onClear={() => controller.run(cmd.setRunMark('color', null))}
              allowClear
            />
          </span>
        </Tooltip>
        <Popover content={highlightPicker} trigger="click" placement="bottom">
          <span>
            <Btn
              title={T('ribbon.highlight')}
              icon={<Highlighter size={15} />}
              on={Boolean(run.highlight && run.highlight !== 'none')}
              disabled={disabled}
            />
          </span>
        </Popover>
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('ribbon.alignLeft')}
          icon={<TextAlignLeft size={15} />}
          on={!props.align || props.align === 'left'}
          disabled={disabled}
          onClick={exec(cmd.setAlign('left'))}
        />
        <Btn
          title={T('ribbon.alignCenter')}
          icon={<TextAlignCenter size={15} />}
          on={props.align === 'center'}
          disabled={disabled}
          onClick={exec(cmd.setAlign('center'))}
        />
        <Btn
          title={T('ribbon.alignRight')}
          icon={<TextAlignRight size={15} />}
          on={props.align === 'right'}
          disabled={disabled}
          onClick={exec(cmd.setAlign('right'))}
        />
        <Btn
          title={T('ribbon.justify')}
          icon={<TextAlignJustify size={15} />}
          on={props.align === 'both'}
          disabled={disabled}
          onClick={exec(cmd.setAlign('both'))}
        />
        <Btn
          title={T('ribbon.distribute')}
          icon={<ArrowsInLineHorizontal size={15} />}
          on={props.align === 'distribute'}
          disabled={disabled}
          onClick={exec(cmd.setAlign('distribute'))}
        />
        <Btn
          title={T('ribbon.outdent')}
          icon={<TextOutdent size={15} />}
          disabled={disabled}
          onClick={exec(cmd.stepIndent(styles, -1))}
        />
        <Btn
          title={T('ribbon.indent')}
          icon={<TextIndent size={15} />}
          disabled={disabled}
          onClick={exec(cmd.stepIndent(styles, 1))}
        />
        <Dropdown menu={{ items: lineSpacingItems }} trigger={['click']} disabled={disabled}>
          <span>
            <Btn title={T('ribbon.lineSpacing')} icon={<ArrowLineDown size={15} />} disabled={disabled} />
          </span>
        </Dropdown>
        <Btn
          title={T('ribbon.bullets')}
          icon={<ListBullets size={15} />}
          disabled={disabled}
          onClick={() => controller.applyList('bullet')}
        />
        <Btn
          title={T('ribbon.numbering')}
          icon={<ListNumbers size={15} />}
          disabled={disabled}
          onClick={() => controller.applyList('decimal')}
        />
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: [
              { key: 'multilevel', label: T('ribbon.multilevel'), onClick: () => controller.applyList('multilevel') },
              { key: 'chinese', label: T('ribbon.chineseList'), onClick: () => controller.applyList('chinese') },
              { key: 'none', label: T('ribbon.noList'), onClick: () => controller.applyList('none') },
              { type: 'divider' },
              {
                key: 'up',
                label: T('ribbon.listLevelUp'),
                onClick: () => controller.run(cmd.changeListLevel(styles, -1))
              },
              {
                key: 'down',
                label: T('ribbon.listLevelDown'),
                onClick: () => controller.run(cmd.changeListLevel(styles, 1))
              }
            ]
          }}>
          <span>
            <Btn title={T('ribbon.multilevel')} icon={<TreeStructure size={15} />} disabled={disabled} />
          </span>
        </Dropdown>
        <Btn
          title={T('ribbon.paragraphSettings')}
          icon={<ParagraphIcon size={15} />}
          disabled={disabled}
          onClick={() => onDialog('paragraph')}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Tooltip title={T('ribbon.style')} mouseEnterDelay={0.4}>
          <Select
            size="small"
            style={{ width: 110 }}
            value={currentStyleId}
            options={currentStyleOptions}
            disabled={disabled}
            showSearch
            optionFilterProp="label"
            popupMatchSelectWidth={180}
            onChange={(value) => controller.applyStyle(value)}
          />
        </Tooltip>
        <Btn title={T('ribbon.find')} icon={<MagnifyingGlass size={15} />} onClick={() => onFind(false)} />
      </Group>
    </>
  )

  const insert = (
    <>
      <Group>
        <Popover
          content={tablePicker}
          trigger="click"
          placement="bottomLeft"
          open={tablePickerOpen && !disabled}
          onOpenChange={setTablePickerOpen}>
          <span>
            <Btn
              title={T('ribbon.table')}
              icon={<TableIcon size={15} />}
              label={T('ribbon.table')}
              disabled={disabled}
            />
          </span>
        </Popover>
        <Btn
          title={T('ribbon.image')}
          icon={<ImageIcon size={15} />}
          label={T('ribbon.image')}
          disabled={disabled}
          onClick={onPickImage}
        />
        <Btn
          title={T('ribbon.equation')}
          icon={<Sigma size={15} />}
          label={T('ribbon.equation')}
          disabled={disabled}
          onClick={() => onDialog('equation')}
        />
        <Btn
          title={T('ribbon.symbol')}
          icon={<FunctionIcon size={15} />}
          label={T('ribbon.symbol')}
          disabled={disabled}
          onClick={() => onDialog('symbol')}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('ribbon.hyperlink')}
          icon={<LinkIcon size={15} />}
          label={T('ribbon.hyperlink')}
          disabled={disabled}
          onClick={() => onDialog('hyperlink')}
        />
        <Btn
          title={T('ribbon.footnote')}
          icon={<Notebook size={15} />}
          label={T('ribbon.footnote')}
          disabled={disabled}
          onClick={() => onDialog('footnote')}
        />
        <Btn
          title={T('ribbon.comment')}
          icon={<ChatCircleText size={15} />}
          label={T('ribbon.comment')}
          disabled={disabled}
          onClick={() => onDialog('comment')}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('ribbon.pageBreak')}
          icon={<FileDashed size={15} />}
          label={T('ribbon.pageBreak')}
          disabled={disabled}
          onClick={exec(cmd.insertPageBreak())}
        />
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: [
              {
                key: 'next',
                label: T('ribbon.sectionNextPage'),
                onClick: () => controller.insertSectionBreak('nextPage')
              },
              {
                key: 'cont',
                label: T('ribbon.sectionContinuous'),
                onClick: () => controller.insertSectionBreak('continuous')
              }
            ]
          }}>
          <span>
            <Btn
              title={T('ribbon.sectionBreak')}
              icon={<SquareSplitHorizontal size={15} />}
              label={T('ribbon.sectionBreak')}
              disabled={disabled}
            />
          </span>
        </Dropdown>
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: [
              {
                key: 'page',
                label: T('ribbon.fieldPage'),
                onClick: () => controller.insertField('PAGE', 'PAGE', String(controller.currentPageIndex() + 1))
              },
              {
                key: 'pages',
                label: T('ribbon.fieldNumPages'),
                onClick: () => controller.insertField('NUMPAGES', 'NUMPAGES', String(controller.pageCount()))
              },
              {
                key: 'footer',
                label: T('ribbon.pageNumberFooter'),
                onClick: () =>
                  controller.runAction('word.pageNumber.insert', { position: 'footer', alignment: 'center' })
              }
            ]
          }}>
          <span>
            <Btn
              title={T('ribbon.pageNumber')}
              icon={<Hash size={15} />}
              label={T('ribbon.pageNumber')}
              disabled={disabled}
            />
          </span>
        </Dropdown>
      </Group>
    </>
  )

  const layoutTab = (
    <>
      <Group>
        <Btn
          title={T('ribbon.pageSetup')}
          icon={<SquaresFour size={15} />}
          label={T('ribbon.pageSetup')}
          disabled={disabled}
          onClick={() => onDialog('pageSetup')}
        />
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: [
              {
                key: 'portrait',
                label: T('pageSetup.portrait'),
                onClick: () => applyOrientation(controller, 'portrait')
              },
              {
                key: 'landscape',
                label: T('pageSetup.landscape'),
                onClick: () => applyOrientation(controller, 'landscape')
              }
            ]
          }}>
          <span>
            <Btn
              title={T('pageSetup.orientation')}
              icon={<Rows size={15} />}
              label={T('pageSetup.orientation')}
              disabled={disabled}
            />
          </span>
        </Dropdown>
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: [
              {
                key: 'normal',
                label: T('pageSetup.marginsNormal'),
                onClick: () => controller.updateSection('all', { margins: marginsPreset(controller, 1440, 1800) })
              },
              {
                key: 'narrow',
                label: T('pageSetup.marginsNarrow'),
                onClick: () => controller.updateSection('all', { margins: marginsPreset(controller, 720, 720) })
              },
              {
                key: 'thesis',
                label: T('pageSetup.marginsThesis'),
                onClick: () => controller.updateSection('all', { margins: marginsPreset(controller, 1418, 1588) })
              }
            ]
          }}>
          <span>
            <Btn
              title={T('pageSetup.margins')}
              icon={<Columns size={15} />}
              label={T('pageSetup.margins')}
              disabled={disabled}
            />
          </span>
        </Dropdown>
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('ribbon.pageBreak')}
          icon={<FileDashed size={15} />}
          label={T('ribbon.pageBreak')}
          disabled={disabled}
          onClick={exec(cmd.insertPageBreak())}
        />
        <Btn
          title={T('ribbon.paragraphSettings')}
          icon={<ParagraphIcon size={15} />}
          label={T('ribbon.paragraphSettings')}
          disabled={disabled}
          onClick={() => onDialog('paragraph')}
        />
      </Group>
    </>
  )

  const references = (
    <>
      <Group>
        <Btn
          title={T('ribbon.toc')}
          icon={<ListMagnifyingGlass size={15} />}
          label={T('ribbon.toc')}
          disabled={disabled}
          onClick={() => void controller.insertOrUpdateToc()}
        />
        <Btn
          title={T('ribbon.footnote')}
          icon={<Notebook size={15} />}
          label={T('ribbon.footnote')}
          disabled={disabled}
          onClick={() => onDialog('footnote')}
        />
        <Btn
          title={T('ribbon.caption')}
          icon={<Quotes size={15} />}
          label={T('ribbon.caption')}
          disabled={disabled}
          onClick={() => onDialog('caption')}
        />
      </Group>
    </>
  )

  const displayItems: Array<{ key: ReviewDisplayMode; label: string }> = [
    { key: 'markup', label: T('review.markup') },
    { key: 'final', label: T('review.final') },
    { key: 'original', label: T('review.original') }
  ]

  const review = (
    <>
      <Group>
        <Btn
          title={T('review.trackChanges')}
          icon={<GitDiff size={15} />}
          label={T('review.trackChanges')}
          on={controller.trackChanges}
          disabled={readOnly}
          onClick={() => controller.setTrackChanges(!controller.trackChanges)}
        />
        <Select
          size="small"
          style={{ width: 110 }}
          value={controller.reviewDisplay}
          options={displayItems.map((item) => ({ value: item.key, label: item.label }))}
          onChange={(value) => controller.setReviewDisplay(value)}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('review.previous')}
          icon={<ArrowLineUp size={15} />}
          onClick={() => controller.nextRevision(-1)}
        />
        <Btn title={T('review.next')} icon={<ArrowLineDown size={15} />} onClick={() => controller.nextRevision(1)} />
        <Btn
          title={T('review.accept')}
          icon={<CheckCircle size={15} />}
          label={T('review.accept')}
          disabled={disabled}
          onClick={() => controller.resolveRevisionAtSelection(true)}
        />
        <Btn
          title={T('review.reject')}
          icon={<XCircle size={15} />}
          label={T('review.reject')}
          disabled={disabled}
          onClick={() => controller.resolveRevisionAtSelection(false)}
        />
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: [
              { key: 'acceptAll', label: T('review.acceptAll'), onClick: () => controller.acceptAllRevisions() },
              { key: 'rejectAll', label: T('review.rejectAll'), onClick: () => controller.rejectAllRevisions() }
            ]
          }}>
          <span>
            <Btn title={T('review.all')} label={T('review.all')} disabled={disabled} />
          </span>
        </Dropdown>
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('ribbon.comment')}
          icon={<ChatCircleText size={15} />}
          label={T('ribbon.comment')}
          disabled={disabled}
          onClick={() => onDialog('comment')}
        />
        <Btn
          title={T('review.showComments')}
          icon={<Eye size={15} />}
          label={T('review.showComments')}
          on={controller.commentsVisible}
          onClick={() => controller.showComments(!controller.commentsVisible)}
        />
        <Btn title={T('review.pane')} icon={<SidebarSimple size={15} />} on={reviewOpen} onClick={onToggleReview} />
      </Group>
    </>
  )

  const zoomPct = Math.round(controller.zoom * 100)
  const view = (
    <>
      <Group>
        <Btn
          title={T('view.navigation')}
          icon={<TextColumns size={15} />}
          label={T('view.navigation')}
          on={navOpen}
          onClick={onToggleNav}
        />
        <Btn
          title={T('review.pane')}
          icon={<SidebarSimple size={15} />}
          label={T('review.pane')}
          on={reviewOpen}
          onClick={onToggleReview}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn
          title={T('view.fitWidth')}
          label={T('view.fitWidth')}
          on={controller.fitWidth}
          onClick={() => controller.setZoom('fit')}
        />
        <Btn
          title={T('view.zoomOut')}
          icon={<Minus size={14} />}
          onClick={() => controller.setZoom(Math.max(0.5, controller.zoom - 0.1))}
        />
        <span style={{ minWidth: 40, textAlign: 'center' }}>{zoomPct}%</span>
        <Btn
          title={T('view.zoomIn')}
          icon={<Plus size={14} />}
          onClick={() => controller.setZoom(Math.min(2, controller.zoom + 0.1))}
        />
        <Btn title="100%" label="100%" onClick={() => controller.setZoom(1)} />
      </Group>
    </>
  )

  const table = (
    <>
      <Group>
        <Btn title={T('table.rowAbove')} label={T('table.rowAbove')} disabled={disabled} onClick={exec(addRowBefore)} />
        <Btn title={T('table.rowBelow')} label={T('table.rowBelow')} disabled={disabled} onClick={exec(addRowAfter)} />
        <Btn
          title={T('table.colLeft')}
          label={T('table.colLeft')}
          disabled={disabled}
          onClick={exec(addColumnBefore)}
        />
        <Btn
          title={T('table.colRight')}
          label={T('table.colRight')}
          disabled={disabled}
          onClick={exec(addColumnAfter)}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn title={T('table.deleteRow')} label={T('table.deleteRow')} disabled={disabled} onClick={exec(deleteRow)} />
        <Btn
          title={T('table.deleteCol')}
          label={T('table.deleteCol')}
          disabled={disabled}
          onClick={exec(deleteColumn)}
        />
        <Btn
          title={T('table.deleteTable')}
          icon={<Trash size={14} />}
          disabled={disabled}
          onClick={exec(deleteTable)}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Btn title={T('table.merge')} label={T('table.merge')} disabled={disabled} onClick={exec(mergeCells)} />
        <Btn title={T('table.split')} label={T('table.split')} disabled={disabled} onClick={exec(splitCell)} />
        <Btn
          title={T('table.distribute')}
          label={T('table.distribute')}
          disabled={disabled}
          onClick={exec(cmd.distributeColumns())}
        />
      </Group>
      <Sep type="vertical" />
      <Group>
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: (['all', 'outer', 'inner', 'none', 'threeLine'] as const).map((preset) => ({
              key: preset,
              label: T(`table.borders.${preset}`),
              onClick: () => controller.run(cmd.applyTableBorders(preset))
            }))
          }}>
          <span>
            <Btn
              title={T('table.bordersTitle')}
              icon={<SquaresFour size={15} />}
              label={T('table.bordersTitle')}
              disabled={disabled}
            />
          </span>
        </Dropdown>
        <Btn
          title={T('table.threeLine')}
          label={T('table.threeLine')}
          disabled={disabled}
          onClick={exec(cmd.applyTableBorders('threeLine'))}
        />
        <Tooltip title={T('table.shading')} mouseEnterDelay={0.4}>
          <span>
            <ColorPicker
              size="small"
              disabled={disabled}
              allowClear
              onChangeComplete={(color) =>
                controller.run(cmd.setCellProps({ shading: color.toHex().slice(0, 6).toUpperCase() }))
              }
              onClear={() => controller.run(cmd.setCellProps({ shading: undefined }))}>
              <IconBtn type="text" size="small" icon={<PaintBucket size={15} />} />
            </ColorPicker>
          </span>
        </Tooltip>
        <Dropdown
          trigger={['click']}
          disabled={disabled}
          menu={{
            items: (['top', 'center', 'bottom'] as const).map((value) => ({
              key: value,
              label: T(`table.valign.${value}`),
              onClick: () => controller.run(cmd.setCellProps({ vAlign: value }))
            }))
          }}>
          <span>
            <Btn title={T('table.valignTitle')} label={T('table.valignTitle')} disabled={disabled} />
          </span>
        </Dropdown>
      </Group>
    </>
  )

  const tabs: Array<{ key: TabKey; label: string; contextual?: boolean }> = [
    { key: 'home', label: T('tabs.home') },
    { key: 'insert', label: T('tabs.insert') },
    { key: 'layout', label: T('tabs.layout') },
    { key: 'references', label: T('tabs.references') },
    { key: 'review', label: T('tabs.review') },
    { key: 'view', label: T('tabs.view') }
  ]
  if (inTable) tabs.push({ key: 'table', label: T('tabs.table'), contextual: true })

  void version
  return (
    <Bar>
      <Tabs>
        {tabs.map((item) => (
          <TabButton
            key={item.key}
            $active={activeTab === item.key}
            $contextual={item.contextual}
            onClick={() => setTab(item.key)}>
            {item.label}
          </TabButton>
        ))}
      </Tabs>
      <Row>
        {activeTab === 'home' && home}
        {activeTab === 'insert' && insert}
        {activeTab === 'layout' && layoutTab}
        {activeTab === 'references' && references}
        {activeTab === 'review' && review}
        {activeTab === 'view' && view}
        {activeTab === 'table' && table}
      </Row>
    </Bar>
  )
}

function applyOrientation(controller: DocxEditorController, orientation: 'portrait' | 'landscape'): void {
  for (const section of controller.model.sections) {
    const short = Math.min(section.pageWidth, section.pageHeight)
    const long = Math.max(section.pageWidth, section.pageHeight)
    controller.updateSection(section.index, {
      orientation,
      pageWidth: orientation === 'portrait' ? short : long,
      pageHeight: orientation === 'portrait' ? long : short
    })
  }
}

function marginsPreset(controller: DocxEditorController, vertical: number, horizontal: number) {
  const current = controller.model.sections[0]?.margins
  return {
    top: vertical,
    bottom: vertical,
    left: horizontal,
    right: horizontal,
    header: current?.header ?? 851,
    footer: current?.footer ?? 992,
    gutter: current?.gutter ?? 0
  }
}

export default memo(Ribbon)
