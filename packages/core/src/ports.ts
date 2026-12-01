import { type Ports, PortUnavailableError } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'

const PORT_NAMES = Object.keys({
  passages: true,
  papers: true,
  evidence: true,
  runs: true,
  search: true,
  embed: true,
} satisfies Record<keyof Ports, true>) as (keyof Ports)[]

/** A stand-in whose every method rejects with `PortUnavailableError` for `name`. */
function unavailablePort<K extends keyof Ports>(name: K): Ports[K] {
  return new Proxy(
    {},
    {
      // `then` stays undefined so the stand-in is not mistaken for a promise.
      get: (_target, prop) =>
        typeof prop === 'symbol' || prop === 'then'
          ? undefined
          : () => Promise.reject(new PortUnavailableError(name)),
    },
  ) as Ports[K]
}

/**
 * Combines the ports each module provides. A port nobody provides becomes a stand-in that rejects
 * with `PortUnavailableError`, or the fixture-backed fake when `fakes` is true. Two modules
 * providing the same port is a wiring error.
 */
export function wirePorts(provided: Partial<Ports>[], opts: { fakes?: boolean } = {}): Ports {
  const wired = new Map<keyof Ports, unknown>()
  for (const partial of provided) {
    for (const name of PORT_NAMES) {
      if (partial[name] === undefined) continue
      if (wired.has(name)) throw new Error(`Port "${name}" is provided by more than one module`)
      wired.set(name, partial[name])
    }
  }
  const fakes = opts.fakes ? createFakePorts() : null
  for (const name of PORT_NAMES) {
    if (!wired.has(name)) wired.set(name, fakes ? fakes[name] : unavailablePort(name))
  }
  return Object.fromEntries(wired) as Ports
}
