<div align="center">
  <img src="./docs/public/assets/icon.webp" alt="Track Studio icon" width="88">
  <h1>Track Studio</h1>
  <p>Organize real audio files. Preview, analyze, and prepare music in one desktop workspace.</p>
  <p><a href="./README.md">English</a> · <a href="./readme/README_CN.md">简体中文</a></p>
  <p><a href="https://github.com/coderDJing/Track-Studio/releases/latest">Download</a> · <a href="https://coderdjing.github.io/Track-Studio/en/">Website</a> · <a href="https://coderdjing.github.io/Track-Studio/en/features">All features</a></p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="./docs/public/assets/softwareScreenshot_light.webp">
    <img src="./docs/public/assets/softwareScreenshot.webp" alt="Track Studio dual-deck workspace showing EDM Detection Mode synced with Electrodoodle at 128 BPM above the Dance Selections playlist" width="960">
  </picture>
  <br>
  <sub>Main workspace: dual-deck Beat Sync with outer phrase rails and Hot Cues above the library table with waveform previews, My Tags, and analysis locks.</sub>
</p>

Track Studio helps DJs and collectors organize audio files on disk, so the folders stay usable outside the app. Pick the tracks you want to play, find a bridge between them and try the transitions on two decks.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="./docs/public/assets/mixtapeScreenshot_light.webp">
    <img src="./docs/public/assets/mixtapeScreenshot.webp" alt="Mixtape Studio showing a 16-bar transition across two main decks, sample lanes, an expanded BPM tempo lane, and the Transition Inspector" width="960">
  </picture>
  <br>
  <sub>Mixtape Studio: two main decks with a 16-bar volume and low-EQ crossover, built-in transition SFX on sample lanes, a master BPM ramp, and the Transition Inspector. Demo tracks by <a href="https://incompetech.com/">Kevin MacLeod</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>).</sub>
</p>

## Download

Get the latest [Windows and macOS installers](https://github.com/coderDJing/Track-Studio/releases/latest), or visit the [website](https://coderdjing.github.io/Track-Studio/en/).

- **Windows:** 10 or later (x64). The installer upgrades an existing installation in place.
- **macOS:** 12 or later, signed with a Developer ID certificate and notarized by Apple. Intel Mac support is planned through summer 2027.
- No official Linux release.

macOS installs from 1.2.8 onward update in place: check for updates, download, and the app installs the new build and restarts. Coming from 1.2.7 or earlier, replace the app once by hand (quit the old version, drag Track Studio into Applications, choose Replace); after that, updates stay inside the app. Large components—the shared analysis runtime, Stem models (`htdemucs` and optional `htdemucs_ft`), and the rekordbox support runtime—download on demand so the installer stays small.

Already using FRKB? Track Studio keeps the same installation, settings, and music library.

## What You Can Do

- **Organize real files** in Filter and Curated playlists. Collect tracks across libraries in the Crate and group them with My Tags. Smart playlists show match counts and support AND/OR groups, negation and relative dates. Move or merge libraries, and restore files from the recycle bin to the original playlist or another destination.
- **Plan a SET** by pasting a tracklist to match local files or importing a rekordbox USB playlist into a new or existing SET. Lock the opener, closer or a run of tracks, then auto-order the rest. Use [Bridge tracks](https://coderdjing.github.io/Track-Studio/en/features#set-bridge) to find transitions between must-plays in the SET or your Curated library.
- **Keep cues separate** for each entry, even when the same track appears twice. Choose which tracks inherit Hot Cues, Memory Cues and loops. Find every SET that uses a track and remove duplicate entries without deleting the original audio.
- **Check the SET before a gig** by decoding each file end to end. Share an offline `.frkbset` package or a folder of numbered tracks with an M3U8 playlist.
- **Analyze tempo, key, energy and song sections.** Try the experimental Dynamic beat grid for tracks that change tempo. Review flagged beats before syncing or exporting, then lock your analysis. Choose smoother playback or faster batch processing while you work.
- **Clean up your library.** Match duplicates by audio content and check for suspected fake lossless or high-bitrate files. Use Collection Health to merge cues, standardize genre names and preview artwork. Fill missing tags and covers via AcoustID, MusicBrainz, Discogs or filenames.
- **Repair BPM drift:** Analyze selected local tracks and correct drifting audio to a chosen steady BPM. Save a new version or overwrite the original after verification.
- **Pull in NetEase Cloud Music and QQ Music:** Sign in via QR code inside the app to browse liked tracks, your own and saved playlists, and saved albums. Audition streams, download locally (up to master on NetEase or best available/FLAC on QQ Music), manage playlists and downloads, and copy into Filter, Curated, SET, or Mixtape with fingerprint matching to skip duplicates.
- **Browse iCloud Drive (macOS):** Browse and audition audio files in iCloud Drive, copy tracks between iCloud Drive and your local library, and remove local downloads to free space.
- **Choose compatible tracks:** Filter with a Camelot key wheel, match the current Master deck's key, and use Find Next Track in dual-deck mode with overview-waveform auditioning. Keep sorting, columns, and filters per playlist, and check the total duration of selected tracks.
- **Listen and edit:** Browse RGB waveforms with outer phrase rails, audition two decks side by side with default Beat Sync, `-6 LUFS` R128 auto-gain, and `±12` semitone pitch shift, record mixes to WAV, and edit single-track audio (including saving pitch shifts and shifting all cues and loops together).
- **Work with DJ libraries and USB drives** from rekordbox and Engine DJ, plus Serato and Traktor libraries. Click a folder name to see tracks from all its playlists and subfolders. On rekordbox USB, merge/sync Device Library and OneLibrary with conflict review, browse and import `PIONEER REC` recordings, and follow the drive's waveform style. Re-analyze tracks on Rekordbox and Engine DJ USB drives into `.frkb/analysis/` and write beat grids, key, and comment tag blocks back to the device. Browse performance history and import direct USB sessions into SETs.
- **Sync across devices:** Sync both the Curated library and the SET library (including folder trees, audio, analysis, per-slot Hot Cues, locked blocks, and analysis locks) along with fingerprints and curated artists.
- **Build mixes in Mixtape Studio:** Arrange sets across two main deck lanes plus up to 10 sample lanes and a voiceover/input lane, with timeline, tracklist, and cover-carousel views. Use Harmonize ordering, 19 transition presets, clash/gap/health checks, 53 built-in DJ FX, a stereo VST3 rack (Windows and macOS), master bus loudness targets (`−7.5` to `−16 LUFS`), and built-in transition SFX. Export WAV, FLAC, MP3, 1080p MP4 video, seamless per-track slices, Deck/4-stem buses, `.frkbmix` portable archives, and DAW/DJ sets (Ableton Live `.als`, Rekordbox XML, Engine DJ, Traktor NML, VirtualDJ XML, Serato Crate, M3U8, CUE, CSV, and chapters). Separate single tracks into 4 stems (vocals, drums, bass, other) via Demucs and export WAV.

See the [illustrated feature guide](https://coderdjing.github.io/Track-Studio/en/features) for workflows and supported formats.

## Development

On macOS, install Homebrew FFmpeg (`brew install ffmpeg`) before the first build. See the [macOS setup guide (Chinese)](./docs/development/macos-local-build.md) for prerequisites and troubleshooting.

```bash
pnpm install
pnpm run dev
pnpm run build:win # Windows
pnpm run build:mac # macOS
```

To prepare the Rust module separately, run the release build check from the repository root. It sets up the native dependencies and compiles the module when needed.

```bash
pnpm run rust-package:ensure:package
```

## Project and Contribution

Track Studio grew out of a DJ workflow: sort music quickly, hear it, move the real files, and keep the library useful outside the app. Issues, feature suggestions, and pull requests are welcome.

- [Planned work](./backlog.md)
- [Cloud sync backend (FRKB-API)](https://github.com/coderDJing/FRKB-API)
- **License:** Project code by CoderDJing uses the [PolyForm Noncommercial License 1.0.0](./LICENSE). Packaged builds include GPL/LGPL components; see [third-party notices](./THIRD_PARTY_NOTICES.md).

## Sponsors

Thanks to everyone supporting Track Studio:

- DJ VISC
