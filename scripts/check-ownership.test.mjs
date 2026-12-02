import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  approversFromReviews,
  checkOwnership,
  parseCodeowners,
  runOwnershipCheck,
  STATUS_CONTEXT,
} from './check-ownership.mjs'

const CODEOWNERS = `
# Whole repo
*                                   @alice
/packages/contracts/                @alice @bob @carol
/packages/feature-literature/       @bob
/packages/feature-ideas/            @carol
/packages/feature-writing/          @carol
/apps/                              @alice
/packages/core/                     @alice
/.github/                           @alice
/docs/plan/p2-literature.md         @bob   # inline comment
/pnpm-lock.yaml
`

const check = (over) =>
  checkOwnership({
    codeowners: CODEOWNERS,
    changedFiles: [],
    author: 'alice',
    approvers: [],
    ...over,
  })

describe('parseCodeowners', () => {
  it('skips comments and blank lines and strips inline comments', () => {
    const rules = parseCodeowners('# c\n\n/docs/a.md @bob # why\n')
    expect(rules).toHaveLength(1)
    expect(rules[0].owners).toEqual(['@bob'])
  })
})

describe('checkOwnership: matching', () => {
  it('uses the last matching line', () => {
    // `*` says alice, `/packages/feature-literature/` says bob. Alice is not bob, so bob must approve.
    const out = check({
      changedFiles: ['packages/feature-literature/src/a.ts'],
      author: 'carol',
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('packages/feature-literature/src/a.ts')
    expect(out[0]).toContain('@bob')
    expect(out[0]).not.toContain('@alice')
  })

  it('treats a directory pattern as the directory only, not a sibling with the same prefix', () => {
    const out = check({
      changedFiles: ['packages/feature-literature-extra/a.ts'],
      author: 'carol',
    })
    expect(out[0]).toContain('@alice') // falls through to `*`
    expect(out[0]).not.toContain('@bob')
  })

  it('lets a final line with no owner clear ownership', () => {
    expect(check({ changedFiles: ['pnpm-lock.yaml'], author: 'bob', approvers: [] })).toEqual([])
  })

  it('matches an exact file pattern', () => {
    const out = check({ changedFiles: ['docs/plan/p2-literature.md'], author: 'carol' })
    expect(out[0]).toContain('@bob')
    expect(check({ changedFiles: ['docs/plan/p2-literature.md'], author: 'bob' })).toEqual([])
  })

  it('treats files with no matching line as unowned', () => {
    expect(
      checkOwnership({
        codeowners: '/apps/ @alice\n',
        changedFiles: ['README.md'],
        author: 'zed',
        approvers: [],
      }),
    ).toEqual([])
  })

  it('supports unanchored and glob patterns', () => {
    const base = { author: 'zed', approvers: [] }
    const codeowners = '*.md @bob\n/src/**/gen.ts @alice\n'
    expect(checkOwnership({ ...base, codeowners, changedFiles: ['deep/dir/x.md'] })[0]).toContain(
      '@bob',
    )
    expect(checkOwnership({ ...base, codeowners, changedFiles: ['src/a/b/gen.ts'] })[0]).toContain(
      '@alice',
    )
    expect(checkOwnership({ ...base, codeowners, changedFiles: ['src/a/b/other.ts'] })).toEqual([])
  })
})

describe('checkOwnership: unusual characters in file names', () => {
  it.each([
    ['a newline in the file name', 'packages/contracts/new\nline.ts'],
    ['a newline in a directory name', 'packages/contracts/we\nird/x.ts'],
    ['U+2028 in the file name', 'packages/contracts/a\u2028b.ts'],
    ['U+2029 in a directory name', 'packages/contracts/a\u2029b/x.ts'],
    ['a carriage return', 'packages/contracts/a\rb.ts'],
  ])('still applies the contracts rule with %s', (_name, path) => {
    const out = check({ changedFiles: [path], author: 'alice', approvers: [] })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('@bob')
    expect(out[0]).not.toMatch(/[\r\n\u2028\u2029]/)
  })

  it('applies unanchored and glob patterns to names with line breaks', () => {
    const base = { author: 'zed', approvers: [] }
    const md = checkOwnership({
      ...base,
      codeowners: '*.md @bob\n',
      changedFiles: ['a\nb/x\u2028y.md'],
    })
    expect(md).toHaveLength(1)
    const deep = checkOwnership({
      ...base,
      codeowners: '/src/**/gen.ts @alice\n',
      changedFiles: ['src/a\nb/c\u2028d/gen.ts'],
    })
    expect(deep).toHaveLength(1)
  })

  it('does not treat backslashes as separators', () => {
    // Under `*` (alice) only: a literal backslash name is not inside packages/contracts/.
    expect(check({ changedFiles: ['packages\\contracts\\a.ts'], author: 'alice' })).toEqual([])
  })
})

describe('checkOwnership: a file or symlink where a directory is owned', () => {
  it.each([
    ['a file named exactly packages/contracts', 'packages/contracts'],
    ['a symlink replaced by a rename', { filename: 'x', previous_filename: 'packages/contracts' }],
  ])('applies the three-owner rule to %s', (_name, change) => {
    const out = check({ changedFiles: [change], author: 'alice', approvers: ['bob'] })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('packages/contracts')
    expect(out[0]).toContain('@carol')
    expect(out[0]).not.toContain('@bob')
    expect(check({ changedFiles: [change], author: 'alice', approvers: ['bob', 'carol'] })).toEqual(
      [],
    )
  })

  it('uses the directory owners for a bare name that a directory pattern covers', () => {
    const out = check({ changedFiles: ['packages/feature-ideas'], author: 'bob' })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('@carol')
  })
})

describe('checkOwnership: wildcard directories', () => {
  it('does not let `docs/*` reach into subfolders, as on GitHub', () => {
    const base = { codeowners: '/docs/* @bob\n', author: 'zed', approvers: [] }
    expect(checkOwnership({ ...base, changedFiles: ['docs/a.md'] })).toHaveLength(1)
    expect(checkOwnership({ ...base, changedFiles: ['docs/sub/a.md'] })).toEqual([])
  })
})

describe('checkOwnership: approval rules', () => {
  it('accepts a PR whose author owns every file', () => {
    expect(check({ changedFiles: ['apps/desktop/src/a.ts', 'packages/core/x.ts'] })).toEqual([])
  })

  it('needs one owner approval when the author is not an owner', () => {
    const files = ['packages/feature-ideas/a.ts']
    const out = check({ changedFiles: files, author: 'bob' })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('packages/feature-ideas/a.ts')
    expect(out[0]).toContain('@carol')
    expect(check({ changedFiles: files, author: 'bob', approvers: ['carol'] })).toEqual([])
  })

  it('does not accept an approval from a non-owner', () => {
    const out = check({
      changedFiles: ['packages/feature-ideas/a.ts'],
      author: 'bob',
      approvers: ['alice'],
    })
    expect(out).toHaveLength(1)
  })

  it('requires every other owner for contracts', () => {
    const files = ['packages/contracts/src/index.ts']
    const none = check({ changedFiles: files, author: 'alice', approvers: [] })
    expect(none).toHaveLength(1)
    expect(none[0]).toContain('packages/contracts/src/index.ts')
    expect(none[0]).toContain('@bob')
    expect(none[0]).toContain('@carol')
    expect(none[0]).not.toContain('@alice')

    const partial = check({ changedFiles: files, author: 'alice', approvers: ['bob'] })
    expect(partial).toHaveLength(1)
    expect(partial[0]).toContain('@carol')
    expect(partial[0]).not.toContain('@bob')

    expect(check({ changedFiles: files, author: 'alice', approvers: ['bob', 'carol'] })).toEqual([])
  })

  it('still requires the others when the contracts author is a different owner', () => {
    const files = ['packages/contracts/src/index.ts']
    const out = check({ changedFiles: files, author: 'carol', approvers: ['bob'] })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('@alice')
  })

  it('does not let a non-owner author skip contracts approvals', () => {
    const out = check({
      changedFiles: ['packages/contracts/src/index.ts'],
      author: 'zed',
      approvers: ['alice'],
    })
    expect(out[0]).toContain('@bob')
    expect(out[0]).toContain('@carol')
  })

  it('ignores an approval attributed to the author', () => {
    const out = check({
      changedFiles: ['packages/contracts/src/index.ts'],
      author: 'alice',
      approvers: ['alice', 'bob'],
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('@carol')
  })

  it('reports each file that is missing approval', () => {
    const out = check({
      changedFiles: ['packages/feature-ideas/a.ts', 'packages/feature-literature/b.ts'],
      author: 'zed',
    })
    expect(out).toHaveLength(2)
  })
})

describe('checkOwnership: logins and renames', () => {
  it('compares logins case-insensitively', () => {
    expect(check({ changedFiles: ['apps/desktop/a.ts'], author: 'ALICE' })).toEqual([])
    expect(
      check({
        changedFiles: ['packages/contracts/a.ts'],
        author: 'ALICE',
        approvers: ['Bob', 'CAROL'],
      }),
    ).toEqual([])
  })

  it('counts a rename under its old path as well as its new one', () => {
    const out = check({
      changedFiles: [
        { filename: 'misc/moved.ts', previous_filename: 'packages/contracts/src/old.ts' },
      ],
      author: 'alice',
      approvers: [],
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('packages/contracts/src/old.ts')
  })

  it('checks the new path of a rename too', () => {
    const out = check({
      changedFiles: [
        { filename: 'packages/feature-ideas/new.ts', previous_filename: 'misc/old.ts' },
      ],
      author: 'bob',
    })
    expect(out.join('\n')).toContain('packages/feature-ideas/new.ts')
  })

  it('accepts plain string paths and tolerates a leading ./ or /', () => {
    const out = check({ changedFiles: ['./packages/contracts/a.ts'], author: 'alice' })
    expect(out).toHaveLength(1)
  })
})

describe('checkOwnership: unusable owners', () => {
  it('gives one clear message for placeholder owners', () => {
    const out = checkOwnership({
      codeowners: '* @P1-handle\n/packages/contracts/ @P1-handle @P2-handle @P3-handle\n',
      changedFiles: ['packages/contracts/a.ts', 'x.ts', 'y.ts'],
      author: 'someone',
      approvers: ['someone-else'],
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('CODEOWNERS')
    expect(out[0]).toContain('@P1-handle')
    expect(out[0]).toContain('@P2-handle')
    expect(out[0]).toMatch(/replace|fill/i)
  })

  it('does not complain about placeholders when no changed file is owned by them', () => {
    expect(
      checkOwnership({
        codeowners: '* @P1-handle\n/pnpm-lock.yaml\n',
        changedFiles: ['pnpm-lock.yaml'],
        author: 'someone',
        approvers: [],
      }),
    ).toEqual([])
  })

  it('fails closed on team or email owners it cannot resolve', () => {
    const out = checkOwnership({
      codeowners: '* @org/team\n',
      changedFiles: ['a.ts'],
      author: 'someone',
      approvers: ['x'],
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('@org/team')
  })
})

const review = (login, state, commit, at, id) => ({
  id,
  user: { login },
  state,
  commit_id: commit,
  submitted_at: at,
})

describe('approversFromReviews', () => {
  const HEAD = 'head1'

  it('counts an approval of the current head commit', () => {
    expect(
      approversFromReviews([review('bob', 'APPROVED', HEAD, '2026-01-01T00:00:00Z', 1)], HEAD),
    ).toEqual(['bob'])
  })

  it('does not count an approval of an older commit', () => {
    expect(
      approversFromReviews([review('bob', 'APPROVED', 'old', '2026-01-01T00:00:00Z', 1)], HEAD),
    ).toEqual([])
  })

  it('lets the latest decisive review win', () => {
    const later = [
      review('bob', 'APPROVED', HEAD, '2026-01-01T00:00:00Z', 1),
      review('bob', 'CHANGES_REQUESTED', HEAD, '2026-01-02T00:00:00Z', 2),
    ]
    expect(approversFromReviews(later, HEAD)).toEqual([])
    const reversed = [
      review('bob', 'CHANGES_REQUESTED', HEAD, '2026-01-01T00:00:00Z', 1),
      review('bob', 'APPROVED', HEAD, '2026-01-02T00:00:00Z', 2),
    ]
    expect(approversFromReviews(reversed, HEAD)).toEqual(['bob'])
  })

  it('orders by time, not by position in the list', () => {
    const shuffled = [
      review('bob', 'CHANGES_REQUESTED', HEAD, '2026-01-02T00:00:00Z', 2),
      review('bob', 'APPROVED', HEAD, '2026-01-01T00:00:00Z', 1),
    ]
    expect(approversFromReviews(shuffled, HEAD)).toEqual([])
  })

  it('ignores comments and pending reviews', () => {
    const reviews = [
      review('bob', 'APPROVED', HEAD, '2026-01-01T00:00:00Z', 1),
      review('bob', 'COMMENTED', HEAD, '2026-01-02T00:00:00Z', 2),
      review('bob', 'PENDING', HEAD, '2026-01-03T00:00:00Z', 3),
    ]
    expect(approversFromReviews(reviews, HEAD)).toEqual(['bob'])
  })

  it('treats a dismissed review as no approval', () => {
    const reviews = [review('bob', 'DISMISSED', HEAD, '2026-01-02T00:00:00Z', 2)]
    expect(approversFromReviews(reviews, HEAD)).toEqual([])
    const afterApproval = [
      review('bob', 'APPROVED', HEAD, '2026-01-01T00:00:00Z', 1),
      review('bob', 'DISMISSED', HEAD, '2026-01-02T00:00:00Z', 2),
    ]
    expect(approversFromReviews(afterApproval, HEAD)).toEqual([])
  })

  it('merges logins that differ only in case and skips deleted users', () => {
    const reviews = [
      review('Bob', 'CHANGES_REQUESTED', HEAD, '2026-01-01T00:00:00Z', 1),
      review('bob', 'APPROVED', HEAD, '2026-01-02T00:00:00Z', 2),
      {
        id: 3,
        user: null,
        state: 'APPROVED',
        commit_id: HEAD,
        submitted_at: '2026-01-03T00:00:00Z',
      },
    ]
    expect(approversFromReviews(reviews, HEAD).map((l) => l.toLowerCase())).toEqual(['bob'])
  })
})

/** A fake GitHub API. Routes: `pages` (paginated list), `json`, `post`, `status` (error) or an Error. */
function fakeApi(routes) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    const method = init.method ?? 'GET'
    calls.push({
      method,
      path: u.pathname,
      search: u.search,
      body: init.body,
      headers: init.headers,
      signal: init.signal,
    })
    const route = routes[`${method} ${u.pathname}`]
    if (!route) return new Response('not found', { status: 404 })
    if (route instanceof Error) throw route
    if (route.statuses) {
      const attempts = calls.filter((c) => c.method === method && c.path === u.pathname).length
      const code = route.statuses[Math.min(attempts, route.statuses.length) - 1]
      return new Response('{}', { status: code })
    }
    if (route.status) return new Response('boom', { status: route.status })
    if (route.post) return new Response('{}', { status: 201 })
    if (route.json) return new Response(JSON.stringify(route.json), { status: 200 })
    const page = Number(u.searchParams.get('page') ?? '1')
    const headers = new Headers()
    const next = route.nextUrl?.(u, page) ?? defaultNext(u, page, route.pages.length)
    if (next) headers.set('link', `<${next}>; rel="next", <${next}>; rel="last"`)
    return new Response(JSON.stringify(route.pages[page - 1] ?? []), { status: 200, headers })
  }
  return { fetchImpl, calls }
}

function defaultNext(u, page, total) {
  if (page >= total) return undefined
  const next = new URL(u)
  next.searchParams.set('page', String(page + 1))
  return next.href
}

const ENV = {
  GITHUB_TOKEN: 'tok',
  GITHUB_REPOSITORY: 'o/r',
  GITHUB_API_URL: 'https://api.test',
  GITHUB_SERVER_URL: 'https://github.test',
  GITHUB_RUN_ID: '42',
  PR_NUMBER: '7',
  EVENT_HEAD_SHA: 'event-head',
}

const statusPost = (calls) => calls.filter((c) => c.method === 'POST')
const statusBody = (calls, n = 0) => JSON.parse(statusPost(calls)[n].body)

const approval = (login, commit, at, id) => ({
  id,
  user: { login },
  state: 'APPROVED',
  commit_id: commit,
  submitted_at: at,
})

function scenario({
  files = [[]],
  reviews = [[]],
  pr = {},
  repo = {},
  routes = {},
  codeowners = CODEOWNERS,
}) {
  const api = fakeApi({
    'GET /repos/o/r': { json: { default_branch: 'main', ...repo } },
    'GET /repos/o/r/pulls/7': {
      json: {
        head: { sha: 'h1' },
        base: { ref: 'main' },
        user: { login: 'zed' },
        changed_files: files.flat().length,
        ...pr,
      },
    },
    'GET /repos/o/r/pulls/7/files': { pages: files },
    'GET /repos/o/r/pulls/7/reviews': { pages: reviews },
    'POST /repos/o/r/statuses/h1': { post: true },
    'POST /repos/o/r/statuses/event-head': { post: true },
    ...routes,
  })
  const go = (over = {}) =>
    runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile: () => codeowners,
      log: () => {},
      sleep: async () => {},
      ...over,
    })
  return { api, go }
}

const file = (filename, extra = {}) => ({ filename, status: 'modified', ...extra })

describe('runOwnershipCheck: result', () => {
  it('sets a passing `ownership` status on the head sha when rules are met', async () => {
    const s = scenario({
      files: [[file('apps/desktop/a.ts')]],
      pr: { user: { login: 'alice' } },
    })
    const result = await s.go()
    expect(result.state).toBe('success')
    const post = statusPost(s.api.calls)[0]
    expect(post.path).toBe('/repos/o/r/statuses/h1')
    expect(statusBody(s.api.calls)).toMatchObject({
      state: 'success',
      context: 'ownership',
      target_url: 'https://github.test/o/r/actions/runs/42',
    })
    expect(post.headers.Authorization).toBe('Bearer tok')
  })

  it('follows pagination for files and reviews', async () => {
    const s = scenario({
      files: [[file('packages/contracts/a.ts')], [file('packages/contracts/b.ts')]],
      reviews: [
        [approval('bob', 'h1', '2026-03-01T10:00:00Z', 1)],
        [approval('carol', 'h1', '2026-03-01T11:00:00Z', 2)],
      ],
      pr: { user: { login: 'alice' } },
    })
    expect((await s.go()).state).toBe('success')
  })

  it('fails when an approval belongs to an older commit', async () => {
    const s = scenario({
      files: [[file('packages/feature-ideas/a.ts')]],
      reviews: [[approval('carol', 'old', '2026-03-01T10:00:00Z', 1)]],
      pr: { user: { login: 'bob' } },
    })
    expect((await s.go()).state).toBe('failure')
    const body = statusBody(s.api.calls)
    expect(body.state).toBe('failure')
    expect(body.description.length).toBeLessThanOrEqual(140)
    expect(body.description).toContain('@carol')
  })

  it('counts both paths of a renamed file', async () => {
    const s = scenario({
      files: [
        [
          file('misc/moved.ts', {
            previous_filename: 'packages/contracts/old.ts',
            status: 'renamed',
          }),
        ],
      ],
      pr: { user: { login: 'alice' } },
    })
    expect((await s.go()).state).toBe('failure')
  })

  it('never logs raw control characters from file names', async () => {
    const lines = []
    const s = scenario({
      files: [[file('packages/feature-ideas/a\n::error::pwned.ts', { status: 'added' })]],
      pr: { user: { login: 'bob' } },
    })
    await s.go({ log: (l) => lines.push(l) })
    for (const line of lines) {
      expect([...line].some((ch) => '\r\n\u2028\u2029'.includes(ch))).toBe(false)
      expect(line.startsWith('::')).toBe(false)
    }
  })

  it('passes an abort signal on every request', async () => {
    const s = scenario({ files: [[file('pnpm-lock.yaml')]] })
    await s.go()
    expect(s.api.calls.length).toBeGreaterThan(3)
    for (const call of s.api.calls) expect(call.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('runOwnershipCheck: base branch', () => {
  it('reads the default branch from the API and passes for a PR into it', async () => {
    const s = scenario({
      files: [[file('pnpm-lock.yaml')]],
      repo: { default_branch: 'trunk' },
      pr: { base: { ref: 'trunk' } },
    })
    expect((await s.go()).state).toBe('success')
  })

  it('never passes a PR whose base is not the default branch', async () => {
    const s = scenario({
      files: [[file('pnpm-lock.yaml')]],
      pr: { base: { ref: 'side-branch' } },
    })
    const result = await s.go()
    expect(result.state).toBe('failure')
    const body = statusBody(s.api.calls)
    expect(body.state).toBe('failure')
    expect(body.description).toContain('main')
    expect(body.description).toContain('side-branch')
  })

  it('fails when the base or the default branch is missing from the API reply', async () => {
    const noBase = scenario({ files: [[file('pnpm-lock.yaml')]], pr: { base: undefined } })
    expect((await noBase.go()).state).toBe('error')
    expect(statusBody(noBase.api.calls).state).toBe('failure')
    const noDefault = scenario({
      files: [[file('pnpm-lock.yaml')]],
      repo: { default_branch: undefined },
    })
    expect((await noDefault.go()).state).toBe('error')
    expect(statusBody(noDefault.api.calls).state).toBe('failure')
  })
})

describe('runOwnershipCheck: fails closed', () => {
  const failing = (s, result) => {
    expect(result.state).toBe('error')
    const posts = statusPost(s.api.calls)
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0].body).state).toBe('failure')
  }

  it('sets a failing status when the API errors', async () => {
    const s = scenario({
      files: [[file('a.ts')]],
      routes: { 'GET /repos/o/r/pulls/7/reviews': { status: 500 } },
    })
    failing(s, await s.go())
  })

  it('falls back to the event head sha when the PR cannot be read', async () => {
    const s = scenario({ routes: { 'GET /repos/o/r/pulls/7': { status: 502 } } })
    failing(s, await s.go())
    expect(statusPost(s.api.calls)[0].path).toBe('/repos/o/r/statuses/event-head')
  })

  it('fails when CODEOWNERS cannot be read', async () => {
    const s = scenario({ files: [[file('a.ts')]] })
    failing(
      s,
      await s.go({
        readFile: () => {
          throw new Error('ENOENT')
        },
      }),
    )
  })

  it.each([
    ['missing', undefined],
    ['a string', '1'],
    ['fractional', 0.5],
    ['negative', -1],
  ])('fails when changed_files is %s', async (_name, value) => {
    // One file is listed, so the "fewer files than reported" rule cannot be what fails this.
    const s = scenario({ files: [[file('pnpm-lock.yaml')]], pr: { changed_files: value } })
    failing(s, await s.go())
  })

  // The lists are complete, so only the 3000-file limit itself can stop these. Without it the PR
  // (all owned by the author) would pass.
  const pagesOf = (count) =>
    Array.from({ length: Math.ceil(count / 100) }, (_, page) =>
      Array.from({ length: Math.min(100, count - page * 100) }, (_, i) =>
        file(`pnpm-lock-${page}-${i}.yaml`),
      ),
    )

  it.each([3000, 4200])('fails at %s changed files even when all of them are listed', async (n) => {
    const s = scenario({ files: pagesOf(n), pr: { user: { login: 'alice' } } })
    failing(s, await s.go())
  })

  it('still passes just under the limit', async () => {
    const s = scenario({ files: pagesOf(2999), pr: { user: { login: 'alice' } } })
    expect((await s.go()).state).toBe('success')
  })

  it('fails when fewer files could be listed than the PR reports', async () => {
    const s = scenario({ files: [[file('pnpm-lock.yaml')]], pr: { changed_files: 2 } })
    failing(s, await s.go())
  })

  it.each(['files', 'reviews'])(
    'fails when the %s page link points to another origin',
    async (kind) => {
      const route = {
        pages: [
          [
            kind === 'files'
              ? file('pnpm-lock.yaml')
              : approval('bob', 'h1', '2026-03-01T10:00:00Z', 1),
          ],
          [],
        ],
        nextUrl: () => 'https://evil.test/repos/o/r/pulls/7/page2',
      }
      const s = scenario({
        files: [[file('pnpm-lock.yaml')]],
        routes: { [`GET /repos/o/r/pulls/7/${kind}`]: route },
      })
      failing(s, await s.go())
      expect(s.api.calls.some((c) => c.path.includes('page2'))).toBe(false)
    },
  )

  it.each(['files', 'reviews'])('fails when the %s list never ends (page limit)', async (kind) => {
    const route = {
      pages: Array.from({ length: 500 }, () => []),
    }
    const s = scenario({
      files: [[file('pnpm-lock.yaml')]],
      pr: { changed_files: 0 },
      routes: { [`GET /repos/o/r/pulls/7/${kind}`]: route },
    })
    failing(s, await s.go())
  })

  it('does not turn backslashes in file names into slashes', async () => {
    const s = scenario({
      files: [[file('packages\\contracts\\a.ts')]],
      pr: { user: { login: 'alice' } },
    })
    // A literal backslash name is not under packages/contracts/; only `*` (alice) owns it.
    expect((await s.go()).state).toBe('success')
  })
})

describe('runOwnershipCheck: status POST', () => {
  it('retries a failing status POST and succeeds on a later attempt', async () => {
    const s = scenario({
      files: [[file('pnpm-lock.yaml')]],
      routes: { 'POST /repos/o/r/statuses/h1': { statuses: [500, 502, 201] } },
    })
    const sleeps = []
    const result = await s.go({ sleep: async (ms) => sleeps.push(ms) })
    expect(result.state).toBe('success')
    expect(statusPost(s.api.calls)).toHaveLength(3)
    expect(sleeps).toHaveLength(2)
  })

  it('throws after the retries when the status can never be set', async () => {
    const s = scenario({
      files: [[file('pnpm-lock.yaml')]],
      routes: { 'POST /repos/o/r/statuses/h1': { status: 500 } },
    })
    await expect(s.go()).rejects.toThrow(/status/i)
    const attempts = statusPost(s.api.calls).length
    expect(attempts).toBeGreaterThan(1)
    expect(attempts).toBeLessThanOrEqual(5)
  })

  it('throws after the retries when even the failing status cannot be set', async () => {
    const s = scenario({
      files: [[file('a.ts')]],
      routes: {
        'GET /repos/o/r/pulls/7/reviews': { status: 500 },
        'POST /repos/o/r/statuses/h1': { status: 500 },
      },
    })
    await expect(s.go()).rejects.toThrow()
    expect(statusPost(s.api.calls).length).toBeGreaterThan(1)
  })

  it('retries when the POST itself throws a network error', async () => {
    const s = scenario({
      files: [[file('pnpm-lock.yaml')]],
      routes: { 'POST /repos/o/r/statuses/h1': new Error('socket hang up') },
    })
    await expect(s.go()).rejects.toThrow('socket hang up')
    expect(statusPost(s.api.calls).length).toBeGreaterThan(1)
  })
})

describe('workflow names', () => {
  const dir = new URL('../.github/workflows/', import.meta.url)
  const unquote = (text) => text.replace(/^(['"])(.*)\1$/, '$2')

  /** Job ids and job names of a workflow file, read without a YAML parser. */
  function jobLabels(text) {
    const labels = []
    let inJobs = false
    for (const line of text.split('\n')) {
      if (/^jobs:\s*$/.test(line)) inJobs = true
      else if (/^\S/.test(line)) inJobs = false
      else if (inJobs) {
        const id = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)
        const name = /^ {4}name:\s*(.+?)\s*$/.exec(line)
        if (id) labels.push(id[1])
        if (name) labels.push(unquote(name[1]))
      }
    }
    return labels
  }

  const workflows = readdirSync(dir).filter((f) => f.endsWith('.yml'))

  it('finds the workflows and reads their job labels', () => {
    expect(workflows).toEqual(expect.arrayContaining(['ci.yml', 'release.yml', 'ownership.yml']))
    expect(jobLabels(readFileSync(new URL('ownership.yml', dir), 'utf8')).length).toBeGreaterThan(1)
  })

  it.each(workflows)('%s has no job whose id or name is the status context', (name) => {
    const labels = jobLabels(readFileSync(new URL(name, dir), 'utf8')).map((l) => l.toLowerCase())
    // A job with this name would make GitHub show a check next to the status of the same name
    // (a skipped job counts as a pass, and a red one cannot be cleared by the commit status).
    expect(labels).not.toContain(STATUS_CONTEXT.toLowerCase())
  })

  it('has the ownership workflow set the same status context the script uses', () => {
    const text = readFileSync(new URL('ownership.yml', dir), 'utf8')
    expect(text.match(/context=(\S+)/g)).toEqual([
      `context=${STATUS_CONTEXT}`,
      `context=${STATUS_CONTEXT}`,
    ])
  })
})
