const REDACTED = '[redacted]'

export interface KeyRedactor {
  /** Redacts this key from now on. Keys are never forgotten, so replaced keys stay redacted. */
  add(key: string): void
  redact(text: string): string
  /**
   * Removes keys from anything a provider call can return or throw. Errors are cleaned in place, so
   * they keep their identity and class; other objects are copied.
   */
  redactValue(value: unknown): unknown
}

/** Finds API keys in text, also URL-encoded or as they look inside JSON. */
export function createKeyRedactor(): KeyRedactor {
  const forms = new Set<string>()
  /** Longest first, so a key that starts with another key is removed whole. */
  let ordered: string[] = []

  function redact(text: string): string {
    let out = text
    for (const form of ordered) out = out.split(form).join(REDACTED)
    return out
  }

  function clean(value: unknown, seen: Map<object, unknown>): unknown {
    if (typeof value === 'string') return redact(value)
    if (typeof value !== 'object' || value === null) return value
    if (seen.has(value)) return seen.get(value)

    if (value instanceof Error) return cleanError(value, seen)
    if (value instanceof Date) return value
    if (value instanceof URL) return redact(value.href)
    if (value instanceof Headers) {
      return new Headers([...value].map(([k, v]): [string, string] => [redact(k), redact(v)]))
    }
    if (value instanceof Uint8Array) {
      const text = Buffer.from(value).toString('latin1')
      const cleaned = redact(text)
      return cleaned === text ? value : new Uint8Array(Buffer.from(cleaned, 'latin1'))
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
      Object.defineProperty(copy, redact(k), {
        value: clean(v, seen),
        writable: true,
        configurable: true,
        enumerable: true,
      })
    }
    return copy
  }

  function cleanError(error: Error, seen: Map<object, unknown>): Error {
    seen.set(error, error)
    const changes: [PropertyKey, unknown][] = []
    for (const key of new Set<PropertyKey>([...Reflect.ownKeys(error), 'message', 'stack'])) {
      const value: unknown = Reflect.get(error, key)
      const cleaned = clean(value, seen)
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
        forms.add(form)
      }
      ordered = [...forms].sort((a, b) => b.length - a.length)
    },
    redact,
    redactValue: (value) => clean(value, new Map()),
  }
}
