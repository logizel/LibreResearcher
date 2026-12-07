import { describe, expect, it } from 'vitest'
import { linuxPasswordStore } from '../src/main/keyring'

const store = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform = 'linux', hasSwitch = false) =>
  linuxPasswordStore({ platform, env, hasSwitch })

describe('linuxPasswordStore', () => {
  it('asks for the Secret Service on desktops Electron does not know', () => {
    expect(store({ XDG_CURRENT_DESKTOP: 'Hyprland' })).toBe('gnome-libsecret')
    expect(store({ XDG_CURRENT_DESKTOP: 'sway' })).toBe('gnome-libsecret')
    expect(store({})).toBe('gnome-libsecret')
  })

  it("leaves GNOME, KDE and other known desktops to Electron's own choice", () => {
    expect(store({ XDG_CURRENT_DESKTOP: 'GNOME' })).toBeNull()
    expect(store({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' })).toBeNull()
    expect(store({ XDG_CURRENT_DESKTOP: 'KDE' })).toBeNull()
    expect(store({ XDG_CURRENT_DESKTOP: 'X-Cinnamon' })).toBeNull()
  })

  it('never overrides a --password-store the user passed, and does nothing off Linux', () => {
    expect(store({ XDG_CURRENT_DESKTOP: 'Hyprland' }, 'linux', true)).toBeNull()
    expect(store({ XDG_CURRENT_DESKTOP: 'Hyprland' }, 'darwin')).toBeNull()
    expect(store({}, 'win32')).toBeNull()
  })
})
