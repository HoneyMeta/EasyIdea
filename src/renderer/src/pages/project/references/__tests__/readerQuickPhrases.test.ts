import i18n from '@renderer/i18n'
import { describe, expect, it } from 'vitest'

import { localizeQuickPhrases } from '../../shared/moduleQuickPhrases'
import { READER_QUICK_PHRASES } from '../readerQuickPhrases'

describe('PDF reader quick phrases', () => {
  it('show their labels in the UI language and send the same prompts', () => {
    const english = localizeQuickPhrases(READER_QUICK_PHRASES, i18n.getFixedT('en-US'))
    expect(english.map((phrase) => phrase.label)).toEqual([
      'Summarize the contributions',
      'Explain the method',
      'Sum up the experiments',
      'Limitations and takeaways',
      'Outline a talk'
    ])
    expect(english.map((phrase) => phrase.prompt)).toEqual(READER_QUICK_PHRASES.map((phrase) => phrase.prompt))

    const chinese = localizeQuickPhrases(READER_QUICK_PHRASES, i18n.getFixedT('zh-CN'))
    expect(chinese.map((phrase) => phrase.label)).toEqual(READER_QUICK_PHRASES.map((phrase) => phrase.label))
  })

  it('keeps the label of a phrase without a key', () => {
    const phrases = [{ label: 'Check the form', prompt: 'Check it.' }]
    expect(localizeQuickPhrases(phrases, i18n.getFixedT('en-US'))).toEqual(phrases)
  })
})
