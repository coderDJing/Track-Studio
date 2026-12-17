<div align="center">
  <img src="./docs/public/assets/icon.webp" alt="Track Studio icon" width="88">
  <h1>Track Studio</h1>
  <p>Organize real audio files. Preview, analyze, and prepare music in one desktop workspace.</p>
  <p><a href="./README.md">English</a> · <a href="./readme/README_CN.md">简体中文</a></p>
  <p><a href="https://github.com/coderDJing/Track-Studio/releases/latest">Download</a> · <a href="https://coderDJing.github.io/Track-Studio/">Website</a> · <a href="./docs/en/features.md">All features</a></p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="./docs/public/assets/softwareScreenshot_light.webp">
    <img src="./docs/public/assets/softwareScreenshot.webp" alt="Track Studio dual-deck workspace showing EDM Detection Mode synced with Electrodoodle at 128 BPM above the Dance Selections playlist" width="960">
  </picture>
  <br>
  <sub>Main workspace: dual-deck Beat Sync with outer phrase rails and Hot Cues above the library table with waveform previews, My Tags, and analysis locks.</sub>
</p>

Track Studio helps DJs and music collectors organize large collections without losing track of the files on disk. Library and playlist changes follow the real audio files, so the result remains usable outside the app.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="./docs/public/assets/mixtapeScreenshot_light.webp">
    <img src="./docs/public/assets/mixtapeScreenshot.webp" alt="Mixtape Studio showing a 16-bar transition across two main decks, sample lanes, an expanded BPM tempo lane, and the Transition Inspector" width="960">
  </picture>
  <br>
  <sub>Mixtape Studio: two main decks with a 16-bar volume and low-EQ crossover, built-in transition SFX on sample lanes, a master BPM ramp, and the Transition Inspector. Demo tracks by <a href="https://incompetech.com/">Kevin MacLeod</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>).</sub>
</p>

## Download

Get the latest [Windows and macOS installers](https://github.com/coderDJing/Track-Studio/releases/latest), or visit the [website](https://coderDJing.github.io/Track-Studio/).

- **Windows:** 10 or later (x64). The installer upgrades an existing installation in place.
- **macOS:** 12 or later, signed with a Developer ID certificate and notarized by Apple. Intel Mac support is planned through summer 2027.
- No official Linux release.

macOS installs from 1.2.8 onward update in place: check for updates, download, and the app installs the new build and restarts. Coming from 1.2.7 or earlier, replace the app once by hand (quit the old version, drag Track Studio into Applications, choose Replace); after that, updates stay inside the app. Large components—the shared analysis runtime, Stem models (`htdemucs` and optional `htdemucs_ft`), and the rekordbox support runtime—download on demand so the installer stays small.

Already using FRKB? Track Studio keeps the same installation, settings, and music library.

## What You Can Do

- **Organize real files:** Build Filter, Curated, and SET playlists; stage tracks across libraries in the Crate; build smart playlists with AND/OR rule groups, negation, and relative dates; group tracks with My Tags; move or merge libraries; and restore deleted tracks from the recycle bin (even when the original playlist was renamed or moved, or to another target playlist).
- **Plan and check SETs:** Paste a tracklist to match local files, import rekordbox USB playlists, auto-order with locked blocks, run full-decode pre-gig checks, locate every SET containing a track, and share offline `.frkbset` packages or numbered folders with M3U8 playlists.
- **Deduplicate, analyze, and tag:** Match duplicates by audio content, analyze BPM, beat grids, key, psychoacoustic energy, and DJ sections, lock finished analysis, inspect suspected fake lossless/high-bitrate files, and run Collection Health checks (including duplicate cue merging, genre-spelling cleanup, and cover previews). Fill metadata and artwork via AcoustID, MusicBrainz, Discogs, or filenames.
- **Repair BPM drift:** Analyze selected local tracks and correct drifting audio to a chosen steady BPM. Save a new version or overwrite the original after verification.
- **Pull in NetEase Cloud Music and QQ Music:** Sign in via QR code inside the app to browse liked tracks, your own and saved playlists, and saved albums. Audition streams, download locally (up to master on NetEase or best available/FLAC on QQ Music), manage playlists and downloads, and copy into Filter, Curated, SET, or Mixtape with fingerprint matching to skip duplicates.
- **Browse iCloud Drive (macOS):** Browse and audition audio files in iCloud Drive, copy tracks between iCloud Drive and your local library, and remove local downloads to free space.
- **Choose compatible tracks:** Filter with a Camelot key wheel, match the current Master deck's key, and use Find Next Track in dual-deck mode with overview-waveform auditioning. Keep sorting, columns, and filters per playlist, and check the total duration of selected tracks.
- **Listen and edit:** Browse RGB waveforms with outer phrase rails, audition two decks side by side with default Beat Sync, `-6 LUFS` R128 auto-gain, and `±12` semitone pitch shift, record mixes to WAV, and edit single-track audio (including saving pitch shifts and shifting all cues and loops together).
- **Work with DJ libraries and USB drives:** Browse and edit Rekordbox desktop and USB, Engine DJ desktop and USB, Serato, and Traktor libraries. On Rekordbox USB, merge/sync Device Library and OneLibrary with conflict review, browse and import `PIONEER REC` recordings, and follow the drive's waveform style. Re-analyze tracks on Rekordbox and Engine DJ USB drives into `.frkb/analysis/` and write beat grids, key, and comment tag blocks back to the device; browse performance history and import direct USB sessions into SETs.
- **Sync across devices:** Sync both the Curated library and the SET library (including folder trees, audio, analysis, per-slot Hot Cues, locked blocks, and analysis locks) along with fingerprints and curated artists.
- **Build mixes in Mixtape Studio:** Arrange sets across two main deck lanes plus up to 10 sample lanes and a voiceover/input lane, with timeline, tracklist, and cover-carousel views. Use Harmonize ordering, 19 transition presets, clash/gap/health checks, 53 built-in DJ FX, a stereo VST3 rack (Windows and macOS), master bus loudness targets (`−7.5` to `−16 LUFS`), and built-in transition SFX. Export WAV, FLAC, MP3, 1080p MP4 video, seamless per-track slices, Deck/4-stem buses, `.frkbmix` portable archives, and DAW/DJ sets (Ableton Live `.als`, Rekordbox XML, Engine DJ, Traktor NML, VirtualDJ XML, Serato Crate, M3U8, CUE, CSV, and chapters). Separate single tracks into 4 stems (vocals, drums, bass, other) via Demucs and export WAV.

See the [complete feature guide](./docs/en/features.md) for workflows, supported formats, and the full capability list.

## Development

```bash
pnpm install
pnpm run dev
pnpm run build:win # Windows
pnpm run build:mac # macOS
```

To build the Rust native module separately:

```bash
pnpm add -g @napi-rs/cli
cd rust_package
napi build --platform --release
```

## Project and Contribution

Track Studio grew out of a DJ workflow: sort music quickly, hear it, move the real files, and keep the library useful outside the app. Issues, feature suggestions, and pull requests are welcome.

- [Planned work](./backlog.md)
- [Cloud sync backend (FRKB-API)](https://github.com/coderDJing/FRKB-API)
- **License:** Project code by CoderDJing uses the [PolyForm Noncommercial License 1.0.0](./LICENSE). Packaged builds include GPL/LGPL components; see [third-party notices](./THIRD_PARTY_NOTICES.md).

## Sponsors

Thanks to everyone supporting Track Studio:

- DJ VISC
