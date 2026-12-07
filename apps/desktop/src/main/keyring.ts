// On Linux, Electron picks where `safeStorage` keeps its encryption key from the desktop's name
// (XDG_CURRENT_DESKTOP). It knows GNOME, KDE and a few others. On any other desktop, such as
// Hyprland, Sway or i3, it falls back to `basic_text`: keys saved without real encryption, even
// when a keyring (gnome-keyring, or KWallet's Secret Service) is running.
//
// So on those desktops we ask for the Secret Service ourselves. If none is running, Electron
// still falls back to `basic_text`, and the app warns before saving a key, as before.

/** Desktops whose keyring Electron already finds by itself. */
const KNOWN_DESKTOPS = [
  'gnome',
  'kde',
  'unity',
  'cinnamon',
  'xfce',
  'pantheon',
  'deepin',
  'ukui',
  'budgie',
  'mate',
]

/**
 * The `--password-store` value to set, or null to leave Electron's own choice. A value the user
 * passed on the command line always wins.
 */
export function linuxPasswordStore(opts: {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  hasSwitch: boolean
}): string | null {
  if (opts.platform !== 'linux' || opts.hasSwitch) return null
  const names = (opts.env.XDG_CURRENT_DESKTOP ?? '')
    .split(':')
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean)
  if (names.some((n) => KNOWN_DESKTOPS.some((k) => n.includes(k)))) return null
  return 'gnome-libsecret'
}
