import type { Run } from '@libre/contracts'
import type { SetupProposal } from './protocol'

/**
 * How an experiment was set up, for the paper's method section and for the checks of its claims.
 * It is made from the approved proposal. The scripts are what really ran, and the notes are left
 * out: they tell the story of earlier attempts, and a number in them can be out of date.
 *
 * Without it, the drafter of the grokking review took the modulus of a cited paper for our own.
 */
export function describeSetup(
  setup: SetupProposal,
  ran: { pythonVersion: string | null; packages: Record<string, string> | null },
): NonNullable<Run['setup']> {
  const compare = setup.design === 'compare'
  const installed = Object.entries(ran.packages ?? {}).map(
    ([name, version]) => `${name} ${version}`,
  )
  const packages = installed.length > 0 ? installed : setup.requirements
  const conditions = (setup.conditions ?? []).map(
    (c) =>
      `- ${c.name}${c.description ? `: ${c.description}` : ''} Settings tried: ${c.settings.map((s) => JSON.stringify(s)).join(', ')}.`,
  )
  const summary = [
    setup.question ? `Question: ${setup.question}` : '',
    conditions.length > 0 ? `Conditions:\n${conditions.join('\n')}` : '',
    `What decides: ${setup.metric} (${setup.goal}).`,
    setup.sanity
      ? `A run counts only when ${setup.sanity.metric} ${setup.sanity.op} ${setup.sanity.value}.`
      : '',
    `Repeats: ${setup.limits.repeats} seeds.`,
    compare
      ? 'Each condition was tuned on seeds of its own, and its best setting was then measured on fresh seeds.'
      : '',
    `Software: Python ${ran.pythonVersion ?? setup.python}${packages.length > 0 ? `, ${packages.join(', ')}` : ''}.`,
  ]
  const files = (['prepare.py', 'method.py', 'eval.py'] as const).flatMap((name) => {
    const code = setup.files[name]
    return code ? [`### ${name}\n${code.trim()}`] : []
  })
  return {
    summary: summary.filter(Boolean).join('\n'),
    scripts: [
      ...(compare ? [] : ['method.py is the first method. The kept runs changed it.']),
      ...files,
    ].join('\n\n'),
  }
}
