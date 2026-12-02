import { describe, expect, it } from 'vitest'
import { readFlags } from '../src/main/flags'

const env = {
  LR_FAKE_PORTS: '1',
  LR_FAKE_MODELS: '1',
  LR_E2E_PROJECT_DIR: '/tmp/p',
  LR_TEST_MODULE: '1',
}

describe('test flags', () => {
  it('are read when not packaged', () => {
    expect(readFlags(env, false)).toEqual({
      fakePorts: true,
      fakeModels: true,
      e2eProjectDir: '/tmp/p',
      testModule: true,
    })
    expect(readFlags({}, false)).toEqual({
      fakePorts: false,
      fakeModels: false,
      e2eProjectDir: null,
      testModule: false,
    })
  })

  it('are ignored when packaged', () => {
    expect(readFlags(env, true)).toEqual({
      fakePorts: false,
      fakeModels: false,
      e2eProjectDir: null,
      testModule: false,
    })
  })
})
