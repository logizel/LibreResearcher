import type { Plugin } from 'vite'

const POLICY = {
  'default-src': "'none'",
  'script-src': "'self'",
  // Editors such as Tiptap add <style> elements at run time.
  'style-src': "'self' 'unsafe-inline'",
  'img-src': "'self' data: blob:",
  'font-src': "'self' data:",
  'worker-src': "'self'",
  'connect-src': "'self'",
  'base-uri': "'none'",
  'form-action': "'none'",
}

/** The dev server injects an inline script and talks to the page over a websocket. */
const DEV_POLICY = {
  ...POLICY,
  'script-src': "'self' 'unsafe-inline'",
  'connect-src': "'self' ws:",
}

/** Puts the Content-Security-Policy into index.html. */
export function contentSecurityPolicy(): Plugin {
  let dev = false
  return {
    name: 'libre:csp',
    configResolved(config) {
      dev = config.command === 'serve'
    },
    transformIndexHtml() {
      const policy = Object.entries(dev ? DEV_POLICY : POLICY)
        .map(([name, value]) => `${name} ${value}`)
        .join('; ')
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}
