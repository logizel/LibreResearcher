import { Agent, fetch as undiciFetch } from 'undici'

/**
 * Node's own fetch gives up when no answer has started after 5 minutes, or pauses for 5 minutes.
 * A slow model sends nothing until its whole answer is ready, so a long question failed that way
 * on every try. The limits are off here; `watchModels` and the job's signal end a call instead.
 */
export const PATIENT = { headersTimeout: 0, bodyTimeout: 0 }

let agent: Agent | undefined

/** `fetch` for calls to a model. */
export const patientFetch: typeof globalThis.fetch = (input, init) => {
  agent ??= new Agent(PATIENT)
  return undiciFetch(
    input as Parameters<typeof undiciFetch>[0],
    { ...init, dispatcher: agent } as Parameters<typeof undiciFetch>[1],
  ) as unknown as Promise<Response>
}
