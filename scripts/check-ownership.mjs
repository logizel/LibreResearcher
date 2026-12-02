// Ownership rules for pull requests, run by .github/workflows/ownership.yml.
//
// GitHub's "require review from Code Owners" accepts ONE owner per file and never lets an author
// approve their own PR, so it cannot express this project's rules. These do:
//   - no owner                          -> OK
//   - file under packages/contracts/    -> every listed owner except the author must approve
//   - the author is an owner            -> OK
//   - otherwise                         -> at least one owner must approve
//
// Usage in CI: node scripts/check-ownership.mjs   (reads env, sets the `ownership` commit status)
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CONTRACTS_DIR = 'packages/contracts'
const CONTRACTS_PREFIX = `${CONTRACTS_DIR}/`
/**
 * The commit status name. No workflow job may use this as its id or name (see the test): a job
 * with the same name would add a second check that GitHub treats as the same required check.
 */
export const STATUS_CONTEXT = 'ownership'
const PLACEHOLDER_OWNER = /^@p\d+-handle$/i
const USER_OWNER = /^@[a-z0-9][a-z0-9-]*$/i
const DECISIVE = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'])
const MAX_PAGES = 100
// GitHub's pull request files endpoint stops at 3000 files, so 3000 or more may be a partial list.
const FILE_LIST_LIMIT = 3000
const REQUEST_TIMEOUT_MS = 15_000
const STATUS_ATTEMPTS = 4

/** Makes untrusted text safe to log or send: no line breaks, so no workflow commands. */
const safe = (text) =>
  Array.from(String(text), (ch) => {
    const code = ch.codePointAt(0)
    return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
      ? '?'
      : ch
  }).join('')
const lower = (login) => String(login).replace(/^@/, '').toLowerCase()
// Backslashes are legal in Linux file names and are not separators, so they stay as they are.
const normalizePath = (p) => String(p).replace(/^(?:\.?\/)+/, '')

/** Translates one CODEOWNERS pattern into a regex over repo-relative, slash-separated paths. */
function patternToRegex(raw) {
  let pattern = raw.startsWith('\\#') ? raw.slice(1) : raw
  const dirOnly = pattern.endsWith('/')
  const anchored = pattern.startsWith('/') || pattern.replace(/\/$/, '').includes('/')
  pattern = pattern.replace(/^\/+/, '').replace(/\/$/, '')

  const lastSegment = pattern.slice(pattern.lastIndexOf('/') + 1)
  let body = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*' && pattern[i + 1] === '*') {
      const slashAfter = pattern[i + 2] === '/'
      const slashBefore = i === 0 || pattern[i - 1] === '/'
      if (slashBefore && slashAfter) {
        body += '(?:.*/)?'
        i += 2
      } else {
        body += '.*'
        i += 1
      }
    } else if (c === '*') body += '[^/]*'
    else if (c === '?') body += '[^/]'
    else body += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  // A literal last segment also owns everything below it (a directory). A wildcard last segment
  // does not recurse, as in GitHub's CODEOWNERS (`docs/*` is not `docs/**`).
  const recurses = dirOnly || !/[*?]/.test(lastSegment)
  const tail = dirOnly ? '/.*' : recurses ? '(?:/.*)?' : ''
  // The `s` flag makes `.` match every character, line breaks included, so matching is total.
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}${tail}$`, 's')
}

/**
 * @param {string} text CODEOWNERS contents.
 * @returns {{ pattern: string, regex: RegExp, owners: string[] }[]} rules in file order.
 */
export function parseCodeowners(text) {
  const rules = []
  for (const line of text.split(/\r?\n/)) {
    const tokens = line.trim().split(/\s+/)
    if (tokens[0] === '' || tokens[0].startsWith('#')) continue
    const [pattern, ...rest] = tokens
    const commentAt = rest.findIndex((t) => t.startsWith('#'))
    const owners = commentAt === -1 ? rest : rest.slice(0, commentAt)
    rules.push({
      pattern,
      regex: patternToRegex(pattern),
      dirOnly: pattern.endsWith('/'),
      owners,
    })
  }
  return rules
}

/** Last matching rule wins, as on GitHub. A rule with no owners clears ownership. */
function ownersOf(rules, path) {
  let owners = []
  for (const rule of rules) {
    // A directory pattern also covers a file or symlink that takes the directory's own name,
    // which is how a change replaces the directory.
    if (rule.regex.test(path) || (rule.dirOnly && rule.regex.test(`${path}/`))) owners = rule.owners
  }
  return owners
}

/** Every path a change touches: the new one, and the old one for renames. */
function touchedPaths(changedFiles) {
  const paths = new Set()
  for (const file of changedFiles) {
    if (typeof file === 'string') paths.add(normalizePath(file))
    else {
      if (file.filename) paths.add(normalizePath(file.filename))
      if (file.previous_filename) paths.add(normalizePath(file.previous_filename))
    }
  }
  return [...paths]
}

const mentions = (owners) => owners.join(', ')

/**
 * @param {object} input
 * @param {string} input.codeowners CODEOWNERS contents.
 * @param {(string | { filename: string, previous_filename?: string })[]} input.changedFiles
 *   Paths, or GitHub "list pull request files" entries (a rename counts under both paths).
 * @param {string} input.author PR author login.
 * @param {string[]} input.approvers Logins whose approval counts (already reduced to the head commit).
 * @returns {string[]} problems; empty means OK.
 */
export function checkOwnership({ codeowners, changedFiles, author, approvers }) {
  const rules = parseCodeowners(codeowners)
  const approved = new Set(approvers.map(lower).filter((login) => login !== lower(author)))
  const authorLogin = lower(author)

  const owned = []
  for (const path of touchedPaths(changedFiles)) {
    const owners = ownersOf(rules, path)
    if (owners.length > 0) owned.push({ path, owners })
  }

  const allOwners = [...new Set(owned.flatMap((f) => f.owners))]
  const placeholders = allOwners.filter((o) => PLACEHOLDER_OWNER.test(o))
  if (placeholders.length > 0) {
    return [
      `.github/CODEOWNERS still lists placeholder owners (${mentions(placeholders)}). A maintainer must replace them with real GitHub usernames, then this check can run.`,
    ]
  }
  const unsupported = allOwners.filter((o) => !USER_OWNER.test(o))
  if (unsupported.length > 0) {
    return [
      `.github/CODEOWNERS lists owners this check cannot resolve (${mentions(unsupported)}). Use individual GitHub usernames, not teams or email addresses.`,
    ]
  }

  const problems = []
  for (const { path, owners } of owned) {
    const shown = safe(path)
    const ownerLogins = owners.map(lower)
    if (path === CONTRACTS_DIR || path.startsWith(CONTRACTS_PREFIX)) {
      const missing = owners.filter((o) => lower(o) !== authorLogin && !approved.has(lower(o)))
      if (missing.length > 0) {
        problems.push(
          `${shown}: contracts need approval from every owner except the author. Still needed: ${mentions(missing)}.`,
        )
      }
    } else if (!ownerLogins.includes(authorLogin) && !ownerLogins.some((o) => approved.has(o))) {
      problems.push(`${shown}: needs approval from one of ${mentions(owners)}.`)
    }
  }
  return problems
}

/**
 * Reduces a PR's reviews to the logins whose approval counts right now. Each reviewer's latest
 * decisive review (approved, changes requested or dismissed) is the one that counts, and an
 * approval only counts if it was given on the current head commit.
 * @param {{ id?: number, user: { login: string } | null, state: string, commit_id?: string, submitted_at?: string }[]} reviews
 * @param {string} headSha
 * @returns {string[]} logins
 */
export function approversFromReviews(reviews, headSha) {
  const latest = new Map()
  const when = (r) => (r.submitted_at ? Date.parse(r.submitted_at) || 0 : 0)
  const isNewer = (a, b) => when(a) > when(b) || (when(a) === when(b) && (a.id ?? 0) > (b.id ?? 0))
  for (const review of reviews) {
    if (!review.user?.login || !DECISIVE.has(String(review.state).toUpperCase())) continue
    const key = lower(review.user.login)
    const current = latest.get(key)
    if (!current || isNewer(review, current)) latest.set(key, review)
  }
  return [...latest.values()]
    .filter((r) => String(r.state).toUpperCase() === 'APPROVED' && r.commit_id === headSha)
    .map((r) => r.user.login)
}

const apiHeaders = (token) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'libreresearcher-ownership',
})

const request = (fetchImpl, url, init) =>
  fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })

async function getJson(fetchImpl, url, token) {
  const response = await request(fetchImpl, url, { headers: apiHeaders(token) })
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${new URL(url).pathname}`)
  return { body: await response.json(), link: response.headers.get('link') ?? '' }
}

/** Follows `rel="next"` links. Anything odd (another host, never-ending list) is an error. */
async function paginate(fetchImpl, firstUrl, token) {
  const origin = new URL(firstUrl).origin
  const items = []
  let url = firstUrl
  for (let page = 0; page < MAX_PAGES; page++) {
    const { body, link } = await getJson(fetchImpl, url, token)
    if (!Array.isArray(body))
      throw new Error(`GitHub API returned a non-list for ${new URL(url).pathname}`)
    items.push(...body)
    const next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1]
    if (!next) return items
    // Never send the token to a host other than the API we started with.
    if (new URL(next).origin !== origin) {
      throw new Error(`A page link for ${new URL(firstUrl).pathname} points to another host`)
    }
    url = next
  }
  throw new Error(`More than ${MAX_PAGES} pages for ${new URL(firstUrl).pathname}`)
}

const defaultSleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function postStatus(
  fetchImpl,
  sleep,
  { api, repo, sha, token, state, description, targetUrl },
) {
  const init = {
    method: 'POST',
    headers: { ...apiHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      state,
      context: STATUS_CONTEXT,
      description: description.length > 140 ? `${description.slice(0, 137)}...` : description,
      target_url: targetUrl,
    }),
  }
  let lastError
  for (let attempt = 1; attempt <= STATUS_ATTEMPTS; attempt++) {
    try {
      const response = await request(fetchImpl, `${api}/repos/${repo}/statuses/${sha}`, init)
      if (response.ok) return
      lastError = new Error(`GitHub API ${response.status} setting the ownership status`)
    } catch (error) {
      lastError = error
    }
    if (attempt < STATUS_ATTEMPTS) await sleep(attempt * 1000)
  }
  throw lastError
}

function summarize(problems) {
  const [first, ...rest] = problems
  return rest.length > 0 ? `${first} (+${rest.length} more)` : first
}

/**
 * Reads the PR through the API, applies the rules, and sets the `ownership` commit status on the
 * PR head. Any error sets a failing status. Rules not met are a normal result, not an error.
 * A PR whose base is not the repository's default branch never passes.
 * @returns {Promise<{ state: 'success' | 'failure' | 'error', problems: string[] }>}
 */
export async function runOwnershipCheck({
  env = process.env,
  fetchImpl = fetch,
  readFile = (path) => readFileSync(path, 'utf8'),
  log = console.log,
  sleep = defaultSleep,
} = {}) {
  const api = env.GITHUB_API_URL ?? 'https://api.github.com'
  const repo = env.GITHUB_REPOSITORY
  const token = env.GITHUB_TOKEN
  const targetUrl = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`
  const say = (line) => log(`ownership: ${safe(line)}`)
  let sha = env.EVENT_HEAD_SHA || undefined
  let statusFailed = false
  const setStatus = async (state, description) => {
    try {
      await postStatus(fetchImpl, sleep, { api, repo, sha, token, targetUrl, state, description })
    } catch (error) {
      statusFailed = true // already retried; do not try to post a failure for the failure
      throw error
    }
  }

  try {
    if (!/^\d+$/.test(env.PR_NUMBER ?? '')) throw new Error('PR_NUMBER is missing or not a number')
    if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are required')
    const prUrl = `${api}/repos/${repo}/pulls/${env.PR_NUMBER}`
    // Read the PR fresh: the head may have moved since the event that started this run.
    const { body: pr } = await getJson(fetchImpl, prUrl, token)
    if (typeof pr?.head?.sha !== 'string' || !pr.head.sha) throw new Error('The PR has no head sha')
    sha = pr.head.sha
    if (typeof pr.user?.login !== 'string') throw new Error('The PR has no author')
    if (typeof pr.base?.ref !== 'string') throw new Error('The PR has no base branch')
    if (!Number.isInteger(pr.changed_files) || pr.changed_files < 0) {
      throw new Error('The PR does not report a usable changed_files count')
    }
    const { body: repository } = await getJson(fetchImpl, `${api}/repos/${repo}`, token)
    if (typeof repository?.default_branch !== 'string' || !repository.default_branch) {
      throw new Error('The repository does not report a default branch')
    }

    // Protection for the default branch is the only thing this check guards, so a PR into any
    // other branch must never leave a passing status on its commit.
    if (pr.base.ref !== repository.default_branch) {
      const problem = `Ownership is only checked for pull requests into ${repository.default_branch}; this one targets ${pr.base.ref}.`
      say(problem)
      await setStatus('failure', problem)
      return { state: 'failure', problems: [problem] }
    }

    // GitHub stops listing at 3000 files. A partial list could hide an owned file.
    if (pr.changed_files >= FILE_LIST_LIMIT) {
      throw new Error(
        `The PR changes ${pr.changed_files} files; GitHub lists at most ${FILE_LIST_LIMIT}`,
      )
    }
    const files = await paginate(fetchImpl, `${prUrl}/files?per_page=100`, token)
    const reviews = await paginate(fetchImpl, `${prUrl}/reviews?per_page=100`, token)
    if (files.length < pr.changed_files) {
      throw new Error(`Only ${files.length} of ${pr.changed_files} changed files could be listed`)
    }
    const problems = checkOwnership({
      codeowners: readFile(env.CODEOWNERS_PATH ?? '.github/CODEOWNERS'),
      changedFiles: files,
      author: pr.user.login,
      approvers: approversFromReviews(reviews, sha),
    })
    for (const problem of problems) say(problem)
    const ok = problems.length === 0
    if (ok) say('all ownership rules are met')
    await setStatus(
      ok ? 'success' : 'failure',
      ok ? 'Ownership rules are met' : summarize(problems),
    )
    return { state: ok ? 'success' : 'failure', problems }
  } catch (error) {
    say(`error: ${error instanceof Error ? error.message : error}`)
    if (!sha || statusFailed) throw error
    await setStatus('failure', 'Ownership check could not run. See the workflow log.')
    return { state: 'error', problems: [] }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runOwnershipCheck().then(
    (result) => process.exit(result.state === 'error' ? 1 : 0),
    (error) => {
      console.error(`ownership: ${safe(error instanceof Error ? error.message : error)}`)
      process.exit(1)
    },
  )
}
