import CodeEditor from '@renderer/components/CodeEditor'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useSettings } from '@renderer/hooks/useSettings'
import { useAppDispatch } from '@renderer/store'
import { setCodeEditor } from '@renderer/store/settings'
import { InputNumber, Slider, Switch } from 'antd'
import type { FC } from 'react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import {
  SettingContainer as Page,
  SettingDivider,
  SettingGroup as Group,
  SettingHelpText,
  SettingRow,
  SettingRowTitle,
  SettingTitle
} from '.'

const CODE_EDITOR_FONT_SIZE_MIN = 11
const CODE_EDITOR_FONT_SIZE_MAX = 24
const DEFAULT_CODE_EDITOR_FONT_SIZE = 13

const CodeEditorSettings: FC = () => {
  const { theme } = useTheme()
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const { codeEditor } = useSettings()
  const codeEditorFontSize = codeEditor.fontSize ?? DEFAULT_CODE_EDITOR_FONT_SIZE
  const lineNumbers = codeEditor.lineNumbers ?? true
  const wordWrap = codeEditor.wordWrap ?? true
  const minimap = codeEditor.minimap ?? true
  /** A switch for one of the editing behaviours, stored as it flips. */
  const toggle = (key: 'highlightActiveLine' | 'foldGutter' | 'autocompletion') => (
    <Switch checked={codeEditor[key]} onChange={(on) => dispatch(setCodeEditor({ [key]: on }))} />
  )

  const previewValue = useMemo(
    () =>
      [
        "import { createRoot } from 'react-dom/client'",
        '',
        'type RunnerOptions = {',
        '  minimap: boolean',
        '  fontSize: number',
        '}',
        '',
        'export function runPreview(options: RunnerOptions) {',
        "  const status = options.minimap ? 'ready' : 'hidden'",
        '  return `Code editor is ${status} at ${options.fontSize}px`',
        '}'
      ].join('\n'),
    []
  )

  return (
    <Page theme={theme}>
      <Group theme={theme}>
        <SettingTitle>{t('settings.code_editor.title', '代码编辑器')}</SettingTitle>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.code_editor.font_size', '字号')}</SettingRowTitle>
          <FontSizeControls>
            <Slider
              min={CODE_EDITOR_FONT_SIZE_MIN}
              max={CODE_EDITOR_FONT_SIZE_MAX}
              value={codeEditorFontSize}
              onChange={(fontSize) => dispatch(setCodeEditor({ fontSize }))}
            />
            <InputNumber
              min={CODE_EDITOR_FONT_SIZE_MIN}
              max={CODE_EDITOR_FONT_SIZE_MAX}
              value={codeEditorFontSize}
              addonAfter="px"
              onChange={(fontSize) => {
                if (typeof fontSize === 'number') {
                  dispatch(setCodeEditor({ fontSize }))
                }
              }}
            />
          </FontSizeControls>
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.code_editor.minimap', 'Minimap')}</SettingRowTitle>
          <Switch checked={minimap} onChange={(checked) => dispatch(setCodeEditor({ minimap: checked }))} />
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.code_editor.line_numbers', '显示行号')}</SettingRowTitle>
          <Switch checked={lineNumbers} onChange={(checked) => dispatch(setCodeEditor({ lineNumbers: checked }))} />
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.code_editor.word_wrap', '自动换行')}</SettingRowTitle>
          <Switch checked={wordWrap} onChange={(checked) => dispatch(setCodeEditor({ wordWrap: checked }))} />
        </SettingRow>
      </Group>

      <Group theme={theme}>
        <SettingTitle>{t('settings.code_editor.behavior.title', '编辑行为')}</SettingTitle>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.code_editor.highlight_active_line', '高亮当前行')}</SettingRowTitle>
          {toggle('highlightActiveLine')}
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.code_editor.fold_gutter', '折叠控件')}</SettingRowTitle>
          {toggle('foldGutter')}
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('settings.code_editor.autocompletion', '自动补全')}</SettingRowTitle>
          {toggle('autocompletion')}
        </SettingRow>
      </Group>

      <Group theme={theme}>
        <SettingTitle>{t('settings.code_editor.preview.title', '预览')}</SettingTitle>
        <SettingDivider />
        <PreviewFrame>
          <CodeEditor
            value={previewValue}
            language="typescript"
            fontSize={codeEditorFontSize}
            height="220px"
            expanded={false}
            minimap={minimap}
            wrapped={wordWrap}
            readOnly
            options={{
              autocompletion: codeEditor.autocompletion,
              foldGutter: codeEditor.foldGutter,
              highlightActiveLine: codeEditor.highlightActiveLine,
              lineNumbers,
              searchKeymap: false
            }}
          />
        </PreviewFrame>
        <PreviewHint>{t('settings.code_editor.preview.hint', '上述设置会应用到一秒编程的代码编辑器。')}</PreviewHint>
      </Group>
    </Page>
  )
}

const FontSizeControls = styled.div`
  display: grid; grid-template-columns: 220px 96px; gap: 12px; align-items: center;
`

const PreviewFrame = styled.div`
  overflow: hidden; border: 1px solid var(--color-border); border-radius: 2px;
`

const PreviewHint = styled(SettingHelpText)`
  margin-top: 10px;
`

export default CodeEditorSettings
