import { describe, expect, it } from 'vitest'
import {
  approversFromReviews,
  checkOwnership,
  parseCodeowners,
  runOwnershipCheck,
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

/** A fake GitHub API: path -> list of pages (or a function / Error). */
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
    })
    const key = `${method} ${u.pathname}`
    const route = routes[key]
    if (!route) return new Response('not found', { status: 404 })
    if (route instanceof Error) throw route
    if (route.status) return new Response('boom', { status: route.status })
    if (route.post) return new Response('{}', { status: 201 })
    if (route.json) return new Response(JSON.stringify(route.json), { status: 200 })
    const pages = route.pages
    const page = Number(u.searchParams.get('page') ?? '1')
    const headers = new Headers()
    if (page < pages.length) {
      const next = new URL(u)
      next.searchParams.set('page', String(page + 1))
      headers.set('link', `<${next}>; rel="next", <${next}>; rel="last"`)
    }
    return new Response(JSON.stringify(pages[page - 1]), { status: 200, headers })
  }
  return { fetchImpl, calls }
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

function scenario({ files, reviews, pr, codeowners = CODEOWNERS }) {
  const api = fakeApi({
    'GET /repos/o/r/pulls/7': {
      json: pr ?? {
        head: { sha: 'h1' },
        user: { login: 'zed' },
        changed_files: files.flat().length,
      },
    },
    'GET /repos/o/r/pulls/7/files': { pages: files },
    'GET /repos/o/r/pulls/7/reviews': { pages: reviews },
    'POST /repos/o/r/statuses/h1': { post: true },
    'POST /repos/o/r/statuses/event-head': { post: true },
  })
  return { api, readFile: () => codeowners }
}

describe('runOwnershipCheck', () => {
  it('sets a passing `ownership` status on the head sha when rules are met', async () => {
    const { api, readFile } = scenario({
      files: [[{ filename: 'apps/desktop/a.ts', status: 'modified' }]],
      reviews: [[]],
      pr: { head: { sha: 'h1' }, user: { login: 'alice' }, changed_files: 1 },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile,
      log: () => {},
    })
    expect(result.state).toBe('success')
    const [post] = statusPost(api.calls)
    expect(post.path).toBe('/repos/o/r/statuses/h1')
    const body = JSON.parse(post.body)
    expect(body).toMatchObject({ state: 'success', context: 'ownership' })
    expect(body.target_url).toBe('https://github.test/o/r/actions/runs/42')
    expect(post.headers.Authorization).toBe('Bearer tok')
  })

  it('follows pagination for files and reviews', async () => {
    const { api, readFile } = scenario({
      files: [
        [{ filename: 'packages/contracts/a.ts', status: 'modified' }],
        [{ filename: 'packages/contracts/b.ts', status: 'modified' }],
      ],
      reviews: [
        [{ id: 1, user: { login: 'bob' }, state: 'APPROVED', commit_id: 'h1', submitted_at: 'a' }],
        [
          {
            id: 2,
            user: { login: 'carol' },
            state: 'APPROVED',
            commit_id: 'h1',
            submitted_at: 'b',
          },
        ],
      ],
      pr: { head: { sha: 'h1' }, user: { login: 'alice' }, changed_files: 2 },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile,
      log: () => {},
    })
    expect(result.state).toBe('success')
  })

  it('fails when an approval belongs to an older commit', async () => {
    const { api, readFile } = scenario({
      files: [[{ filename: 'packages/feature-ideas/a.ts', status: 'modified' }]],
      reviews: [
        [
          {
            id: 1,
            user: { login: 'carol' },
            state: 'APPROVED',
            commit_id: 'old',
            submitted_at: 'a',
          },
        ],
      ],
      pr: { head: { sha: 'h1' }, user: { login: 'bob' }, changed_files: 1 },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile,
      log: () => {},
    })
    expect(result.state).toBe('failure')
    const body = JSON.parse(statusPost(api.calls)[0].body)
    expect(body.state).toBe('failure')
    expect(body.description.length).toBeLessThanOrEqual(140)
    expect(body.description).toContain('@carol')
  })

  it('counts both paths of a renamed file', async () => {
    const { api, readFile } = scenario({
      files: [
        [
          {
            filename: 'misc/moved.ts',
            previous_filename: 'packages/contracts/old.ts',
            status: 'renamed',
          },
        ],
      ],
      reviews: [[]],
      pr: { head: { sha: 'h1' }, user: { login: 'alice' }, changed_files: 1 },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile,
      log: () => {},
    })
    expect(result.state).toBe('failure')
  })

  it('sets a failing status, never a passing one, when the API errors', async () => {
    const api = fakeApi({
      'GET /repos/o/r/pulls/7': {
        json: { head: { sha: 'h1' }, user: { login: 'alice' }, changed_files: 1 },
      },
      'GET /repos/o/r/pulls/7/files': { pages: [[{ filename: 'a.ts', status: 'added' }]] },
      'GET /repos/o/r/pulls/7/reviews': { status: 500 },
      'POST /repos/o/r/statuses/h1': { post: true },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile: () => CODEOWNERS,
      log: () => {},
    })
    expect(result.state).toBe('error')
    const posts = statusPost(api.calls)
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0].body).state).toBe('failure')
  })

  it('falls back to the event head sha for the failing status when the PR cannot be read', async () => {
    const api = fakeApi({
      'GET /repos/o/r/pulls/7': { status: 502 },
      'POST /repos/o/r/statuses/event-head': { post: true },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile: () => CODEOWNERS,
      log: () => {},
    })
    expect(result.state).toBe('error')
    const posts = statusPost(api.calls)
    expect(posts[0].path).toBe('/repos/o/r/statuses/event-head')
    expect(JSON.parse(posts[0].body).state).toBe('failure')
  })

  it('fails when the file list is shorter than the PR says (GitHub caps it)', async () => {
    const { api, readFile } = scenario({
      files: [[{ filename: 'pnpm-lock.yaml', status: 'modified' }]],
      reviews: [[]],
      pr: { head: { sha: 'h1' }, user: { login: 'alice' }, changed_files: 3001 },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile,
      log: () => {},
    })
    expect(result.state).toBe('error')
    expect(JSON.parse(statusPost(api.calls)[0].body).state).toBe('failure')
  })

  it('fails when CODEOWNERS cannot be read', async () => {
    const { api } = scenario({
      files: [[{ filename: 'a.ts', status: 'added' }]],
      reviews: [[]],
      pr: { head: { sha: 'h1' }, user: { login: 'alice' }, changed_files: 1 },
    })
    const result = await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile: () => {
        throw new Error('ENOENT')
      },
      log: () => {},
    })
    expect(result.state).toBe('error')
    expect(JSON.parse(statusPost(api.calls)[0].body).state).toBe('failure')
  })

  it('never logs raw control characters from file names', async () => {
    const lines = []
    const { api, readFile } = scenario({
      files: [[{ filename: 'packages/feature-ideas/a\n::error::pwned.ts', status: 'added' }]],
      reviews: [[]],
      pr: { head: { sha: 'h1' }, user: { login: 'bob' }, changed_files: 1 },
    })
    await runOwnershipCheck({
      env: ENV,
      fetchImpl: api.fetchImpl,
      readFile,
      log: (l) => lines.push(l),
    })
    for (const line of lines) {
      expect(line).not.toMatch(/[\r\n]/)
      expect(line.startsWith('::')).toBe(false)
    }
  })
})
