/**
 * The formatting toolbar: one button per command with a toolbar group, groups separated by dividers
 * (formatting, text, blocks, structure, media, history). The image and formula buttons insert a
 * placeholder; the table button deletes the table the caret is in. The toolbar also hosts the image
 * uploader and the formula box, which placeholders and clicked formulas open through window events.
 */
import { Tooltip } from 'antd'
import type { TFunction } from 'i18next'
import { type FC, Fragment, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ImageUploader } from './components/ImageUploader'
import MathInputDialog from './components/MathInputDialog'
import { commandsInGroup, type ToolbarGroup } from './slashCommands'
import { ToolbarButton, ToolbarDivider, ToolbarWrapper } from './styles'
import type { FormattingCommand, FormattingState, ToolbarProps } from './types'

const GROUP_ORDER: ToolbarGroup[] = ['formatting', 'text', 'blocks', 'structure', 'media', 'history']

/** Tooltip keys of the buttons (the commands slashCommands puts in a toolbar group); others show their name. */
const TOOLTIP_KEYS: FormattingCommand[] = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'bulletList',
  'orderedList',
  'codeBlock',
  'taskList',
  'blockquote',
  'link',
  'undo',
  'redo',
  'table',
  'image',
  'blockMath',
  'inlineMath'
]

const tooltipFor = (t: TFunction, command: FormattingCommand) =>
  TOOLTIP_KEYS.includes(command) ? t(`richEditor.toolbar.${command}`) : command

/** Which formatting flag shows a button as pressed. */
const PRESSED_BY: Partial<Record<FormattingCommand, keyof FormattingState>> = {
  bold: 'isBold',
  italic: 'isItalic',
  underline: 'isUnderline',
  strike: 'isStrike',
  code: 'isCode',
  paragraph: 'isParagraph',
  heading1: 'isHeading1',
  heading2: 'isHeading2',
  heading3: 'isHeading3',
  bulletList: 'isBulletList',
  orderedList: 'isOrderedList',
  codeBlock: 'isCodeBlock',
  blockquote: 'isBlockquote',
  link: 'isLink',
  table: 'isTable',
  taskList: 'isTaskList',
  blockMath: 'isMath',
  inlineMath: 'isInlineMath'
}

/** Which "can" flag enables a button; buttons not listed are always enabled. */
const ENABLED_BY: Partial<Record<FormattingCommand, keyof FormattingState>> = {
  bold: 'canBold',
  italic: 'canItalic',
  underline: 'canUnderline',
  strike: 'canStrike',
  code: 'canCode',
  undo: 'canUndo',
  redo: 'canRedo',
  link: 'canLink',
  image: 'canImage',
  blockMath: 'canMath',
  inlineMath: 'canMath'
}

function isDisabled(state: FormattingState, command: FormattingCommand): boolean {
  // inside a table the button removes it and is always available
  if (command === 'table') return state?.isTable ? false : !state?.canTable
  const flag = ENABLED_BY[command]
  return flag ? !state?.[flag] : false
}

/** What opened the formula box: its callbacks, the formula to start from, where to open. */
type MathRequest = Partial<{
  onSubmit(latex: string): void
  onCancel(): void
  onFormulaChange(formula: string): void
}> & {
  defaultValue?: string
  position?: { x: number; y: number; top: number }
}
type ImageRequest = { onImageSelect?: (imageUrl: string) => void; onCancel?: () => void }

export const Toolbar: FC<ToolbarProps> = ({
  editor,
  formattingState,
  onCommand,
  scrollContainer,
  imageAssetDirectory,
  imageAssetNoteId
}) => {
  const { t } = useTranslation()
  const [imageOpen, setImageOpen] = useState(false)
  const [mathOpen, setMathOpen] = useState(false)
  const [math, setMath] = useState<MathRequest>({})
  const [image, setImage] = useState<ImageRequest>({})

  useEffect(() => {
    const openMath = (event: Event) => {
      const { defaultValue, onSubmit, onFormulaChange, position } = (event as CustomEvent).detail
      // the box's Cancel only closes it; the request's own onCancel is not used
      setMath({ onSubmit, onCancel: () => {}, onFormulaChange, defaultValue, position })
      setMathOpen(true)
    }
    const openImage = (event: Event) => {
      const { onImageSelect, onCancel } = (event as CustomEvent).detail
      setImage({ onImageSelect, onCancel })
      setImageOpen(true)
    }
    window.addEventListener('openMathDialog', openMath)
    window.addEventListener('openImageUploader', openImage)
    return () => {
      window.removeEventListener('openMathDialog', openMath)
      window.removeEventListener('openImageUploader', openImage)
    }
  }, [])

  if (!editor) return null

  const press = (command: FormattingCommand) => {
    const chain = () => editor.chain().focus()
    if (command === 'image') chain().insertImagePlaceholder().run()
    else if (command === 'blockMath') chain().insertMathPlaceholder({ mathType: 'block' }).run()
    else if (command === 'inlineMath') chain().insertMathPlaceholder({ mathType: 'inline' }).run()
    else if (command === 'table' && formattingState?.isTable) chain().deleteTable().run()
    else onCommand(command)
  }

  /** A formula typed without a clicked formula or placeholder updates the formula under the caret. */
  const updateFormulaUnderCaret = (latex: string) => {
    const { inlineMath, blockMath } = editor.schema.nodes
    if (inlineMath) editor.chain().updateInlineMath({ latex }).run()
    else if (blockMath) editor.chain().updateBlockMath({ latex }).run()
  }

  const buttons = GROUP_ORDER.flatMap((group, index) => {
    const commands = commandsInGroup(group)
    const divider = commands.length > 0 && index > 0 ? [<ToolbarDivider key={`divider-${index}`} />] : []
    return [
      ...divider,
      ...commands.map(({ id, icon: Icon, formattingCommand }) => {
        const command = formattingCommand as FormattingCommand
        if (!Icon || !command) return <Fragment key={id} />
        const flag = PRESSED_BY[command]
        const active = flag ? Boolean(formattingState?.[flag]) : false
        const label =
          command === 'table' && formattingState?.isTable
            ? t('richEditor.action.table.deleteTable')
            : tooltipFor(t, command)
        return (
          <Tooltip key={id} title={label} placement="top">
            <ToolbarButton
              $active={active}
              data-active={active}
              disabled={isDisabled(formattingState, command)}
              onClick={() => press(command)}
              data-testid={`toolbar-${command}`}
              aria-label={label}
              aria-pressed={active}>
              <Icon color={active ? 'var(--color-primary)' : 'var(--color-text)'} />
            </ToolbarButton>
          </Tooltip>
        )
      })
    ]
  })

  const clearMath = () => setMath({})

  return (
    <ToolbarWrapper data-testid="rich-editor-toolbar">
      {buttons}
      <ImageUploader
        visible={imageOpen}
        assetDirectory={imageAssetDirectory}
        noteId={imageAssetNoteId}
        onImageSelect={(chosenUrl) => {
          if (image.onImageSelect) {
            image.onImageSelect(chosenUrl)
            setImage({})
          } else {
            editor.chain().focus().setImage({ src: chosenUrl }).run()
          }
          setImageOpen(false)
        }}
        onClose={() => {
          if (image.onCancel) {
            image.onCancel()
            setImage({})
          }
          setImageOpen(false)
        }}
      />
      <MathInputDialog
        visible={mathOpen}
        defaultValue={math.defaultValue || ''}
        position={math.position}
        scrollContainer={scrollContainer}
        onSubmit={(latex) => {
          if (math.onSubmit) math.onSubmit(latex)
          else if (latex.trim()) editor.chain().focus().insertBlockMath({ latex }).run()
          clearMath()
          setMathOpen(false)
        }}
        onCancel={() => {
          if (math.onCancel) {
            math.onCancel()
            clearMath()
          }
          setMathOpen(false)
        }}
        onFormulaChange={(formula) =>
          math.onFormulaChange ? math.onFormulaChange(formula) : updateFormulaUnderCaret(formula)
        }
      />
    </ToolbarWrapper>
  )
}
