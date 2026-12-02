/**
 * The same data, with every `Uint8Array` as a copy of exactly its own bytes. A Node `Buffer` is often
 * a view into a larger block of memory, and sending it to the window would send the whole block.
 */
export function exactBytes(value: unknown): unknown {
  if (value instanceof Uint8Array) return new Uint8Array(value)
  if (Array.isArray(value)) return value.map(exactBytes)
  if (typeof value !== 'object' || value === null) return value
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, exactBytes(v)]))
}
