# Setting up your computer

Do this once. It takes about 15 minutes, most of it downloads.

## What you need

| Tool | Version | Why |
|---|---|---|
| Git | any recent | to get the code |
| Node.js | 24 or newer (`.nvmrc` says 24) | runs the build tools |
| pnpm | the version in `packageManager` in the root `package.json` | installs packages. This project uses pnpm, not npm |
| A C++ compiler and Python 3 | see below | `better-sqlite3`, the SQLite library, is **compiled on your machine for Electron** during install |
| Internet access | | the first install downloads packages, and the first `pnpm test` or `pnpm dev` downloads Electron's program file |

Install pnpm at the version named by `packageManager` in the root `package.json` (look at that line first). For example, if it says `pnpm@X.Y.Z`, run `npm install -g pnpm@X.Y.Z`. Check with `pnpm -v`.

### The C++ toolchain, per system

**Windows.** Install "Visual Studio Build Tools" and tick the workload **Desktop development with C++**. Install Python 3 from python.org (or the Microsoft Store). Open a new terminal afterwards.

**macOS.** Run `xcode-select --install`. That gives you the compiler and `make`. If `python3 --version` fails afterwards, install Python 3 (for example with Homebrew).

**Linux.**

- Debian or Ubuntu: `sudo apt install build-essential python3`
- Fedora: `sudo dnf install gcc-c++ make python3`
- Arch: `sudo pacman -S base-devel python`

On Linux, also install a keyring (GNOME Keyring or KWallet) if you want API keys stored encrypted. Without one, the app warns you and only stores a key after you confirm.

## Get the code and install

```bash
git clone <repository-url>    # the address from the green Code button on GitHub
cd LibreResearcher
pnpm install
```

What `pnpm install` does:

- Installs every package in the repo. (It does not download Electron's program file: see the next section.)
- Runs a root `postinstall` that compiles `better-sqlite3` for Electron. If this fails, your C++ toolchain or network is the usual cause. Fix that and run `pnpm install` again.
- Installs the git hook (lefthook) that formats your code on every commit.

You will see this at the end:

```text
Packages awaiting approval:
  ai  skills
```

**Leave it alone.** Nothing needs those two approved. Do not run `pnpm approve`.

Two other packages, `onnxruntime-node` and `protobufjs`, have their install scripts **blocked on purpose** in `pnpm-workspace.yaml`. That keeps the install clean. Embeddings work without them: the CPU programs are already inside the package. The scripts only add files for graphics cards.

## Check that it works

**Before you run anything below: the first `pnpm test` or `pnpm dev` can look stuck for several minutes.** `pnpm install` does not fetch Electron's program file. It is downloaded the first time something needs it, and `pnpm test` runs on Electron too. It is a large file. Wait for it. Nothing is wrong.

```bash
pnpm lint && pnpm typecheck && pnpm test
```

All three should pass. Then start the app:

```bash
pnpm dev
```

When the window opens you should see Projects, Jobs, Approvals and Settings, plus Literature, Ideas, Writing and Experiments in the menu.

## What each command does

| Command | What it does |
|---|---|
| `pnpm dev` | Starts the app in development mode. Changes to the screens show up at once. |
| `pnpm dev:fake` | The same, with fake ports everywhere (fake papers, passages, runs and gaps) and a fake AI model. No API keys and no teammate code needed. See [workflow.md](workflow.md#working-without-api-keys-or-a-teammates-code). |
| `pnpm lint` | Checks code style with Biome. Also checks that no feature package imports another one, and that none lists another one in its `package.json`. |
| `pnpm typecheck` | Checks the types in every package. |
| `pnpm test` | Runs all tests. They run inside Electron, because the database library is built for Electron. |
| `pnpm test packages/core` | Runs the tests of one folder. Use any folder path. |
| `pnpm test --project feature-literature` | Runs the tests of one package, by its test name. Names: `contracts`, `core`, `ui`, `desktop`, `scripts`, `feature-literature`, `feature-ideas`, `feature-writing`, `feature-experiments`. |
| `pnpm test -t approval` | Runs only tests whose name contains "approval". Combine it with a folder or `--project`. |
| `pnpm build` | Builds every package. |
| `pnpm --filter @libre/desktop e2e` | Runs the end-to-end test: it starts the real app and clicks through it, with jobs of its own test module. It does not depend on any area's jobs or labels. Run `pnpm build` first. It needs a screen, so on a Linux machine without one use `xvfb-run -a pnpm --filter @libre/desktop e2e`. |
| `pnpm --filter <package> db:generate` | Creates a database migration after you change your tables. See [workflow.md](workflow.md#database-migrations). |
| `pnpm --filter @libre/desktop package` | Builds an installer for the system you are on into `apps/desktop/release/`. Slow, and P1's job in practice. On Linux the `.deb` step needs a tool that may be missing (`libcrypt.so.1`); the AppImage is built before it. |

**Test filters that do not work:** a bare package name (`pnpm test feature-writing`) finds no files, and `pnpm test packages` finds nothing either. Use a folder path or `--project`.

## If something goes wrong

- **`pnpm install` fails while compiling `better-sqlite3`.** Install the C++ toolchain above, then run `pnpm install` again.
- **Tests fail with `NODE_MODULE_VERSION` or "was compiled against a different Node.js version".** The native library was built for plain Node. Run `pnpm install` again so the `postinstall` rebuilds it for Electron. Always run tests with `pnpm test`, never with a bare `vitest`.
- **The first `pnpm test` or `pnpm dev` hangs, or the app window never opens.** Wait. Electron's program file is still downloading, which can take minutes on a slow connection.
- **Linux: the window will not start and the message mentions the sandbox.** Some Linux systems restrict the feature Electron's sandbox needs. The CI workflow relaxes one such setting on its runner (`kernel.apparmor_restrict_unprivileged_userns`). Do not turn the sandbox off in the code.
