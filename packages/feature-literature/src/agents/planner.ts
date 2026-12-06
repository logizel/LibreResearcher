import type { PlannerInput } from '@libre/contracts'

/** The planner's instructions. The JSON shape mirrors `PlannerOutputSchema` in contracts. */
export function plannerPrompt(input: PlannerInput): string {
  return [
    'You are the planner of a literature review.',
    `Topic: ${input.topic}`,
    `Target venue: ${input.venue}`,
    `Years: ${input.yearFrom} to ${input.yearTo}`,
    '',
    'Split the topic into 3 to 6 sub-questions. For each sub-question write 2 to 4 search queries,',
    'each with synonyms that other papers may use.',
    '',
    'Answer with one JSON object, and nothing else:',
    '{',
    '  "brief": {',
    '    "summary": "one paragraph",',
    '    "inclusionCriteria": ["..."],',
    '    "exclusionCriteria": ["..."]',
    '  },',
    '  "subQuestions": [{ "id": "q1", "text": "..." }],',
    '  "queries": [{ "subQuestionId": "q1", "text": "...", "synonyms": ["..."] }]',
    '}',
    '',
    'Every query must name a sub-question id that exists. Keep the ids short, such as q1, q2.',
  ].join('\n')
}
