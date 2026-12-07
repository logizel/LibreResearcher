const REDACTED = '[redacted]'

/** Shorter keys are often plain words, such as the `none` people enter for a local server. */
const LONG_KEY = 8

/** Code reads these to handle an error, so a short key that is also a plain word stays in them. */
const ONLY_LONG_KEYS = new Set<PropertyKey>(['name', 'type', 'code'])

export interface KeyRedactor {
  /** Redacts this key from now on. Keys are never forgotten, so replaced keys stay redacted. */
  add(key: string): void
  /**
   * Removes keys from error text. A key of 8 characters or more is removed anywhere. A shorter one
   * only where it stands alone, so it cannot eat into other words.
   */
  redact(text: string): string
  /**
   * Removes keys from the text inside an error. Property names stay, and `name`, `type` and `code`
   * lose only keys of 8 characters or more. Errors are cleaned in place, so they keep their identity and class; other objects
   * are copied, and only if there is a key in them.
   */
  redactValue(value: unknown): unknown
}

/**
 * A key a provider masked itself, such as OpenAI's "sk-ab*****************wxyz" in "Incorrect API
 * key provided". Its visible ends still identify the key, so it goes too, known key or not.
 */
const MASKED_KEY = /[\p{L}\p{N}_-]{0,12}[*•]{6,}[\p{L}\p{N}_-]{0,12}/gu

const escapeForRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')

/** Not next to a letter, digit, `_` or `-`, and not one side of a dotted name like `a.test`. */
const standingAlone = (pattern: string) =>
  `(?<![\\p{L}\\p{N}_-]|[\\p{L}\\p{N}]\\.)${pattern}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`

/** An error's own properties, plus the text it may inherit. */
const errorKeys = (error: Error) =>
  new Set<PropertyKey>([...Reflect.ownKeys(error), 'message', 'stack'])

/** Finds API keys in text, also URL-encoded or as they look inside JSON. */
export function createKeyRedactor(): KeyRedactor {
  /** Search pattern by the text it finds. */
  const patterns = new Map<string, string>()
  const longForms = new Set<string>()
  let search: RegExp | null = null
  /** The same, for long keys only. */
  let searchLong: RegExp | null = null

  const redact = (text: string) =>
    (search ? text.replace(search, REDACTED) : text).replace(MASKED_KEY, REDACTED)
  const redactLong = (text: string) => (searchLong ? text.replace(searchLong, REDACTED) : text)
  /** The text of a property, if it is one in which only long keys are removed. */
  const limitedText = (name: PropertyKey, value: unknown) =>
    ONLY_LONG_KEYS.has(name) && typeof value === 'string' ? value : null
  const bytesAsText = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')

  function hasKey(value: unknown, seen: Set<object>): boolean {
    if (typeof value === 'string') return redact(value) !== value
    if (typeof value !== 'object' || value === null || seen.has(value)) return false
    seen.add(value)
    const any = (values: Iterable<unknown>) => [...values].some((v) => hasKey(v, seen))

    if (value instanceof URL) return hasKey(value.href, seen)
    if (value instanceof Headers) return any(value.values())
    if (value instanceof Uint8Array) return hasKey(bytesAsText(value), seen)
    if (value instanceof Map) return any(value.keys()) || any(value.values())
    if (value instanceof Set || Array.isArray(value)) return any(value)
    const names = value instanceof Error ? errorKeys(value) : Object.keys(value)
    return [...names].some((name) => {
      const v: unknown = Reflect.get(value, name)
      const limited = limitedText(name, v)
      return limited === null ? hasKey(v, seen) : redactLong(limited) !== limited
    })
  }

  function clean(value: unknown, seen: Map<object, unknown>): unknown {
    if (typeof value === 'string') return redact(value)
    if (typeof value !== 'object' || value === null) return value
    if (seen.has(value)) return seen.get(value)
    if (!hasKey(value, new Set())) return value

    if (value instanceof Error) return cleanError(value, seen)
    if (value instanceof URL) return redact(value.href)
    if (value instanceof Headers) {
      return new Headers([...value].map(([k, v]): [string, string] => [k, redact(v)]))
    }
    if (value instanceof Uint8Array) {
      return new Uint8Array(Buffer.from(redact(bytesAsText(value)), 'latin1'))
    }
    if (value instanceof Map) {
      const copy = new Map()
      seen.set(value, copy)
      for (const [k, v] of value) copy.set(clean(k, seen), clean(v, seen))
      return copy
    }
    if (value instanceof Set) {
      const copy = new Set()
      seen.set(value, copy)
      for (const v of value) copy.add(clean(v, seen))
      return copy
    }
    if (Array.isArray(value)) {
      const copy: unknown[] = []
      seen.set(value, copy)
      for (const v of value) copy.push(clean(v, seen))
      return copy
    }
    // Plain data. An instance of some other class keeps only its own data.
    const copy: Record<string, unknown> = {}
    seen.set(value, copy)
    for (const [k, v] of Object.entries(value)) {
      Object.defineProperty(copy, k, {
        value: cleanProperty(k, v, seen),
        writable: true,
        configurable: true,
        enumerable: true,
      })
    }
    return copy
  }

  function cleanProperty(name: PropertyKey, value: unknown, seen: Map<object, unknown>): unknown {
    const limited = limitedText(name, value)
    return limited === null ? clean(value, seen) : redactLong(limited)
  }

  function cleanError(error: Error, seen: Map<object, unknown>): Error {
    seen.set(error, error)
    const changes: [PropertyKey, unknown][] = []
    for (const key of errorKeys(error)) {
      const value: unknown = Reflect.get(error, key)
      const cleaned = cleanProperty(key, value, seen)
      if (cleaned !== value) changes.push([key, cleaned])
    }
    const set = (target: Error, [key, value]: [PropertyKey, unknown]) =>
      Reflect.defineProperty(target, key, {
        value,
        writable: true,
        configurable: true,
        enumerable: Object.prototype.propertyIsEnumerable.call(error, key),
      })
    if (changes.every((change) => set(error, change))) return error

    // It cannot be changed (frozen, for example): hand out a cleaned copy of the same class.
    const copy: Error = Object.create(Object.getPrototypeOf(error))
    seen.set(error, copy)
    for (const key of Reflect.ownKeys(error)) set(copy, [key, Reflect.get(error, key)])
    for (const change of changes) set(copy, change)
    return copy
  }

  return {
    add(key) {
      if (!key) return
      for (const form of [key, encodeURIComponent(key), JSON.stringify(key).slice(1, -1)]) {
        const pattern = escapeForRegExp(form)
        if (key.length >= LONG_KEY) longForms.add(form)
        patterns.set(form, key.length < LONG_KEY ? standingAlone(pattern) : pattern)
      }
      // Longest first, so a key that starts with another key is removed whole.
      const longestFirst = [...patterns].sort(([a], [b]) => b.length - a.length)
      search = new RegExp(longestFirst.map(([, pattern]) => pattern).join('|'), 'gu')
      const long = longestFirst.filter(([form]) => longForms.has(form))
      searchLong = long.length > 0 ? new RegExp(long.map(([, p]) => p).join('|'), 'gu') : null
    },
    redact,
    redactValue: (value) => clean(value, new Map()),
  }
}
