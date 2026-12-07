# Experiments

How the experiments area runs a researcher's experiment, and the folder format it reads. The code is in `packages/feature-experiments`.

## The short version

1. The researcher picks a gap and either a setup folder or "let the agent draft it".
2. The app shows the setup in Approvals (`experiment_setup`). The researcher can change the metric, the goal, the limits, the network switches, the packages and the scripts. The data cannot be changed there.
3. On approval, the app copies the setup into the project, runs `prepare.py` if there is one, installs Python and the packages, and **locks** the data, `eval.py` and the metric by hash.
4. It runs the baseline (`method.py` as approved), then lets the agent propose up to `runs` changes to `method.py`. Each change is run and scored. A change is **kept** only if it beats the best score so far. Every run is logged, also the failed ones.
5. Before every run the app checks the locked files again. If any changed, the setup is marked failed and nothing more runs.

## The setup folder

```
my-experiment/
  method.py          required: what the agent may change
  eval.py            required: computes the metric; the agent never changes it
  prepare.py         optional: makes the data, runs once before locking
  requirements.txt   optional: pinned packages, one per line, such as numpy==2.3.5
  data/
    public/          what method.py sees
    private/         only eval.py sees this, such as test labels
```

- Anything else at the top of the folder is left out, and the approval lists it.
- `requirements.txt` takes only exact pins (`name==version`). Comments and blank lines are fine. Ranges, URLs and pip options are refused, so the same packages install every time.
- Links (symlinks) anywhere under `data/` are refused, so nothing outside the folder is read.
- Limits: scripts up to 200,000 bytes each, data up to 20 GB and 100,000 files. The data is copied into the project, so the folder can change afterwards without changing the experiment.
- Without a folder, the agent drafts all three scripts and the packages. The researcher should read them in the approval.

## What each script gets

Each script runs as `python <script>` in its own container. Paths come in environment variables:

| Script | Runs | `LR_DATA` | Also | Network |
|---|---|---|---|---|
| `prepare.py` | once, before locking | the data folder, writable | | on if the setup allows it (default: on when there is a `prepare.py`) |
| `method.py` | every run | `data/public`, read-only | `LR_OUTPUT`: a writable folder for predictions | off unless the researcher turns it on |
| `eval.py` | after each `method.py` | the whole data folder, read-only | `LR_PREDICTIONS`: `method.py`'s output, read-only. `LR_METRICS`: the file to write | always off |

`eval.py` writes a JSON object of numbers to `$LR_METRICS`, such as `{"accuracy": 0.91, "f1": 0.88}`. The setup's `metric` names the key that decides which run is better, and `goal` says whether higher (`maximize`) or lower (`minimize`) is better. A run whose `eval.py` does not report the metric counts as failed.

`eval.py` never sees `method.py`, and `method.py` never sees `eval.py` or `data/private`.

## The sandbox

Every container runs with:

- no network unless allowed (`--network none`),
- the memory and CPU limits of the setup (defaults 4 GB, 2 CPUs), no swap, and at most 1024 processes,
- a time limit per script (default 30 minutes),
- a read-only system, with only `/tmp` and the folders above writable,
- no Linux capabilities and `no-new-privileges`,
- the researcher's own user id on Linux (rootless Docker already maps it), so files it writes belong to the researcher.

Python and the packages are installed by uv into a Docker volume per set of packages, so two experiments with the same packages share it. The exact Python version and package versions are recorded on every run.

There is no GPU: Docker cannot use the GPU on macOS, and large experiments may need a GPU the computer lacks.

## Where things are in the project

```
experiments/<setup id>/
  locked/            eval.py, prepare.py, requirements.txt, data/  (hashed)
  baseline/method.py
  setup.log          output of prepare.py and the Python setup
  runs/<n>/          method.py, log.txt, predictions/, metrics/
```

The tables are `exp_setups` (one row per setup, with the hashes) and `exp_runs` (one row per run). Other areas read runs through `ctx.ports.runs`, and start an experiment with `ctx.enqueue(key, sharedJob('experiments.experiment', { gapId, request }))`. That job reuses the gap's newest locked setup that has not run yet or has at least one run that scored. A setup whose every run failed, most often at the baseline, would fail again the same way, so the job drafts a new one for the researcher to approve. When a script fails, the run's error ends with the last line it wrote to stderr, such as `Last error: FileNotFoundError: ... '/data/public/train.json'`, and the job's own error repeats the baseline's when no run succeeded. The agent's setup answer is read loosely (`goal` may be "Maximize", `requirements` and `notes` may be left out) but every package must still be pinned as `name==version`.

## Docker

The Experiments screen checks Docker first.

- **macOS and Windows:** if Docker is missing, the app can download Docker Desktop from docker.com and install it, after the researcher accepts Docker's terms on screen. It checks the download is signed by Docker Inc before running it. macOS asks for the password once; Windows installs for the account only. *Written and unit-tested with fakes; not yet tried on a real Mac or Windows computer.*
- **Linux:** the screen shows the install steps for the researcher's distribution, then how to let their account use Docker.

## The image

Every container uses `ghcr.io/logizel/libreresearcher-experiment:<VERSION>`, built from `packages/feature-experiments/image/Dockerfile`. It holds only uv and two system libraries. If the app cannot pull it, it builds the same Dockerfile locally.

`.github/workflows/experiment-image.yml` publishes it for amd64 and arm64 when the `image/` folder changes on `main`. It refuses to replace a published version, so **raise `image/VERSION` with every change to the Dockerfile**. After the first publish, an owner of the GitHub organization must set the package to public once (Package settings, Change visibility), or the app cannot pull it without logging in.

## Tests

- `pnpm test --project feature-experiments`: the job with a fake sandbox, the installer with fake commands, the helpers and the screen.
- `LR_DOCKER_REAL=1 pnpm test packages/feature-experiments/test/docker.real.test.ts`: one whole experiment in real Docker, through the job runner. Needs Docker and the internet; takes a few minutes the first time.
