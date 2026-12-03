import { describe, expect, it } from 'vitest'

import { StyleSheet } from '../styles'
import { NS, parseXml } from '../xml'

const sheet = (styles: string) => new StyleSheet(parseXml(`<w:styles xmlns:w="${NS.w}">${styles}</w:styles>`))

describe('default styles', () => {
  it('falls back to the built-in default styles by name when none is flagged (as Word does)', () => {
    const styles = sheet(
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
        '<w:style w:type="character" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>'
    )
    expect(styles.defaultStyle('paragraph')?.id).toBe('Normal')
    expect(styles.defaultStyle('character')?.id).toBe('DefaultParagraphFont')
    expect(styles.defaultStyle('table')).toBeUndefined()
  })

  it('keeps the flagged default', () => {
    const styles = sheet(
      '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Body"><w:name w:val="Body"/></w:style>'
    )
    expect(styles.defaultStyle('paragraph')?.id).toBe('Body')
    expect(styles.get('Normal')?.isDefault).toBe(false)
  })
})
