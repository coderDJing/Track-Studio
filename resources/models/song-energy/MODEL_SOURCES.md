# Song energy analyzer architecture & model asset history

Since algorithm version 17, Track Studio computes song energy
exclusively through a zero-training, first-party 32 kHz psychoacoustic and beat-grid structural
DSP pipeline (`src/main/workers/songEnergyMel.ts` + `src/shared/songEnergyScoring.ts`), with
**zero bundled neural network weights** and **zero non-commercial (CC BY-NC) assets**.

## Removed Non-Commercial Assets (Replaced in v17)

The earlier Essentia MusiCNN / DEAM / emoMusic ONNX weights (`msd-musicnn-1.onnx`,
`deam-msd-musicnn-2.onnx`, `emomusic-msd-musicnn-2.onnx`) and `ESSENTIA_MODELS_LICENSE.txt`
(Creative Commons Attribution-NonCommercial-ShareAlike 4.0) have been completely removed from
the repository and packaged distributions to permit cross-platform and commercial reuse.

## Algorithm Evolution Summary

- **Versions 5–16 (Historical)**: Combined 16 kHz MusiCNN/DEAM/emoMusic arousal predictions
  with beat-aligned phrase transitions, `-18 dB` gated loudness normalization, on-beat kick
  drive (`35–150 Hz`), recurring sparse kick recovery, and Groove v3 + PCEN repetition.
  Historical version identifiers remain recognized in `src/shared/songEnergy.ts` solely so
  cached database entries can be validated, displayed on version-isolated SET scales, and
  lazily upgraded to the current version upon reanalysis.
- **Versions 17–18** (v17 caches retired, v18 retained for comparison)
  - **Full-Band 32 kHz Feature Extraction (`0–16 kHz`)**: Captures `8–16 kHz` open hi-hats,
    rides, cymbals, and white-noise risers alongside ITU-R BS.1770-inspired K-weighted loudness,
    96-band Slaney log-mel + PCEN onset flux, Plomp-Levelt / Vassilakis critical-band
    psychoacoustic roughness (`150–6400 Hz`), mid-high vocal/lead presence (`800–6000 Hz`),
    and `8 ms` Butterworth low-end (`35–150 Hz`) kick transient envelopes.
  - **Decoupled Cross-Platform Pure Scoring Core (`src/shared/songEnergyScoring.ts`)**:
    Operates purely on `(SongEnergyFeatureSequence, SongEnergyBeatTimeline)` with zero Node,
    Electron, Worker, filesystem, or ONNX dependencies. Integrates Kick Drive, Groove v3 + PCEN,
    psychoacoustic harmonic tension, adaptive DJ Intro/Outro core boundary detection, 1- & 2-step
    16-beat Drop/Breakdown transition detection, and short-clip duration-adaptive sustained
    scoring.
- **Version 19 (`psychoacoustic-beatgrid-v19`, current)**
  - Driving Score uses sustained level, high-energy coverage and the duration-weighted
    level shared by neighboring windows. Silent internal windows break a run. A rhythmic
    return with renewed bass pulses can contribute to Overall Energy within the same
    12% budget as drive. Overlapping detections of a transition share one curve marker.
  - Groove v4 evaluates 16-beat windows every four beats. It checks recurring offbeat
    timing against multiband repetition. Low-band modulation limits the credit given
    to weak kicks and rolling bass when a sustained tone sits under busy percussion.
  - For uniform grids with at least 24 beats and 30 seconds of audio, the scorer can
    refine phase and search within ±1 BPM. It tests double time at 90 BPM or below
    and half time above 180 BPM. A correction requires stronger attack alignment across
    multiple sections and lowers confidence. Playback, exported grids and cache
    signatures continue to refer to the original grid.

## Reproducing the comparison

Run from the repository root with the native PCM decoder available. Both versions
analyze the same mono 32 kHz samples. The demo report includes full tracks, gain and
tempo perturbations, and excerpts with a 6 dB dip over the middle 32 beats.

```sh
pnpm exec tsx scripts/benchmark_song_energy_perception.ts --demo scores.json
python scripts/evaluate_song_energy_perception.py --template scores.json ratings.csv
```

For a separate library, replace `--demo` with a JSON array file matching
`SongEnergyBenchmarkTrack` in `scripts/lib/songEnergyBenchmarkInputs.ts`. Keep the
score report hidden from listeners. In the new CSV, rate the original recordings
from 0 to 100 for overall energy, sustained drive and groove. You may leave any
entire dimension blank. The evaluator requires Python with NumPy.

```sh
python scripts/evaluate_song_energy_perception.py --listening scores.json ratings.csv results.json --min-gap 5
```

The report compares pairwise order for tracks separated by at least the specified
rating gap. A tied prediction receives half credit. Keep evaluation recordings
separate from recordings used to tune the algorithm. The three demos test stability
and carry no human ratings.

## Local automatic checks

Run the following command from the repository root. No listening panel or
external audio is required.

```sh
pnpm exec tsx scripts/audit_song_energy.ts
```

The audit opens the database configured in `.env` in read-only mode. It uses
`FRKB_BENCHMARK_DATABASE_ROOT` when set, otherwise `FRKB_DEV_DATABASE_URL`.
It reads the ordinary curated and filter library cache in path order, excludes
review and intake folders, and checks each file against its size and modification
time. It uses the saved beat grid and recomputes both energy scores from the audio.
It skips grids outside 20–300 BPM and recordings over 20 minutes. Duplicate files
and identical decoded samples count once. The first usable grid wins, and copies
with a different grid are counted separately in the exclusions. Add `--limit 5`
for a short smoke test on the first five usable recordings.

Each run creates a private directory under `tmp/` containing `report.md` and
`scores.json`. Both can contain track names. All signal transformations stay in
memory. The full-track experiment compares the original with the 150 Hz low-pass
component reduced by 12 dB. The v19 diagnostic also holds the original gain fixed
to isolate the contribution of input normalization. Dynamic grids use the full
audio timeline for these tests.

For fixed grids, each third of a sufficiently long track contributes one 128-beat
excerpt. Shorter tracks contribute one centered excerpt when possible. The checks
cover gain, silence, a local dip, bass, on-beat bass attacks, treble, grid errors
and speed changes. Speed changes include pitch changes. On-beat filtering can also
affect bass instruments. The counts describe model behavior on these recordings.
Excerpts from one song are correlated and cannot establish listener agreement.

For an implementation change that must preserve scoring, keep the two private
`scores.json` files from the runs before and after the change. Compare them with

```sh
pnpm exec tsx scripts/audit_song_energy.ts --compare before/scores.json after/scores.json
pnpm exec vitest run songEnergy realInputFft audioQualityDetection
```

The comparison checks the scan inventory, recording order, audio and grid
identities, full-track outputs and individual excerpt measurements. It ignores
only the whole-track timing fields. An empty audit, missing controls or a
different observation fails the check. A matching report establishes parity
only for the recorded inputs and metrics. The unit tests also compare FFT bins,
window powers, spectral roughness and the response to masked kick attacks.

To replay individual listening corrections, create a CSV with the header
`stronger_sha256,weaker_sha256,metric`. Each row names the stronger and weaker
recording using the ten-character IDs in the report or their full file hashes,
followed by `energy`, `drive` or `groove`. The evaluator checks only those pairs.

```sh
python scripts/evaluate_song_energy_perception.py --pairs scores.json comparisons.csv checks.json
pnpm exec vitest run scripts/lib/songEnergyAudit.spec.ts scripts/lib/songEnergyAuditControls.spec.ts
python scripts/test_evaluate_song_energy_perception.py
```

## Offline input gain experiments

These candidates leave the v19 scoring weights and raw kick envelope intact.
Run them on the `scores.json` from a local audit with complete fixed-grid
recordings. All verify file, PCM and grid identity and reproduce the v19
totals and excerpt measurements before reporting any changes. Dynamic grids
are excluded and counted. The application still uses the original v19 gain.

```sh
pnpm exec tsx scripts/benchmark_song_energy_levels.ts scores.json limit
pnpm exec tsx scripts/benchmark_song_energy_levels.ts scores.json balanced
pnpm exec tsx scripts/benchmark_song_energy_levels.ts scores.json guarded balanced.json
pnpm exec vitest run scripts/lib/songEnergyLevelCandidate.spec.ts scripts/lib/songEnergyBeatContrast.spec.ts scripts/lib/songEnergyRankReview.spec.ts
```

All three measure broadband power and a midrange reference in the same gated
400 ms windows at 32 kHz. Only the gain of the original signal changes.
The reference uses two high-pass stages at 350 Hz and two low-pass stages
at 4 kHz. Its power was about 7–10% of broadband power in the three demos.
`limit` reduces gain by up to 6 dB for shares above 10%. `balanced` targets
8% and also allows up to 4 dB of boost. These two retain the v19 gain limits.
`guarded` uses the same 8% reference but limits boost to 2 dB scaled by
low-frequency modulation. It compares peak and mean 35–150 Hz power in
eight 64 ms bins per overlapping window. Continuous bass alone does not
qualify. The broadband minimum gain applies before trimming, and the maximum
gain and peak cap apply last. This preserves the trim for loud recordings.

For `balanced.json` supply the `comparison.json` generated by the balanced
run. This optional input adds a `pairs.md` review. It checks that both
candidates replay the same v19 observations. It compares raw low-band power
near each beat and half a beat later, repeating the comparison with the
grid shifted by ±24 ms. The metric depends on the original grid and can
also reflect bass notes and syncopation. It is separate from the grid-free
modulation measurement used by the candidate.

The reports compare bass attenuation, original rankings and the same twelve
excerpt controls. These experiments reuse development recordings. A lower
score change under EQ alone cannot establish better listener agreement.

## PGGT listener research

The optional offline check uses Luzie Ahrens (2025), [Pop Groove Ground-Truth
Dataset (PGGT)](https://doi.org/10.14279/depositonce-23940), Steffen Lepa
(contributor), TU Berlin, under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
Use it for noncommercial research only. The local outputs select fields, exclude
incomplete and misaligned rows, and average ratings per stimulus. Keep the data
and derived reports in the ignored `tmp/` directory, outside the application.

Use the [corrected June 2025 table](https://depositonce.tu-berlin.de/bitstreams/4787c535-2357-4d45-a3d7-1609ce46845f/download)
as `tmp/pggt.rds`. The reader verifies its SHA-256 before parsing. It needs Python
with NumPy, pyreadr 0.5.9 and pandas 2.2.3. The tests need only NumPy. Run the
library audit and demo comparison above, then supply their original reports as
`scores.json` and `demo.json`. Use fresh output names on each run.

```sh
pnpm exec tsx scripts/export_song_energy_pggt_catalog.ts scores.json demo.json tmp/catalog.json
python scripts/evaluate_song_energy_pggt.py tmp/pggt.rds tmp/catalog.json scores.json demo.json tmp/pggt-results
pnpm exec vitest run scripts/export_song_energy_pggt_catalog.spec.ts
python scripts/test_evaluate_song_energy_pggt.py
```

The catalog checks each file hash and reads local tags. It sends nothing to a
music service. Matching requires a unique Spotify recording ID, matching artist
and full title including version, and a duration difference of at most two
seconds. A title alone only identifies candidates. The [study](https://doi.org/10.5964/jbdgm.217)
used 30-second excerpts without published start offsets. The report separates
whole-track proxies from comparisons on the exact stimulus. Fewer than three
matching recordings or constant rankings yield no correlation.

The two targets are DGA Drive and EGQ Urge to Move. Both are listener factor
scores. They do not directly measure overall DJ energy. The main analysis uses
one vote per listener and stimulus, at least three listeners per stimulus and
equal weight per stimulus. It also varies the threshold, resamples disjoint
listener panels, and compares each listener with the others on the same items.
The Spotify feature comparisons use only fields already in the dataset. They
provide context for interpreting the targets independently of FRKB.
