# Song energy analyzer architecture & model asset history

As of algorithm version 17+ (current: version 18, `psychoacoustic-beatgrid-v18`), Track Studio computes song energy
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
- **Versions 17–18 (`psychoacoustic-beatgrid-v18`, Current)**:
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
