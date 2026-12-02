import fs from 'node:fs/promises'
import path from 'node:path'

// The window gets its page from `app://libre/`, not from a `file:` address. A page loaded from a file
// could read other files on the computer. This one can only get the app's own page files.

export const APP_SCHEME = 'app'
const HOST = 'libre'
export const APP_PAGE = `${APP_SCHEME}://${HOST}/index.html`

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

const answer = (status: number) =>
  new Response(null, { status, headers: { 'x-content-type-options': 'nosniff' } })

/** The file a request names, or null if it is not a file inside `pagesDir`. */
async function findFile(pagesDir: string, url: URL): Promise<string | null> {
  let name: string
  try {
    name = decodeURIComponent(url.pathname).slice(1)
  } catch {
    return null
  }
  if (name === '' || /[\\:\0]/.test(name) || path.isAbsolute(name)) return null
  if (name.split('/').includes('..')) return null
  try {
    const root = await fs.realpath(pagesDir)
    const file = await fs.realpath(path.join(root, name))
    if (!file.startsWith(root + path.sep)) return null
    return (await fs.stat(file)).isFile() ? file : null
  } catch {
    return null
  }
}

/** Answers requests for `app://libre/...` with the files in `pagesDir`, and nothing else. */
export function createAppHandler(pagesDir: string): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== 'GET') return answer(405)
    const url = new URL(request.url)
    const file = url.host === HOST ? await findFile(pagesDir, url) : null
    if (file === null) return answer(404)
    return new Response(await fs.readFile(file), {
      headers: {
        'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'x-content-type-options': 'nosniff',
      },
    })
  }
}
