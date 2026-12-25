import type { ResearchBrief, SubQuestion } from '@libre/contracts'

/** What the review is about. A model cannot judge a paper without it. */
export interface ReviewScope {
  topic: string
  /** From the newest approved plan. Null before any plan is approved. */
  plan: { brief: ResearchBrief; subQuestions: SubQuestion[] } | null
}

const list = (title: string, items: string[]) =>
  items.length > 0 ? [title, ...items.map((item) => `- ${item}`)] : []

/** The review's topic, questions and criteria, as prompt lines. Empty when nothing is known. */
export function scopeLines(scope: ReviewScope): string[] {
  const lines = [
    ...(scope.topic ? [`Topic: ${scope.topic}`] : []),
    ...(scope.plan
      ? [
          `Goal: ${scope.plan.brief.summary}`,
          ...list(
            'Review questions:',
            scope.plan.subQuestions.map((q) => q.text),
          ),
          ...list('Include a paper that meets these criteria:', scope.plan.brief.inclusionCriteria),
          ...list('Exclude a paper that meets any of these:', scope.plan.brief.exclusionCriteria),
        ]
      : []),
  ]
  return lines.length > 0 ? ['THE REVIEW', ...lines, ''] : []
}
