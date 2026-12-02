export interface Flags {
  fakePorts: boolean
  fakeModels: boolean
  e2eProjectDir: string | null
  /** Loads the desktop app's own test module. */
  testModule: boolean
}

/** Test hooks from the environment. A packaged app ignores them all. */
export function readFlags(env: Record<string, string | undefined>, packaged: boolean): Flags {
  if (packaged)
    return { fakePorts: false, fakeModels: false, e2eProjectDir: null, testModule: false }
  return {
    fakePorts: env.LR_FAKE_PORTS === '1',
    fakeModels: env.LR_FAKE_MODELS === '1',
    e2eProjectDir: env.LR_E2E_PROJECT_DIR || null,
    testModule: env.LR_TEST_MODULE === '1',
  }
}
