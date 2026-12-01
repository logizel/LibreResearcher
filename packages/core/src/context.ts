import type { Passage, ResearchBrief } from '@libre/contracts'

function formatBrief(brief: ResearchBrief): string {
  const lines = [brief.summary]
  const list = (title: string, items: string[]) => {
    if (items.length > 0) lines.push('', `${title}:`, ...items.map((i) => `- ${i}`))
  }
  list('Inclusion criteria', brief.inclusionCriteria)
  list('Exclusion criteria', brief.exclusionCriteria)
  return lines.join('\n')
}

/**
 * Builds the text an agent sees, in fixed sections `## Brief`, `## Inputs`, `## Passages` (absent
 * sections are left out). Each passage is prefixed `[<passageId>]` so agents can cite it.
 * Passages flagged `hiddenTextFlag` are never included.
 */
export function assembleContext(parts: {
  brief?: ResearchBrief
  inputs: unknown
  passages?: Passage[]
}): string {
  const sections: string[] = []
  if (parts.brief) sections.push(`## Brief\n${formatBrief(parts.brief)}`)

  const inputs =
    typeof parts.inputs === 'string' ? parts.inputs : (JSON.stringify(parts.inputs, null, 2) ?? '')
  sections.push(`## Inputs\n${inputs}`)

  const visible = (parts.passages ?? []).filter((p) => !p.hiddenTextFlag)
  if (visible.length > 0) {
    sections.push(`## Passages\n${visible.map((p) => `[${p.id}] ${p.text}`).join('\n\n')}`)
  }
  return sections.join('\n\n')
}
