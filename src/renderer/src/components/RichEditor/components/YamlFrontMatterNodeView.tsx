/**
 * Front matter shown as a property list. Each top-level YAML key is a row with a type icon, its name and
 * its value: text, number and date values are edited in place (click the value), booleans with a
 * checkbox, lists as removable tags with a "+" to add one. A row's menu (right click or "...") edits
 * the value, changes the type or deletes the property; "Add property" adds a text property.
 * Every change writes the YAML back, followed by the closing `---`.
 */
import { loggerService } from '@logger'
import {
  Calendar,
  Check,
  DotsThree,
  FileText,
  Hash,
  type Icon,
  Plus,
  Tag as TagIcon,
  TextT,
  Trash,
  X
} from '@phosphor-icons/react'
import { type NodeViewProps, NodeViewWrapper } from '@tiptap/react'
import { Checkbox, Dropdown, Input, type MenuProps } from 'antd'
import type { TFunction } from 'i18next'
import { type FC, type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { parse, stringify } from 'yaml'

const log = loggerService.withContext('YamlFrontMatterNodeView')

type ValueType = 'string' | 'array' | 'date' | 'number' | 'boolean'
type Property = { key: string; value: any; type: ValueType }

const ICONS: Record<ValueType, Icon> = {
  array: TagIcon,
  date: Calendar,
  number: Hash,
  string: FileText,
  boolean: Check
}

function typeOf(value: unknown): ValueType {
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  if (value instanceof Date || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))) return 'date'
  return 'string'
}

/** The properties of the YAML text (without its closing fence); none when it is not a YAML mapping. */
function readProperties(content: string): Property[] {
  try {
    const yaml = content.replace(/\n---\s*$/, '')
    if (!yaml.trim()) return []
    const data = parse(yaml)
    if (!data || typeof data !== 'object') return []
    return Object.entries(data).map(([key, value]) => ({ key, value, type: typeOf(value) }))
  } catch (error) {
    log.warn('Failed to parse YAML front matter:', error as Error)
    return []
  }
}

/** The value converted for a property that now has `type`. */
function convert(value: any, type: ValueType): any {
  switch (type) {
    case 'array':
      return Array.isArray(value) ? value : [String(value)]
    case 'number':
      return typeof value === 'number' ? value : Number(String(value)) || 0
    case 'boolean':
      return typeof value === 'boolean' ? value : String(value).toLowerCase() === 'true'
    case 'date':
      return value instanceof Date ? value.toISOString().split('T')[0] : String(value)
    default:
      return String(value)
  }
}

/** A typed-in value: numbers and booleans are read as such, anything else stays text. */
function fromInput(text: string, type: ValueType): any {
  if (type === 'number') return Number(text) || 0
  if (type === 'boolean') return text.toLowerCase() === 'true'
  return text
}

const withIcon = (Glyph: Icon, label: ReactNode, colour?: string) => (
  <span style={{ display: 'flex', alignItems: 'center', gap: 8, ...(colour ? { color: colour } : {}) }}>
    <Glyph size={14} />
    {label}
  </span>
)

/** Both property menus open below the row's right end. */
const BELOW_RIGHT = 'bottomRight' as const

const DIVIDER = { type: 'divider' as const }

const TYPE_CHOICES: Array<[ValueType, Icon, string]> = [
  ['string', FileText, 'changeToText'],
  ['number', Hash, 'changeToNumber'],
  ['boolean', Check, 'changeToBoolean'],
  ['array', TagIcon, 'changeToTags'],
  ['date', Calendar, 'changeToDate']
]

function propertyMenu(
  t: TFunction,
  property: Property,
  actions: { edit: () => void; retype: (type: ValueType) => void; remove: () => void }
): MenuProps {
  const typeLabel = (key: string) =>
    key === 'changeToDate' ? t(`richEditor.frontMatter.${key}`, 'Date') : t(`richEditor.frontMatter.${key}`)
  return {
    items: [
      { key: 'edit', label: withIcon(TextT, t('richEditor.frontMatter.editValue')), onClick: actions.edit },
      DIVIDER,
      {
        key: 'type',
        label: t('richEditor.frontMatter.changeType'),
        children: TYPE_CHOICES.map(([type, Glyph, key]) => ({
          key: type,
          label: withIcon(Glyph, typeLabel(key)),
          disabled: property.type === type,
          onClick: () => actions.retype(type)
        }))
      },
      DIVIDER,
      {
        key: 'delete',
        label: withIcon(Trash, t('richEditor.frontMatter.deleteProperty'), '#ef4444'),
        onClick: actions.remove
      }
    ]
  }
}

const YamlFrontMatterNodeView: FC<NodeViewProps> = ({ node, updateAttributes, editor }) => {
  const { t } = useTranslation()
  const say = (key: string) => t(`richEditor.frontMatter.${key}`)
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [tagDrafts, setTagDrafts] = useState<Record<string, string>>({})
  const [tagInputs, setTagInputs] = useState<Record<string, boolean>>({})

  const properties = useMemo(() => readProperties(node.attrs.content || ''), [node.attrs.content])
  // the "Add property" row stays hidden until hovered once the note has text
  const noteHasText = useMemo(() => editor.getText().trim().length > 0, [editor])

  const write = (next: Property[]) => {
    try {
      const data = Object.fromEntries(next.map((property) => [property.key, property.value]))
      updateAttributes({ content: `${stringify(data).trim()}\n---` })
    } catch (error) {
      log.error('Failed to update YAML:', error as Error)
    }
  }
  const setValue = (key: string, value: any) => {
    write(properties.map((property) => (property.key === key ? { ...property, value } : property)))
    setEditing(null)
  }
  const setTagInput = (key: string, open: boolean, draft = tagDrafts[key]) => {
    setTagInputs((all) => ({ ...all, [key]: open }))
    setTagDrafts((all) => ({ ...all, [key]: draft ?? '' }))
  }
  const addTag = (property: Property, tag: string) => {
    if (!tag.trim() || !Array.isArray(property.value)) return
    setValue(property.key, [...property.value, tag.trim()])
    setTagInput(property.key, false, '')
  }
  const addProperty = () => {
    if (!newName.trim()) return
    write([...properties, { key: newName.trim(), value: '', type: 'string' }])
    setNewName('')
    setAdding(false)
  }
  const menuFor = (property: Property) =>
    propertyMenu(t, property, {
      edit: () => {
        setEditing(property.key)
        setOpenMenu(null)
      },
      retype: (type) => {
        write(properties.map((p) => (p.key === property.key ? { ...p, type, value: convert(p.value, type) } : p)))
        setOpenMenu(null)
      },
      remove: () => {
        write(properties.filter((p) => p.key !== property.key))
        setOpenMenu(null)
      }
    })

  const valueOf = (property: Property) => {
    const { key, type, value } = property
    if (type === 'array' && Array.isArray(value)) {
      const draft = tagDrafts[key] || ''
      return (
        <TagList>
          {value.map((item, index) => (
            <Tag key={index}>
              {String(item)}
              <TagRemove
                onClick={() =>
                  setValue(
                    key,
                    value.filter((_, at) => at !== index)
                  )
                }>
                <X size={12} />
              </TagRemove>
            </Tag>
          ))}
          {tagInputs[key] ? (
            <TagInput
              placeholder={say('addTag')}
              value={draft}
              onChange={(event) => setTagDrafts((all) => ({ ...all, [key]: event.target.value }))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addTag(property, draft)
                } else if (event.key === 'Escape') {
                  setTagInput(key, false, '')
                }
              }}
              onBlur={() =>
                draft.trim() ? addTag(property, draft) : setTagInputs((all) => ({ ...all, [key]: false }))
              }
              autoFocus
            />
          ) : (
            <AddTag onClick={() => setTagInputs((all) => ({ ...all, [key]: true }))}>
              <Plus size={12} />
            </AddTag>
          )}
        </TagList>
      )
    }
    if (type === 'boolean') {
      return (
        <Checkbox
          style={{ paddingLeft: 8 }}
          checked={value}
          onChange={(event) => setValue(key, event.target.checked)}
        />
      )
    }
    if (editing === key) {
      return (
        <ValueInput
          defaultValue={String(value)}
          onBlur={(event) => setValue(key, fromInput(event.target.value, type))}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            else if (event.key === 'Escape') setEditing(null)
          }}
          autoFocus
        />
      )
    }
    return (
      <Value onClick={() => setEditing(key)}>
        {value ? String(value) : <span style={{ color: '#9ca3af', fontStyle: 'italic' }}>{say('empty')}</span>}
      </Value>
    )
  }

  return (
    <NodeViewWrapper
      className="yaml-front-matter-wrapper"
      onContextMenu={(event) => {
        if (event.target === event.currentTarget) event.preventDefault()
      }}>
      {/* clicks inside do not select the node */}
      <List onClick={(event) => event.stopPropagation()}>
        {properties.map((property) => {
          const Glyph = ICONS[property.type] ?? FileText
          return (
            <Dropdown
              key={property.key}
              menu={menuFor(property)}
              trigger={['contextMenu']}
              placement={BELOW_RIGHT}
              open={openMenu === `context-${property.key}`}
              onOpenChange={(open) => setOpenMenu(open ? `context-${property.key}` : null)}>
              <Row onContextMenu={(event) => event.stopPropagation()}>
                <RowIcon>
                  <Glyph size={16} />
                </RowIcon>
                <Name>{property.key}</Name>
                {valueOf(property)}
                <RowActions>
                  <Dropdown
                    menu={menuFor(property)}
                    trigger={['click']}
                    placement={BELOW_RIGHT}
                    open={openMenu === `action-${property.key}`}
                    onOpenChange={(open) => setOpenMenu(open ? `action-${property.key}` : null)}>
                    <MoreButton onClick={(event) => event.stopPropagation()} title={say('moreActions')}>
                      <DotsThree size={14} />
                    </MoreButton>
                  </Dropdown>
                </RowActions>
              </Row>
            </Dropdown>
          )
        })}

        {adding ? (
          <Row>
            <RowIcon>
              <Plus size={16} />
            </RowIcon>
            <Input
              placeholder={say('propertyName')}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') addProperty()
                else if (event.key === 'Escape') {
                  setAdding(false)
                  setNewName('')
                }
              }}
              onBlur={() => (newName.trim() ? addProperty() : setAdding(false))}
              autoFocus
            />
          </Row>
        ) : (
          <AddRow $faded={noteHasText} onClick={() => setAdding(true)}>
            <RowIcon>
              <Plus size={16} />
            </RowIcon>
            <AddLabel>{say('addProperty')}</AddLabel>
          </AddRow>
        )}
      </List>
    </NodeViewWrapper>
  )
}

const List = styled.div`
  display: flex; flex-direction: column; margin: 16px 0; padding: 0;
`

const Row = styled.div`
  display: flex; align-items: center; min-height: 32px; margin: 0 -8px; padding: 6px 8px; border-radius: 6px;
  &:hover { background-color: var(--color-hover); }
`

const RowIcon = styled.div`
  display: flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; margin-right: 8px; color: var(--color-icon);
`

const text14 = 'font-size: 14px; font-family: var(--font-family);'

const Name = styled.div`
  ${text14} font-weight: 500; text-transform: capitalize; color: var(--color-text);
  min-width: 100px; max-width: 100px; margin-right: 12px;
`

const Value = styled.div`
  ${text14} color: var(--color-text); cursor: pointer;
  display: flex; flex: 1; align-items: center; min-height: 20px; margin: -2px 0; padding: 6px 8px; border-radius: 4px;
`

const TagList = styled.div`
  display: flex; flex: 1; flex-wrap: wrap; align-items: center; gap: 6px;
`

const Tag = styled.span`
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 12px;
  background-color: var(--color-background-mute); color: var(--color-text);
  font-size: 12px; font-family: var(--font-family);
  &:hover { background-color: var(--color-background-soft); }
`

const TagRemove = styled.button`
  display: flex; align-items: center; padding: 0; border: none; background: none;
  color: var(--color-icon); cursor: pointer;
  &:hover { color: var(--color-error); }
`

/** No border, outline or shadow of antd's own on the bare inputs. */
const plain = 'border: none !important; outline: none !important; box-shadow: none !important;'

const ValueInput = styled(Input)`
  ${text14} color: var(--color-text); cursor: text;
  width: 100%; min-height: 20px; margin: -2px 0; padding: 6px 8px; border-radius: 4px;
  ${plain} background: transparent !important;
  &::placeholder { color: #9ca3af; }
  &:hover { ${plain} background-color: var(--color-hover) !important; }
  &:focus, &.ant-input, &.ant-input:hover, &.ant-input:focus { ${plain} }
`

const AddTag = styled.button`
  display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px;
  border: 1px dashed #d1d5db; border-radius: 10px; background: none; color: #9ca3af;
  cursor: pointer; transition: all 0.2s;
  &:hover { border-color: var(--color-primary); background-color: rgba(59, 130, 246, 0.05); color: #3b82f6; }
`

const TagInput = styled(Input)`
  display: inline-flex; vertical-align: top; min-width: 80px; max-width: 120px; height: 24px;
  padding: 2px 8px !important; border: 1px solid #e5e7eb !important; border-radius: 12px;
  outline: none !important; background: transparent !important; box-shadow: none !important;
  font-size: 12px; font-family: var(--font-family); cursor: text;
  &::placeholder { color: #9ca3af; font-size: 12px; }
  &:hover, &.ant-input:hover { border-color: var(--color-border) !important; box-shadow: none !important; }
  &:focus, &.ant-input:focus {
    border-color: var(--color-primary) !important; box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.1) !important;
  }
  &.ant-input { display: inline-flex; vertical-align: top; height: 24px; font-size: 12px; }
`

const AddRow = styled.button<{ $faded?: boolean }>`
  display: flex; align-items: center; width: 100%; min-height: 32px; margin: 0 -8px; padding: 6px 8px;
  border: none; border-radius: 6px; background: none; cursor: pointer;
  opacity: ${({ $faded }) => ($faded ? 0 : 1)};
  transition: opacity 0.2s;
  &:hover { background-color: var(--color-hover); }
  ${List}:hover & { opacity: 1; }
`

const AddLabel = styled.div`
  ${text14} color: var(--color-text-secondary);
`

const RowActions = styled.div`
  display: flex; align-items: center; gap: 4px; margin-left: auto; margin-right: 4px;
  opacity: 0; transition: opacity 0.2s;
  ${Row}:hover & { opacity: 1; }
`

const MoreButton = styled.button`
  display: flex; align-items: center; padding: 4px; border: none; border-radius: 4px;
  background: none; color: #6b7280; cursor: pointer;
  &:hover { background-color: var(--color-hover); color: #374151; }
`

export default YamlFrontMatterNodeView
