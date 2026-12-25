// Venue profiles: the rules the venue checks and the export follow. Browser-safe: no Node.
//
// The presets are starting points, written from each venue's public call for papers as of 2026.
// Venues change their rules every year, so the researcher checks and edits them on the
// Submission screen. Nothing here is fetched from the venue.

import { z } from 'zod'

/** Citation styles the app ships, by the file name of their CSL style. */
export const CITATION_STYLES = {
  ieee: 'IEEE (numbered)',
  apa: 'APA 7th (author, year)',
  'association-for-computational-linguistics': 'ACL (author, year)',
  'chicago-author-date': 'Chicago author-date',
  'harvard-cite-them-right': 'Harvard',
  'springer-lecture-notes-in-computer-science': 'Springer LNCS (numbered)',
} as const
export type CitationStyle = keyof typeof CITATION_STYLES

export const VenueProfileSchema = z.object({
  name: z.string().min(1),
  /** The LaTeX document class the LaTeX export asks for, such as `IEEEtran`. */
  latexClass: z.string().min(1),
  citationStyle: z.enum(Object.keys(CITATION_STYLES) as [CitationStyle, ...CitationStyle[]]),
  /** Pages of main text, without references. Null when the venue has none. */
  pageLimit: z.number().int().positive().nullable(),
  /** Words, for venues that count words. Null when the venue has none. */
  wordLimit: z.number().int().positive().nullable(),
  /** About how many words fit on one page of this template, to estimate the page count. */
  wordsPerPage: z.number().int().positive(),
  /** Sections the paper must have, in order. The drafting agent writes these. */
  requiredSections: z.array(z.string().min(1)).min(1),
  /** Reviewers see no author names. */
  doubleBlind: z.boolean(),
  /** The venue asks authors to say how they used AI. */
  aiStatementRequired: z.boolean(),
  /**
   * Print the AI-use statement in the paper. Yes when left out. Turn it off only for a venue that
   * takes the statement somewhere else, such as its submission form.
   */
  aiStatementInPaper: z.boolean().optional(),
  /** What the venue's reviewers judge. The mock reviewers use these. */
  reviewCriteria: z.array(z.string().min(1)).min(1),
})
export type VenueProfile = z.infer<typeof VenueProfileSchema>

/** Sections the app writes itself, from the audit log, not the drafting agent. */
export const GENERATED_SECTIONS = ['Search methodology', 'AI-use statement'] as const

const COMMON_CRITERIA = [
  'Soundness: are the claims supported by the evidence and experiments?',
  'Significance: does the work matter to the field?',
  'Novelty: is it new compared with prior work?',
  'Clarity: is the paper well written and organized?',
  'Reproducibility: could someone repeat the experiments?',
]

export const VENUE_PRESETS: Record<string, VenueProfile> = {
  generic: {
    name: 'Generic conference',
    latexClass: 'article',
    citationStyle: 'ieee',
    pageLimit: 8,
    wordLimit: null,
    wordsPerPage: 600,
    requiredSections: [
      'Abstract',
      'Introduction',
      'Related Work',
      'Method',
      'Experiments',
      'Results',
      'Discussion',
      'Conclusion',
    ],
    doubleBlind: true,
    aiStatementRequired: true,
    reviewCriteria: COMMON_CRITERIA,
  },
  ieee: {
    name: 'IEEE conference',
    latexClass: 'IEEEtran',
    citationStyle: 'ieee',
    pageLimit: 6,
    wordLimit: null,
    wordsPerPage: 850,
    requiredSections: [
      'Abstract',
      'Introduction',
      'Related Work',
      'Method',
      'Experiments',
      'Results',
      'Conclusion',
    ],
    doubleBlind: false,
    aiStatementRequired: true,
    reviewCriteria: COMMON_CRITERIA,
  },
  neurips: {
    name: 'NeurIPS',
    latexClass: 'article',
    citationStyle: 'chicago-author-date',
    pageLimit: 9,
    wordLimit: null,
    wordsPerPage: 650,
    requiredSections: [
      'Abstract',
      'Introduction',
      'Related Work',
      'Method',
      'Experiments',
      'Conclusion',
      'Limitations',
    ],
    doubleBlind: true,
    aiStatementRequired: true,
    reviewCriteria: [
      'Quality: is the submission technically sound, with claims supported by results?',
      'Clarity: is it clearly written and well organized?',
      'Significance: are the results important, and will others build on them?',
      'Originality: does it provide new insights or methods?',
      'Limitations: are limitations and societal impact discussed honestly?',
    ],
  },
  acl: {
    name: 'ACL / ARR long paper',
    latexClass: 'article',
    citationStyle: 'association-for-computational-linguistics',
    pageLimit: 8,
    wordLimit: null,
    wordsPerPage: 700,
    requiredSections: [
      'Abstract',
      'Introduction',
      'Related Work',
      'Method',
      'Experiments',
      'Results',
      'Conclusion',
      'Limitations',
    ],
    doubleBlind: true,
    aiStatementRequired: true,
    reviewCriteria: [
      'Soundness: does the paper support its claims with enough evidence?',
      'Excitement: would the community want to read this paper?',
      'Reproducibility: could the results be reproduced?',
      'Ethical concerns: are there ethical issues that are not addressed?',
    ],
  },
  apa: {
    name: 'APA journal article',
    latexClass: 'article',
    citationStyle: 'apa',
    pageLimit: null,
    wordLimit: 8000,
    wordsPerPage: 300,
    requiredSections: ['Abstract', 'Introduction', 'Method', 'Results', 'Discussion'],
    doubleBlind: true,
    aiStatementRequired: true,
    reviewCriteria: COMMON_CRITERIA,
  },
  lncs: {
    name: 'Springer LNCS',
    latexClass: 'llncs',
    citationStyle: 'springer-lecture-notes-in-computer-science',
    pageLimit: 12,
    wordLimit: null,
    wordsPerPage: 400,
    requiredSections: [
      'Abstract',
      'Introduction',
      'Related Work',
      'Method',
      'Experiments',
      'Conclusion',
    ],
    doubleBlind: false,
    aiStatementRequired: true,
    reviewCriteria: COMMON_CRITERIA,
  },
}

/**
 * What the researcher must still do by hand for this venue's layout, or null. NeurIPS and ACL use
 * their own style files, which change every year and are not ours to ship, so the LaTeX export for
 * them is plain text in the `article` class.
 */
export function templateNote(profile: Pick<VenueProfile, 'name' | 'latexClass'>): string | null {
  if (profile.latexClass !== 'article') return null
  const name = profile.name.toLowerCase()
  const official = /neurips|nips/.test(name)
    ? 'NeurIPS'
    : /\b(acl|arr|emnlp|naacl|eacl|coling)\b/.test(name)
      ? 'ACL'
      : null
  if (!official) {
    return 'The export uses the plain LaTeX article class. If the venue has its own template, copy the text into it before you submit.'
  }
  return `The export does not use the official ${official} style, so it is not ready to submit as it is. Download this year's style files from the venue and copy the text of paper.tex into its template.`
}

/** The preset whose name fits the project's venue text best, such as "NeurIPS 2027". */
export function presetForVenue(venue: string): VenueProfile {
  const v = venue.toLowerCase()
  const pick = (key: string) =>
    ({ ...(VENUE_PRESETS[key] ?? VENUE_PRESETS.generic) }) as VenueProfile
  if (/neurips|nips/.test(v)) return pick('neurips')
  if (/\b(acl|emnlp|naacl|eacl|coling|arr)\b/.test(v)) return pick('acl')
  if (/ieee|icassp|cvpr|iccv|icra|infocom/.test(v)) return pick('ieee')
  if (/\bapa\b|psycholog/.test(v)) return pick('apa')
  if (/lncs|springer|eccv|miccai/.test(v)) return pick('lncs')
  return { ...pick('generic'), name: venue.trim() || 'Generic conference' }
}
