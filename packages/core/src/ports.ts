import { PORT_NAMES, type Ports, PortUnavailableError } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'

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
 * with `PortUnavailableError`. Two modules providing the same port is a wiring error. With `fakes`,
 * every port is the fixture-backed fake and `provided` is ignored.
 */
export function wirePorts(provided: Partial<Ports>[], opts: { fakes?: boolean } = {}): Ports {
  if (opts.fakes) return createFakePorts()
  const wired = new Map<keyof Ports, unknown>()
  for (const partial of provided) {
    for (const name of PORT_NAMES) {
      if (partial[name] === undefined) continue
      if (wired.has(name)) throw new Error(`Port "${name}" is provided by more than one module`)
      wired.set(name, partial[name])
    }
  }
  for (const name of PORT_NAMES) if (!wired.has(name)) wired.set(name, unavailablePort(name))
  return Object.fromEntries(wired) as Ports
}
