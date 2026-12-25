import { type PaperDetails, sameTitle } from '../db/manuscript'
import type { FinalCheck } from '../db/schema'
import { countWords } from '../doc'
import type { VenueProfile } from '../venues'
import { VERIFY_VALUE_PLACEHOLDER } from './numbersMatch'

// The venue check: the rules of the venue profile that can be checked on the text itself.

/** Words that give away who wrote a double-blind paper. */
const SELF_REVEALING = [
  /\b(?:our|my) (?:previous|prior|earlier) (?:work|paper|study)\b/i,
  /\bin (?:our|my) (?:previous|prior|earlier)\b/i,
  /\bwe (?:previously|earlier) (?:showed|proposed|introduced|presented)\b/i,
  /\b(?:github|gitlab)\.com\/[\w.-]+/i,
  /\backnowledg(?:e)?ments?\b/i,
  /\bfunded by\b|\bgrant (?:no\.?|number)\b/i,
]

export interface VenueSection {
  title: string
  text: string
}

/** The words of the main text: everything except the abstract, references and statements. */
const MAIN_EXCLUDED = ['Abstract', 'References', 'AI-use statement', 'Limitations']

export function venueCheck(
  profile: VenueProfile,
  sections: VenueSection[],
  opts: { paper?: PaperDetails } = {},
): FinalCheck {
  const items: string[] = []

  if (opts.paper && !opts.paper.title.trim()) {
    items.push('The paper has no title. Write one under Paper details.')
  }
  if (opts.paper && opts.paper.authors.length === 0 && !profile.doubleBlind) {
    items.push('The paper has no authors, and this venue shows them. Add them under Paper details.')
  }

  for (const required of profile.requiredSections) {
    const s = sections.find((x) => sameTitle(x.title, required))
    if (!s) items.push(`The section "${required}" is missing.`)
    else if (!s.text.trim()) items.push(`The section "${required}" is empty.`)
  }

  const mainWords = sections
    .filter((s) => !MAIN_EXCLUDED.some((t) => sameTitle(t, s.title)))
    .reduce((n, s) => n + countWords(s.text), 0)
  if (profile.wordLimit !== null && mainWords > profile.wordLimit) {
    items.push(`The text has ${mainWords} words; the limit is ${profile.wordLimit}.`)
  }
  const pages = Math.ceil(mainWords / profile.wordsPerPage)
  if (profile.pageLimit !== null && pages > profile.pageLimit) {
    items.push(
      `The text is about ${pages} pages (${mainWords} words at about ${profile.wordsPerPage} a page); the limit is ${profile.pageLimit}. Check the page count in the exported PDF.`,
    )
  }

  if (profile.doubleBlind) {
    for (const s of sections) {
      for (const pattern of SELF_REVEALING) {
        const m = s.text.match(pattern)
        if (m) items.push(`${s.title}: "${m[0]}" may reveal the authors in a double-blind review.`)
      }
      for (const author of opts.paper?.authors ?? []) {
        // "Ada Lovelace (Analytical Engines)": only the name.
        const name = author.replace(/\(.*$/, '').trim()
        if (name.length > 2 && s.text.includes(name)) {
          items.push(`${s.title}: an author's name appears in a double-blind paper.`)
        }
      }
    }
  }

  if (profile.aiStatementRequired) {
    const s = sections.find((x) => sameTitle(x.title, 'AI-use statement'))
    if (!s?.text.trim()) items.push('The venue asks for an AI-use statement, and there is none.')
  }

  for (const s of sections) {
    const left = s.text.split(VERIFY_VALUE_PLACEHOLDER).length - 1
    if (left > 0) {
      items.push(
        `${s.title}: ${left} number${left > 1 ? 's are' : ' is'} still marked ${VERIFY_VALUE_PLACEHOLDER}.`,
      )
    }
  }

  const ok = items.length === 0
  return {
    check: 'venue',
    ok,
    detail: ok
      ? `The paper follows the rules of ${profile.name} that can be checked on the text (about ${pages} pages, ${mainWords} words).`
      : `${items.length} rule${items.length > 1 ? 's' : ''} of ${profile.name} not met.`,
    items,
  }
}
