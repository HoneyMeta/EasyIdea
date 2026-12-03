function toRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function parseRecord(value: unknown): Record<string, unknown> | null {
  const direct = toRecord(value)
  if (direct) {
    return direct
  }

  if (typeof value !== 'string') {
    return null
  }

  const text = value.trim()
  if (!text.startsWith('{')) {
    return null
  }

  try {
    return toRecord(JSON.parse(text))
  } catch {
    return null
  }
}

function firstNonEmptyString(values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== 'string') {
      continue
    }

    const text = value.trim()
    if (text) {
      return text
    }
  }
  return ''
}

export function resolveDatahubImagePrompt(args: Record<string, unknown>): string {
  const promptPlan = parseRecord(args.promptPlan)
  const finalFigureBrief = parseRecord(args.finalFigureBrief) ?? parseRecord(promptPlan?.finalFigureBrief)

  return firstNonEmptyString([
    args.prompt,
    args.finalPrompt,
    args.compiledPrompt,
    args.imagePrompt,
    args.promptText,
    promptPlan?.prompt,
    promptPlan?.finalPrompt,
    promptPlan?.compiledPrompt,
    promptPlan?.imagePrompt,
    promptPlan?.promptText,
    finalFigureBrief?.prompt,
    finalFigureBrief?.finalPrompt,
    finalFigureBrief?.compiledPrompt,
    finalFigureBrief?.imagePrompt,
    finalFigureBrief?.promptText
  ])
}
