import { describe, expect, it } from 'vitest'
import { exactBytes } from '../src/worker/reply'

/** 64 bytes of memory, for views into its middle. */
const memory = () => new ArrayBuffer(64)

describe('exactBytes', () => {
  it('copies a Uint8Array view to exactly its own bytes', () => {
    const view = new Uint8Array(memory(), 8, 4).fill(7)
    const copy = exactBytes(view) as Uint8Array
    expect(copy).toBeInstanceOf(Uint8Array)
    expect([...copy]).toEqual([7, 7, 7, 7])
    expect(copy.buffer.byteLength).toBe(4)
    expect(copy.buffer).not.toBe(view.buffer)
  })

  it('turns a Buffer into a plain Uint8Array of exactly its bytes', () => {
    // Small Buffers come from a shared pool of memory.
    const buffer = Buffer.from('pdf')
    const copy = exactBytes(buffer) as Uint8Array
    expect(Buffer.isBuffer(copy)).toBe(false)
    expect([...copy]).toEqual([...buffer])
    expect(copy.buffer.byteLength).toBe(3)
  })

  it.each([
    ['Int8Array', (b: ArrayBuffer) => new Int8Array(b, 8, 4)],
    ['Uint8ClampedArray', (b: ArrayBuffer) => new Uint8ClampedArray(b, 8, 4)],
    ['Int16Array', (b: ArrayBuffer) => new Int16Array(b, 8, 4)],
    ['Uint16Array', (b: ArrayBuffer) => new Uint16Array(b, 8, 4)],
    ['Int32Array', (b: ArrayBuffer) => new Int32Array(b, 8, 4)],
    ['Uint32Array', (b: ArrayBuffer) => new Uint32Array(b, 8, 4)],
    ['Float32Array', (b: ArrayBuffer) => new Float32Array(b, 8, 4)],
    ['Float64Array', (b: ArrayBuffer) => new Float64Array(b, 8, 4)],
    ['BigInt64Array', (b: ArrayBuffer) => new BigInt64Array(b, 8, 4)],
    ['BigUint64Array', (b: ArrayBuffer) => new BigUint64Array(b, 8, 4)],
  ] as const)('copies a %s view to exactly its own bytes, keeping its type', (type, make) => {
    const view = make(memory())
    const copy = exactBytes(view) as typeof view
    expect(copy.constructor.name).toBe(type)
    expect(copy.length).toBe(4)
    expect(copy.buffer.byteLength).toBe(view.byteLength)
    expect(copy.buffer).not.toBe(view.buffer)
    expect([...copy]).toEqual([...view])
  })

  it('copies a DataView to exactly its own bytes', () => {
    const view = new DataView(memory(), 8, 4)
    view.setUint32(0, 0xdeadbeef)
    const copy = exactBytes(view) as DataView
    expect(copy).toBeInstanceOf(DataView)
    expect(copy.byteOffset).toBe(0)
    expect(copy.buffer.byteLength).toBe(4)
    expect(copy.getUint32(0)).toBe(0xdeadbeef)
  })

  it('copies a Float32Array that is part of a larger Buffer', () => {
    const block = Buffer.alloc(64)
    const floats = new Float32Array(block.buffer, block.byteOffset + 4, 2)
    floats.set([1.5, -2])
    const copy = exactBytes({ vector: floats }) as { vector: Float32Array }
    expect([...copy.vector]).toEqual([1.5, -2])
    expect(copy.vector.buffer.byteLength).toBe(8)
  })

  it('looks inside plain objects and arrays', () => {
    const view = new Float64Array(memory(), 16, 1)
    const reply = exactBytes({ a: [view, { b: view }], n: 1, s: 'x', none: null }) as {
      a: [Float64Array, { b: Float64Array }]
      n: number
      s: string
      none: null
    }
    expect(reply.a[0].buffer.byteLength).toBe(8)
    expect(reply.a[1].b.buffer.byteLength).toBe(8)
    expect(reply).toMatchObject({ n: 1, s: 'x', none: null })
  })

  it('leaves values without bytes alone', () => {
    const date = new Date(0)
    expect(exactBytes(date)).toBe(date)
    expect(exactBytes('text')).toBe('text')
    expect(exactBytes(undefined)).toBeUndefined()
  })
})
