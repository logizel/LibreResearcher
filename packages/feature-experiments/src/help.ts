// Help for setting up Docker. Plain data: the renderer shows it, and the desktop app's main process
// lets exactly these pages open in the researcher's browser (`DOCKER_HELP_URLS`).

export const DOCKER_LICENSE_URL =
  'https://www.docker.com/legal/docker-subscription-service-agreement/'
export const DOCKER_DESKTOP_URL = 'https://docs.docker.com/desktop/'

export interface LinuxGuide {
  /** `/etc/os-release` `ID` values this guide is for. */
  ids: string[]
  name: string
  url: string
  /** Commands to type, one per line. Empty when the page should be followed instead. */
  commands: string[]
}

/** After installing, the researcher's account must be able to talk to Docker. */
export const LINUX_AFTER_INSTALL = {
  commands: ['sudo systemctl enable --now docker', 'sudo usermod -aG docker "$USER"'],
  note: 'Then log out and in again. Members of the docker group can control Docker as the system administrator can, so add only your own account.',
  url: 'https://docs.docker.com/engine/install/linux-postinstall/',
}

export const LINUX_GUIDES: LinuxGuide[] = [
  {
    ids: ['ubuntu', 'pop', 'linuxmint', 'elementary', 'zorin'],
    name: 'Ubuntu and similar',
    url: 'https://docs.docker.com/engine/install/ubuntu/',
    commands: ['curl -fsSL https://get.docker.com -o get-docker.sh', 'sudo sh get-docker.sh'],
  },
  {
    ids: ['debian', 'raspbian'],
    name: 'Debian',
    url: 'https://docs.docker.com/engine/install/debian/',
    commands: ['curl -fsSL https://get.docker.com -o get-docker.sh', 'sudo sh get-docker.sh'],
  },
  {
    ids: ['fedora'],
    name: 'Fedora',
    url: 'https://docs.docker.com/engine/install/fedora/',
    // The repository commands differ between dnf versions, so the guide's page has them.
    commands: [],
  },
  {
    ids: ['arch', 'cachyos', 'manjaro', 'endeavouros', 'garuda'],
    name: 'Arch Linux and similar',
    url: 'https://wiki.archlinux.org/title/Docker',
    commands: ['sudo pacman -S --needed docker'],
  },
  {
    ids: ['opensuse-leap', 'opensuse-tumbleweed', 'sles'],
    name: 'openSUSE',
    url: 'https://en.opensuse.org/Docker',
    commands: [],
  },
]

/** Guides in the order to show them: the one for this computer first. */
export function linuxGuidesFor(distro: string | null): LinuxGuide[] {
  const match = LINUX_GUIDES.find((guide) => distro !== null && guide.ids.includes(distro))
  return match ? [match, ...LINUX_GUIDES.filter((guide) => guide !== match)] : LINUX_GUIDES
}

export const DOCKER_HELP_URLS: string[] = [
  DOCKER_LICENSE_URL,
  DOCKER_DESKTOP_URL,
  LINUX_AFTER_INSTALL.url,
  ...LINUX_GUIDES.map((guide) => guide.url),
]
