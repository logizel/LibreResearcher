import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APP_PAGE, createAppHandler } from '../src/main/appProtocol'

const tmpDirs: string[] = []
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    let attempts = 3
    while (attempts-- > 0) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
        break
      } catch {
        if (attempts === 0) {
          // On Windows, SQLite WAL file locks may persist briefly after close().
          // The directory will be cleaned up by the OS temp cleaner.
        }
      }
    }
  }
})

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'libre page ü-'))
  tmpDirs.push(root)
  const pages = path.join(root, 'renderer')
  fs.mkdirSync(path.join(pages, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(pages, 'index.html'), '<title>app</title>')
  for (const f of ['a.js', 'a.mjs', 'a.css', 'a.wasm', 'a b.svg', 'a.unknown']) {
    fs.writeFileSync(path.join(pages, 'assets', f), f)
  }
  fs.writeFileSync(path.join(root, 'private.txt'), 'private')
  fs.mkdirSync(path.join(root, 'renderer-2'))
  fs.writeFileSync(path.join(root, 'renderer-2', 'private.txt'), 'private')
  const handle = createAppHandler(pages)
  return {
    root,
    pages,
    get: (url: string, init?: RequestInit) => handle(new Request(url, init)),
  }
}

describe('the app protocol', () => {
  it('serves the page and its files with the right type', async () => {
    const { get } = setup()
    const page = await get(APP_PAGE)
    expect(page.status).toBe(200)
    expect(await page.text()).toBe('<title>app</title>')
    const type = async (file: string) =>
      (await get(`app://libre/assets/${file}`)).headers.get('content-type')
    expect(await type('a.js')).toMatch(/javascript/)
    expect(await type('a.mjs')).toMatch(/javascript/)
    expect(await type('a.css')).toMatch(/text\/css/)
    expect(await type('a.wasm')).toBe('application/wasm')
    expect(await type('a%20b.svg')).toBe('image/svg+xml')
    expect(await type('a.unknown')).toBe('application/octet-stream')
    expect((await get(APP_PAGE)).headers.get('x-content-type-options')).toBe('nosniff')
  })

  it.each([
    'app://libre/../private.txt',
    'app://libre/%2e%2e/private.txt',
    'app://libre/..%2fprivate.txt',
    'app://libre/..%5cprivate.txt',
    'app://libre/assets/..%2f..%2fprivate.txt',
    'app://libre/../renderer-2/private.txt',
    'app://libre/..%2frenderer-2%2fprivate.txt',
    'app://libre//etc/hostname',
    'app://libre/%2fetc%2fhostname',
    'app://libre/a%00.js',
    'app://libre/%E0%A4%A',
    'app://libre/',
    'app://libre/assets',
    'app://libre/none.js',
    'app://other/index.html',
  ])('answers 404 to %s', async (url) => {
    const { get } = setup()
    const reply = await get(url)
    expect(reply.status).toBe(404)
    expect(await reply.text()).not.toContain('private')
  })

  it('does not follow a link out of the folder', async () => {
    const { get, root, pages } = setup()
    fs.symlinkSync(path.join(root, 'private.txt'), path.join(pages, 'link.txt'))
    expect((await get('app://libre/link.txt')).status).toBe(404)
  })

  it('only answers GET', async () => {
    const { get } = setup()
    expect((await get(APP_PAGE, { method: 'POST', body: 'x' })).status).toBe(405)
  })
})
