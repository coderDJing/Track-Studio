# Third-Party Notices

This project includes third-party software, derived logic, and bundled binary
runtime assets. These notices are provided to describe the current repository
and packaged application license boundaries.

FRKB source code written by CoderDJing is licensed under the MIT License in
`LICENSE`. Third-party code remains under its original license. The current
packaged application includes GPL components, so redistribution of the combined
packaged application must comply with GPL-3.0-or-later as well as the
component licenses below.

## Dynamic beat grid DBN decoder

The TypeScript decoder in `src/shared/dynamicBeatGridDbn.ts` adapts
[audiorective dbn.ts](https://github.com/rytho-ai/audiorective/blob/f7f160c7e6f459564b00b67c32288a891e6c4ed3/packages/analysis/src/beat-this/dbn.ts).
It uses the project frame rate and reports the detected meter.

MIT License

Copyright (c) 2026 audiorective

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The decoder is derived from [madmom source code](https://github.com/CPJKU/madmom/blob/27f032e8947204902c675e5e341a3faf5dc86dae/LICENSE).
The decoder uses no madmom data or trained models.

Copyright (c) 2012-2014 Department of Computational Perception,
Johannes Kepler University, Linz, Austria and Austrian Research Institute for
Artificial Intelligence (OFAI), Vienna, Austria.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## Dynamic beat grid local pulse

The TypeScript local pulse tracker implements the predominant local pulse method
of Grosche and Müller (2011) using a sliding DFT on beat probabilities. The
reference implementation for comparison was
[librosa.beat.plp 0.11.0](https://github.com/librosa/librosa/blob/0.11.0/librosa/beat.py).
The local validation windows follow the 16-second window and 4-second step
described by [beatgrid](https://github.com/tha23rd/beatgrid/blob/ae25ffbdab6539fcdfafe74ed83865721c857cc1/crates/beatgrid/src/segments.rs).
The tracker does not bundle the beatgrid library or use a Python runtime for PLP.

Copyright (c) 2013--2023, librosa development team.

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT,
OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE,
DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS
ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS
SOFTWARE.

## Mixtape VST3 host

The standalone audio helper uses [vst3-host](https://github.com/HelgeSverre/rust-vst3-host)
0.12.0 and the [vst3 Rust bindings](https://github.com/coupler-rs/vst3-rs) 0.3.0.
The MIT license texts accompany the helper in `vst-host/vst3-host.LICENSE` and
`vst-host/vst3.LICENSE`. The editor window uses [winit](https://github.com/rust-windowing/winit)
0.30.13 under Apache-2.0, included in `vst-host/winit.LICENSE`. Third-party
effects are supplied by the user.

## QMC2

The QQ Music download importer uses Jixun Wu's `qmc2-crypto` library and its
`tc_tea` dependency under the MIT license. The native module builds the library
from the copy in [bczhc/qmc-dec](https://github.com/bczhc/qmc-dec/tree/12d758a6a08635b4ab85b6dca05025fdbcc26520/third_party/qmc2-rust).

Copyright (c) 2021 Jixun Wu

Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.

## QM DSP Library

- Project: QM DSP Library (Queen Mary University of London)
- Repository path: `rust_package/native/qm`
- Source: QM DSP sources as vendored through the Mixxx source tree
- License: GPL-2.0-or-later
- Current use: key detection through `GetKeyMode` and supporting DSP classes.
  The files are compiled into `rust_package` by `rust_package/build.rs` and
  called from the `analyzeKeyFromPcm` native binding.

## KissFFT

- Project: KissFFT
- Repository paths:
  - `rust_package/native/qm/ext/kissfft`
  - `rust_package/native/chromaprint/kissfft`
- Source: https://github.com/mborgerding/kissfft
- License: BSD-3-Clause
- Current use: FFT backend for QM DSP and Chromaprint code paths.

## FFmpeg

- Project: FFmpeg
- Repository paths:
  - `vendor/ffmpeg`
  - `rust_package/native/ffmpeg`
- Source: https://ffmpeg.org/
- Windows build source: https://github.com/BtbN/FFmpeg-Builds
- macOS executable build source: https://ffmpeg.martin-riedl.de/
- macOS executables use the pinned 9.0.2 static builds for arm64 and Intel,
  with archive SHA-256 values recorded in `scripts/lib/macos-media-tools.mjs`.
  Both report GPL version 3 or later; the Homebrew libraries are separate native build inputs.
- Current bundled Windows build: GPL-3.0-or-later. The bundled
  `vendor/ffmpeg/win32-x64/ffmpeg.exe` reports `--enable-gpl --enable-version3`
  and `ffmpeg -L` reports GNU GPL version 3 or later.
- Current use: packaged FFmpeg/FFprobe binaries and FFmpeg libraries used by
  native decode/fingerprint paths.

## Rubber Band Library

- Project: Rubber Band Library and `@ainsej/rubberband-wasm`
- Repository paths:
  - `rust_package/native/r3_stretch`
  - `src/renderer/src/workers/mixtapeTransportR3.worklet.js`
  - packaged dependency in `node_modules`
- Sources:
  - https://breakfastquay.com/rubberband/
  - https://github.com/ains/rubberband-wasm
- License: GPL-2.0
- Current use: R3 tempo/pitch processing in native and renderer audio paths.

## Chromaprint

- Project: Chromaprint
- Repository path: `rust_package/native/chromaprint`
- Source: https://acoustid.org/chromaprint
- License: Chromaprint's own source is MIT. The vendored
  `rust_package/native/chromaprint/LICENSE.md` states that the bundled project
  should be considered LGPL-2.1 as a whole because it includes FFmpeg-derived
  code.
- Current use: acoustic fingerprint generation.

## Demucs and Beat-This Runtime Assets

- Repository paths:
  - `vendor/demucs`
  - `scripts/beat_this_*.py`
- Current use: stem separation and beat-grid analysis runtime support.
- Base Demucs weights (`htdemucs` and `mdx_extra_q`) are distributed unchanged
  through the project's `demucs-base-model-assets` resource release. Original
  source URLs and pinned SHA-256 values are retained in
  `scripts/demucs-model-manifest.json`; the resource release also includes the
  upstream Demucs MIT license and checksum list.
- Base weights are downloaded when their Stem model is first selected; they are
  excluded from Windows and macOS application installers.
- Notes: The downloadable Python runtimes and site-packages include multiple
  third-party packages with their own licenses. Notable license families in the
  current bundled runtime include MIT, BSD, Apache-2.0, MPL-2.0, LGPL, and Intel
  runtime licenses. The package license files are retained under the bundled
  `vendor/demucs/**/Lib/site-packages/**.dist-info` and runtime license paths.

## Rekordbox Desktop Runtime

- Repository path: `vendor/rekordbox-desktop-runtime`
- Current use: Python runtime and Python packages used by the Rekordbox desktop
  library bridge.
- Distribution: Downloaded on demand from the project's `rekordbox-runtime-assets`
  resource release, separately for Windows x64, macOS arm64, and macOS x64.
  Application installers retain the small bridge scripts, without the Python runtime.
- Notes: The downloadable runtime and site-packages include third-party packages
  with their own licenses. License files are retained under the distributed
  `vendor/rekordbox-desktop-runtime/**/Lib/site-packages/**.dist-info` and
  runtime license paths.

## JavaScript and Rust Package Dependencies

- Current production JavaScript dependency licenses include MIT, BSD, ISC,
  Apache-2.0, MPL-2.0-or-Apache-2.0, Python-2.0, and LGPL-2.1 families.
- Current Rust crate dependency licenses include MIT, Apache-2.0, BSD, ISC,
  MPL-2.0, Zlib, Unlicense, and compatible dual-license expressions.
- Dependency package metadata and license files are retained in the lockfiles,
  package metadata, Cargo metadata, and installed dependency folders.

## MSAF Spectral Clustering Derived Logic

- Project: Music Structure Analysis Framework (`urinieto/msaf`)
- Source: https://github.com/urinieto/msaf/tree/main/msaf/algorithms/scluster
- MSAF project license: MIT, Copyright (c) 2016 Oriol Nieto
- The upstream `scluster/main2.py` identifies the original Laplacian
  segmentation code as Brian McFee code under the ISC license.
- Current use: the FRKB TypeScript song-structure implementation follows the
  McFee/Ellis spectral-clustering pipeline used by MSAF, adapted to FRKB
  beat-aligned waveform features and semantic EDM section decoding.

MIT notice for MSAF:

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions: The above copyright
> notice and this permission notice shall be included in all copies or
> substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
> WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
> THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
> FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
> TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
> THE USE OR OTHER DEALINGS IN THE SOFTWARE.

ISC notice for the original Laplacian segmentation implementation:

> Copyright (c) Brian McFee. Permission to use, copy, modify, and/or distribute
> this software for any purpose with or without fee is hereby granted, provided
> that the above copyright notice and this permission notice appear in all
> copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL
> WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
> MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
> SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER
> RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
> NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE
> USE OR PERFORMANCE OF THIS SOFTWARE.

## Compatibility Naming

Some FRKB internal types and cache names still use `Mixxx` as a compatibility
or historical waveform label. The current repository audit found no vendored
Mixxx source file outside the QM DSP source provenance described above. Those
internal names do not by themselves relicense FRKB-owned source code.

## node-taglib-sharp

Track Studio uses [node-taglib-sharp](https://github.com/benrr101/node-taglib-sharp) to edit genre tags in local audio files. The package is distributed under LGPL-2.1-or-later and includes its license.

## ClubCraft Studio

The Mixtape Studio initial mix points, default transition length, tempo modes, transition presets, envelope interpolation, transition effects, CUE entries, sample effects, integrated loudness measurement, and master limiter are adapted from `crates/core/src/planner.rs`, `crates/core/src/timeline.rs`, `crates/core/src/mix.rs`, `crates/app/src/live/adapter.rs`, `crates/engine/src/fx.rs`, `crates/engine/src/mixer.rs`, `crates/analysis/src/loudness.rs`, `crates/analysis/src/dsp.rs`, and `crates/engine/src/dsp.rs` at ClubCraft commit `9afec47d3a8c7da03a6e0fb5ab3cb95f58a954be`. The timeline geometry, curve selector, bend handles, and transition panel arrangement are adapted from `crates/app/src/studio_timeline.rs`, `crates/app/src/curve_edit.rs`, and `crates/app/src/studio_transition.rs` at the same commit.

```text
MIT License

Copyright (c) 2026 The ClubCraft contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
