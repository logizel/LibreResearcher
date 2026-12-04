/**
 * The same data, with every typed array and `DataView` as a copy of exactly its own bytes. A typed
 * array is often a view into a larger block of memory (a Node `Buffer` usually is), and sending it
 * to the window would send the whole block, with whatever else is in it.
 *
 * A `Uint8Array`, also a `Buffer`, becomes a plain `Uint8Array`. Other typed arrays keep their type.
 */
export function exactBytes(value: unknown): unknown {
  // `Buffer#slice` returns a view, not a copy, so a `Buffer` is copied as a plain Uint8Array.
  if (value instanceof Uint8Array) return new Uint8Array(value)
  if (value instanceof DataView) {
    const { buffer, byteOffset, byteLength } = value
    const copy = new Uint8Array(byteLength)
    copy.set(new Uint8Array(buffer, byteOffset, byteLength))
    return new DataView(copy.buffer)
  }
  // Any other typed array (Float32Array, BigInt64Array, …): `slice` copies into its own memory.
  if (ArrayBuffer.isView(value)) return (value as unknown as { slice(): unknown }).slice()
  if (Array.isArray(value)) return value.map(exactBytes)
  if (typeof value !== 'object' || value === null) return value
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, exactBytes(v)]))
}
