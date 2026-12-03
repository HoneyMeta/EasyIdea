import { type ReactNode, useState } from 'react'

import { useI18n } from '../contexts/I18nContext'
import type { Persona } from '../store'
import { useDashboardStore } from '../store'

function PersonaTooltip({ content, children }: { content: string; children: ReactNode }) {
  const [visible, setVisible] = useState(false)

  return (
    <span
      className="code-map-tooltip code-map-tooltip--right"
      data-tooltip-hidden={visible ? undefined : 'true'}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
      onClickCapture={() => setVisible(false)}>
      {children}
      <span className="code-map-tooltip-bubble" role="tooltip">
        {content}
      </span>
    </span>
  )
}

export default function PersonaSelector() {
  const persona = useDashboardStore((s) => s.persona)
  const setPersona = useDashboardStore((s) => s.setPersona)
  const { t } = useI18n()

  const personas: { id: Persona; label: string; description: string }[] = [
    {
      id: 'non-technical',
      label: t.easyidea.persona.overview,
      description: t.easyidea.persona.overviewDesc
    },
    {
      id: 'junior',
      label: t.easyidea.persona.onboarding,
      description: t.easyidea.persona.onboardingDesc
    },
    {
      id: 'experienced',
      label: t.easyidea.persona.deepRelations,
      description: t.easyidea.persona.deepRelationsDesc
    }
  ]

  return (
    <div className="flex items-center gap-1 rounded-xl border border-border-subtle bg-elevated p-1 shadow-sm">
      {personas.map((p) => (
        <PersonaTooltip key={p.id} content={p.description}>
          <button
            type="button"
            onClick={() => setPersona(p.id)}
            aria-label={`${p.label}：${p.description}`}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 font-semibold text-xs transition-colors ${
              persona === p.id
                ? 'bg-accent text-root shadow-sm'
                : 'text-text-muted hover:bg-surface hover:text-text-primary'
            }`}>
            {p.label}
          </button>
        </PersonaTooltip>
      ))}
    </div>
  )
}
