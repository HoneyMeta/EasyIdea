/**
 * An antd Select of models: the models of the given providers that pass `predicate`, sorted by
 * name, grouped under their provider (or flat), searchable by "model | provider". The value of an
 * option is the model's provider-qualified id (getModelUniqId).
 */
import ModelAvatar from '@renderer/components/Avatar/ModelAvatar'
import { getModelUniqId } from '@renderer/services/ModelService'
import type { Model, Provider } from '@renderer/types'
import { matchKeywordsInString } from '@renderer/utils'
import { getFancyProviderName } from '@renderer/utils/naming'
import type { SelectProps } from 'antd'
import { Avatar, Select } from 'antd'
import type { BaseSelectRef } from 'rc-select'
import type { ReactNode, Ref } from 'react'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

type Option = { label: ReactNode; title: string; value: string }
type Group = { label: string; title: string; options: Option[] }

type Props = SelectProps & {
  ref?: Ref<BaseSelectRef> | null
  /** Whose models to offer. */
  providers?: ReadonlyArray<Provider>
  predicate?(model: Model): boolean
} & Partial<Record<'grouped' | 'showAvatar' | 'showSuffix', boolean>>

const ROW = { display: 'flex', alignItems: 'center', gap: 8 }
const byName = (a: Model, b: Model) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/** Search by the option's title, else its label or value when those are text. */
function matchesSearch(input: string, option?: { title?: unknown; label?: unknown; value?: unknown }): boolean {
  const text = [option?.title, option?.label, option?.value].find((candidate) => typeof candidate === 'string')
  return matchKeywordsInString(input, (text as string | undefined) ?? '')
}

function ModelPicker({ providers, predicate, ref, ...rest }: Props) {
  const { grouped = true, showAvatar = true, showSuffix = true, ...selectProps } = rest
  const invalidModel = useTranslation().t('knowledge.error.model_invalid')

  const options = useMemo((): Array<Option | Group> => {
    const optionsOf = (provider: Provider): Option[] => {
      const providerName = getFancyProviderName(provider)
      return [...provider.models]
        .sort(byName)
        .filter((model) => !predicate || predicate(model))
        .map((model) => ({
          value: getModelUniqId(model),
          title: `${model.name} | ${providerName}`,
          label: (
            <div style={ROW}>
              {showAvatar && <ModelAvatar model={model} size={18} />}
              <span>
                {model.name}
                {showSuffix && <span style={{ opacity: 0.45 }}>{` | ${providerName}`}</span>}
              </span>
            </div>
          )
        }))
    }
    if (!grouped) return (providers ?? []).flatMap(optionsOf)
    return (providers ?? []).flatMap((provider) => {
      const models = optionsOf(provider)
      return models.length ? [{ label: getFancyProviderName(provider), title: provider.name, options: models }] : []
    })
  }, [providers, grouped, predicate, showAvatar, showSuffix])

  // a value that matches no option (a removed model) is named as such
  const nameOfValue: SelectProps['labelRender'] = ({ label }) =>
    label || (
      <div style={ROW}>
        {showAvatar ? <Avatar size={18} /> : null}
        <span>{invalidModel}</span>
      </div>
    )

  return (
    <Select
      ref={ref}
      options={options}
      filterOption={matchesSearch}
      labelRender={nameOfValue}
      showSearch
      {...selectProps}
    />
  )
}

export default memo(ModelPicker)
