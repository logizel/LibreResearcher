export interface Flags {
  fakeModels: boolean
  e2eProjectDir: string | null
  /** Loads the desktop app's own test module. */
  testModule: boolean
}

/** Test hooks from the environment. A packaged app ignores them all. */
export function readFlags(env: Record<string, string | undefined>, packaged: boolean): Flags {
  if (packaged) return { fakeModels: false, e2eProjectDir: null, testModule: false }
  return {
    fakeModels: env.LR_FAKE_MODELS === '1',
    e2eProjectDir: env.LR_E2E_PROJECT_DIR || null,
    testModule: env.LR_TEST_MODULE === '1',
  }
}
