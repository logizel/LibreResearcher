# Experiments

How the experiments area runs a researcher's experiment, the folder format it reads, and how it checks proofs. The code is in `packages/feature-experiments`.

## The short version

1. The researcher picks a gap and either a setup folder or "let the agent draft it". The agent may also decline: when the gap needs something the sandbox does not have (special hardware, people, private data), the job ends with its reason and nothing is set up.
2. The app shows the setup in Approvals (`experiment_setup`). The researcher can change the metric, the goal, the limits, the network switches, the packages and the scripts. The data cannot be changed there.
   A setup that the agent wrote was tried before it is shown (see "The trial"). Before it writes, the agent reads how the papers of the gap, and the closest others in the library, ran their experiments (`known.ts`), so it starts from settings that are known to work.
3. On approval, the app copies the setup into the project, runs `prepare.py` if there is one, installs Python and the packages, and **locks** the data, `eval.py` and the metric by hash.
4. It runs the baseline (`method.py` as approved), then lets the agent propose up to `runs` changes to `method.py`. Every method runs once per seed (5 by default, "Seeds per method" in the approval). A change is **kept** only if it beats the best method so far on the **validation** data by more than the scores swing between seeds. Every run is logged, also the failed ones.
5. After the last change, the baseline and the best run are scored once on the **test** data, on every seed. These are the numbers to report: the best validation score was picked from several tries, so it looks better than it is.
6. Before every run the app checks the locked files again. If any changed, the setup is marked failed and nothing more runs.

## The trial

Most first drafts of a model crash, and nobody sees that by reading them. So the app runs a drafted setup once, very small, before it asks the researcher:

- The three scripts run in the same sandbox, with `LR_TRIAL=1`, at most 3 minutes each, and **without any network**, also `prepare.py`. The folder is deleted afterwards. The trial shows only whether the scripts work.
- When a script crashes, the agent gets the error and its scripts, and writes them again, up to 3 times. After that the job stops with the last error.
- When `prepare.py` needs the internet, the trial cannot run it. The approval then says that the scripts were not tried.
- Before the approval, the app installs only packages from a short list of well-known ones (`KNOWN_PACKAGES` in `jobs/trial.ts`), as wheels, which run no code during the install. With any other package there is no trial, and the approval says so.

A setup folder of the researcher is not tried and never changed.

## When an approved setup does not work

The setup can name what a run must reach to mean anything (`sanity`), such as `val_accuracy >= 0.9`. If `prepare.py` or the baseline crashes, or the baseline does not pass that check, nothing is tried on top of it. A setup that the agent wrote goes back to the agent with the reason, and the researcher approves the new one, at most 5 setups per job. The agent sees everything the failed runs measured, and it may not come back with only settings that already failed. A folder setup ends the job with the reason.

## Two designs

- **improve**: the agent changes `method.py` to raise the metric, as described above. For a gap that asks for a better method, and for every setup folder.
- **compare**: answers a question, such as whether Adam shortens a delay. The setup names 2 to 4 conditions, each with the same number of settings to try. `method.py` reads `LR_CONDITION` (the name) and `LR_SETTING` (a JSON object).

A comparison runs without a model:

1. Every setting of every condition runs on two tuning seeds (1001 and 1002). The best setting that passes the check is chosen.
2. That setting is measured on fresh seeds (1, 2, …), the same ones for every condition, and once on the test data.
3. Every pair is compared with Welch's test, in both directions. With several pairs the interval is widened for their number (Bonferroni). "No difference was shown" is a result too.
4. When no condition passes the check, the setup does not work, and nothing is reported. When at least one passes, the setup works, and a condition that does not pass is a finding: it is measured like the rest, with the setting that came closest. Its metric does not count (a delay of a run that never got there is not a delay), so it is compared by the metric of the check.

The runs that chose settings are stored as `tuning` and never reach the paper as results. What the app cannot check: whether the conditions differ only in the one thing the question is about. That is what to look for in the approval.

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
- Without a folder, the agent drafts all three scripts and the packages. It is told to use real data from the gap's own field, not a toy dataset from another one, and to say how the data fits the gap. The approval shows that text. The app cannot check it, so the researcher should read it and the scripts.

## What each script gets

Each script runs as `python <script>` in its own container. Paths come in environment variables:

| Script | Runs | `LR_DATA` | Also | Network |
|---|---|---|---|---|
| `prepare.py` | once, before locking | the data folder, writable | | on if the setup allows it (default: on when there is a `prepare.py`) |
| `method.py` | every run, once per seed | `data/public`, read-only | `LR_OUTPUT`: a writable folder for predictions. `LR_SEED`: a whole number, another one on each repeat | off unless the researcher turns it on |
| `eval.py` | after each `method.py` | the whole data folder, read-only | `LR_PREDICTIONS`: `method.py`'s output, read-only. `LR_METRICS`: the file to write. `LR_SPLIT`: `validation` or `test` | always off |

`eval.py` writes a JSON object of numbers to `$LR_METRICS`, such as `{"accuracy": 0.91, "f1": 0.88}`. The setup's `metric` names the key that decides which run is better, and `goal` says whether higher (`maximize`) or lower (`minimize`) is better. A run whose `eval.py` does not report the metric counts as failed.

`method.py` writes predictions for the validation and the test data in one go. `eval.py` then scores only the part that `LR_SPLIT` names:

```python
split = os.environ['LR_SPLIT']  # 'validation' after every run, 'test' once at the end
truth = json.load(open(f"{os.environ['LR_DATA']}/private/{split}.json"))
```

The test scores are stored with the run as `test_<metric>`, such as `test_accuracy`. The agent that proposes changes never sees them. An `eval.py` that does not mention `LR_SPLIT` still runs, but then there is no held-out test, and the approval says so.

`eval.py` never sees `method.py`, and `method.py` never sees `eval.py` or `data/private`.

## Is a better score real?

One score says nothing about luck. So each method is measured on several seeds, and the app, not a model, compares them (`packages/core/src/stats.ts`):

- `method.py` must pass `LR_SEED` to every source of randomness it uses. `eval.py` gets it too.
- A change is kept only when Welch's t-test finds the difference at the 95% level. Otherwise the run is discarded, and its verdict says that the gap could be luck.
- One measurement never counts as a real difference. Setting "Seeds per method" to 1 therefore keeps no change.
- A method that uses randomness, ignores `LR_SEED` and scores the same on every seed is not kept. The approval warns about it. This only reads the text of the script, so a script that names `LR_SEED` without using it gets past it.
- Every run stores all its measurements. The agents, the claim checker and the draft see the mean with its spread and the verdict.

What this does not cover: seeds show the luck in the method, not the luck in a small dataset. When no method varies between seeds, the verdict says so. Trying many changes against the same validation data also finds lucky ones, which is why the test data is scored only at the end.

## The sandbox

Every container runs with:

- no network unless allowed (`--network none`),
- the memory and CPU limits of the setup (defaults 4 GB, 2 CPUs), no swap, and at most 1024 processes. Math libraries get as many threads as the container has CPUs (`OMP_NUM_THREADS` and the like),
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
  runs/<n>/          method.py, log.txt, and seed-<k>/ for each seed: predictions/, metrics/, metrics-test/
proofs/<proof id>/
  statement/         the approved statement, as Lean compiles it
  stmt/              its compiled form
  check/             the trusted check, written again on every run
  attempts/<n>/      each proof, and its compiled form when it compiled
```

The tables are `exp_setups` (one row per setup, with the hashes), `exp_runs` (one row per run), `exp_proofs` (one row per theorem) and `exp_proof_attempts` (every proof tried). Other areas read runs through `ctx.ports.runs`, and start an experiment with `ctx.enqueue(key, sharedJob('experiments.experiment', { gapId, request }))`. That job reuses the gap's newest locked setup that has not run yet or has at least one run that scored. A setup whose every run failed, most often at the baseline, would fail again the same way, so the job drafts a new one for the researcher to approve. When a script fails, the run's error ends with the last line it wrote to stderr, such as `Last error: FileNotFoundError: ... '/data/public/train.json'`, and the job's own error repeats the baseline's when no run succeeded. The agent's setup answer is read loosely (`goal` may be "Maximize", `requirements` and `notes` may be left out) but every package must still be pinned as `name==version`.

## Proofs

The app can also prove a theorem. A model writes the proof in Lean 4 with Mathlib, and **Lean's kernel checks it**. No model has a say in whether a proof is right.

1. The researcher gives a sentence, on the Experiments screen or with `/prove` in the Assistant. The prover writes it as a Lean statement, and Lean must be able to read it. Someone who knows Lean can give the statement, and a proof of their own, instead.
2. The approval (`theorem`) shows the statement next to the sentence. When a model wrote the statement, a second call that never saw the sentence says in English what the Lean text means, by another model if the prover has two. Compare the two sentences: a condition too many or too few shows there. **This is the step that matters most.** Lean proves exactly what is written. A proof of the wrong statement is still a proof, of the wrong thing, and no check can see that.
3. The app compiles the statement once. Then the prover writes a proof, Lean compiles it, and the trusted check runs. When a proof fails, the prover sees Lean's own errors and tries again, up to 8 times by default.
4. The theorem ends as **proved**, or as **no proof found**. The second one does not mean that it is false.

Only a proved theorem can be cited in the paper. The claim checker then asks its two models one thing: whether the English sentence says what the Lean statement says. The export prints every cited theorem in an appendix with its statement, proof, versions and axioms, so a reader can check it again. The LaTeX export keeps Lean's signs, such as ℝ and ∀, so compile it with XeLaTeX or LuaLaTeX and a font that has them.

### What the check does

A proof is code, and Lean runs code while it compiles. So nothing a proof produces is trusted (`lean/Check.lean`, `lean/check.sh`):

- Each step is its own container without network, and a proof can write only its own output folder.
- The check reads both compiled files as data and runs nothing from them. The theorem must have exactly the approved type, and every definition behind it must be the same in both files.
- Every declaration of the proof file goes to the kernel again, in a fresh environment with only Mathlib (`Lean.Kernel.Environment.replay`, part of Lean).
- The theorem may rest only on Lean's three standard axioms: `propext`, `Classical.choice` and `Quot.sound`. This is what refuses `sorry`, `native_decide` and new axioms.

What remains to be trusted: Lean's kernel and the code that reads its compiled files, Mathlib as pinned, and Docker.

A statement may hold definitions before the theorem. Every variable must be declared: unlike plain Lean, the check does not read an unknown letter as "for any". It may not use `namespace`, `section`, a private theorem, an axiom or `import`.

### What to expect

The prover is only as good as the model behind it. Short lemmas that Mathlib nearly has are realistic. Open problems are not: a strong check makes a wrong proof impossible to pass, but it does not make a right one easier to find.

Each step loads Mathlib, which takes about 10 to 30 seconds and up to 4 GB of memory. Give Docker at least 8 GB.

## Docker

The Experiments screen checks Docker first.

- **macOS and Windows:** if Docker is missing, the app can download Docker Desktop from docker.com and install it, after the researcher accepts Docker's terms on screen. It checks the download is signed by Docker Inc before running it. macOS asks for the password once; Windows installs for the account only. *Written and unit-tested with fakes; not yet tried on a real Mac or Windows computer.*
- **Linux:** the screen shows the install steps for the researcher's distribution, then how to let their account use Docker.

## The image

Every container uses `ghcr.io/logizel/libreresearcher-experiment:<VERSION>`, built from `packages/feature-experiments/image/Dockerfile`. It holds only uv and two system libraries. If the app cannot pull it, it builds the same Dockerfile locally.

`.github/workflows/experiment-image.yml` publishes it for amd64 and arm64 when the `image/` folder changes on `main`. It refuses to replace a published version, so **raise `image/VERSION` with every change to the Dockerfile**. After the first publish, an owner of the GitHub organization must set the package to public once (Package settings, Change visibility), or the app cannot pull it without logging in.

Proofs use a second image, `ghcr.io/logizel/libreresearcher-lean:<VERSION>`, built from `packages/feature-experiments/image-lean/Dockerfile`: Lean and all of Mathlib, both pinned. The download is about 3 GB, and Docker needs about 15 GB of disk for it. `.github/workflows/lean-image.yml` publishes it by the same rules. Until it is published, the first proof on each computer builds it, which can take half an hour.

## Tests

- `pnpm test --project feature-experiments`: the job with a fake sandbox, the installer with fake commands, the helpers and the screen.
- `LR_DOCKER_REAL=1 pnpm test packages/feature-experiments/test/docker.real.test.ts`: one whole experiment in real Docker, through the job runner. Needs Docker and the internet; takes a few minutes the first time.
- `LR_LEAN_REAL=1 pnpm test packages/feature-experiments/test/lean.real.test.ts`: honest proofs and eight attacks against the trusted check, in real Lean. Run it after any change to `lean/`. Needs Docker, the Lean image and about 4 GB of free memory; takes a few minutes.
