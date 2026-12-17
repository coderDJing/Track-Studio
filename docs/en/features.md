---
title: DJ Library, Dual Decks & Mixtape Features
description: Explore playlist deduplication, smart playlists, Crate staging, BPM and beatgrids, dual-deck Beat Sync, Mixtape mixing and stems, and integration with rekordbox, Engine DJ, Serato, and Traktor.
---

# Track Studio Features

A detailed reference for Track Studio’s library, playback, analysis, and preparation tools. [简体中文](../features.md)

## Library Organization

- **Real file management**: Track Studio manages the audio files themselves, so playlists and library folders stay reflected on disk.
- **Filter and Curated libraries**: A two-stage DJ workflow for fast triage and long-term selection.
- **SET playlists**: Prepare performance sets as mapping-based playlists supporting duplicate entries, stable track indices, drag reordering, and deletion protection for referenced source tracks. Estimate **SET duration** in playlist order, using Hot Cues as start and end points when available.
- **SET auto-order and locked blocks**: Preview orderings in a background worker with 5 modes (steady, raise, lower, peak, wave), 3 priorities (balanced, harmonic, tempo/energy), and 3 harmony options (auto, fuzzy, mood), plus optional keep-last, undo, and remembered view. Lock `2+` contiguous tracks into a **locked block** so their internal order stays intact while the block moves together.
- **Paste tracklist to create a SET**: Paste plain-text tracklists (strips numbering, tries `Artist - Title` and `Title - Artist`, detects version/remix labels) to match against **Filter and Curated libraries only**. Review rows grouped as matched, choose, version mismatch, or missing before creating a new SET with analysis snapshots.
- **Locate track in SETs**: Available on local and DJ tracks to inspect every SET playlist and position containing a track, matching by path, NetEase song ID, iCloud relative path, and SHA-256 verification for custody copies.
- **SET pre-gig check**: Runs bundled FFmpeg full-frame decoding across the SET (deduplicating identical paths) to report pending (undownloaded NetEase/QQ) tracks, missing files, unreadable files, and decode errors (with approximate failure timestamps). Supports cancel, progress feedback, and jumping to the track.
- **Offline SET packages (`.frkbset`)**: Export and import `.frkbset` folder packages containing `audio/`, `analysis/`, waveforms, and a SHA-256-verified manifest (stripping machine-local fields while **preserving locked blocks**). Import offers optional deletion of the source package afterward.
- **Crate (global staging)**: Collect tracks across local playlists, the recycle bin, recordings, external playlists, NetEase, QQ Music, iCloud, and DJ libraries (including USB). Drag items in and out (move, copy, restore, import, add to SET/Mixtape, load to player/decks/edit mode, move to recycle bin, or copy to iCloud), toggle **Remove on drop**, see active playback indicators, and clear with confirmation. Toggle visibility under Settings → General.
- **Smart playlists**: Supported across 4 local libraries (Filter, Curated, SET, Mixtape—whole library or selected folders/playlists) and 5 DJ sources (Rekordbox desktop, Serato, Traktor, Engine DJ, and USB libraries, showing an offline prompt when disconnected). Supports AND conditions inside rule groups, OR across groups, per-condition **negation**, and **relative dates** (last 7/30 days or custom days), with independent column layouts and sorting per smart playlist. Filter/Curated/SET smart playlists support folder export (optional numbering and M3U8/WPL), writing to DJ playlists, Rekordbox XML export, adding to Mixtape, and batch tag/rename/convert/analysis actions; track interactions include player linkage, delete-all-above, and dragging tracks to the playlist tree (DJ smart playlists do not export).
- **My Tags and comments**: Organize custom tags into groups (matching rekordbox's 4-group limit), pin the panel to the right sidebar, assign single-letter shortcuts, batch-edit multiple tracks, and filter by tags in lists and smart playlists. Import tags from rekordbox or extract `#tag` / `＃tag` hashtags from file comments (ignoring musical keys like `C#minor` and URL fragments) with per-term mapping. A **Comment** column is available (hidden by default) and text-filterable.
- **Recently imported and linked versions**: Filter library playlists can inspect and jump to tracks by recent import batches. Filter and Curated libraries automatically link source tracks with derived outputs from audio edits, conversions, BPM drift repair, and Stem exports, preserving links across moves and renames.
- **Merge and move Track Studio libraries**: Merge another Track Studio library (playlists, tracks, analysis, SET, and Mixtape, or Curated only) into the current one without modifying the source, checking integrity and disk space first and keeping same-name playlists on both sides. Relocate the current library to a new folder across the same disk or another disk with resume support, or open the folder from Settings.
- **Playlist-specific settings and two-playlist browsing**: Save sorting, column layouts, and filters per playlist without losing them when returning to shared settings. Open another playlist on the left or right while preserving position and selection, showing per-pane selection counts and total selected duration. Sort the playlist tree by name, track count, or manual order.
- **Ghost-card drag and drop**: Rebuilt ghost-card visuals with drop-target feedback, auto-avoidance, and edge auto-scrolling across the song list, playlist tree, and SET auto-order dialog. Hold Ctrl/Option to drag copies out to Explorer/Finder.
- **Safe recycle bin**: Deleted and deduplicated tracks go to Track Studio's recycle bin. Restore tracks original playlists by folder UUID—so it follows **renamed or moved original playlists**—or restore into an **alternate target playlist** in Filter or Curated.
- **Playlist cleanup tools**: Clear playlists with progress feedback, batch-rename tracks, clean missing external-library records, and keep selection counts visible.
- **Collection health**: Open from a library's context menu to run 7 checks: low bitrate, damaged or undecodable files, missing artwork, inconsistent album tags, incomplete albums, possible duplicate audio, and **genre spelling merge** (Filter and Curated libraries). Incomplete albums rely strictly on track numbers and totals, adding official titles only on a unique release match; damaged-file results are reused while unchanged; candidate covers can be **previewed before writing**; duplicate audio supports time-basis-aligned **Hot Cue / Memory Cue comparison, short WAV audition, and per-conflict merging** (keep, replace, or free slot).
- **Portable library state**: Library data can be moved with the music collection for use across devices.

## Deduplication, Analysis, And Metadata

When the same recording has different tags or cover art, see [how to find duplicate audio in a DJ playlist](./guides/playlist-deduplication.md).

- **Song deduplication and playlist fingerprint scan**: Detect duplicates by content hash (ignoring metadata such as cover art, title, and artist) or whole-file hash, and move duplicates in a playlist to the recycle bin in one pass.
- **BPM and beat-grid analysis**: Analyze tempo and grid placement, tap BPM manually, restore system-analyzed BPM, and apply stricter grid candidate rules for difficult tracks.
- **Grid quality badge and confirmation**: Shows a badge next to questionable BPM values; hover for details and timestamps. **Click to confirm and dismiss** (with an undo notice); the badge automatically reappears if BPM, grid, offset, or the underlying reason changes.
- **BPM drift repair**: Select local tracks and choose Repair BPM drift. Analyze the full track, confirm the beat interpretation and target BPM, then correct the audio to a steady tempo. Save copies in the current playlist or overwrite originals after verification, choosing 24-bit WAV or a supported original format (lossy formats are re-encoded; ambiguous beats require individual confirmation).
- **Key analysis**: Uses fast template matching by default, with an optional neural-network method. Display results in Classic (`C#m`) or Camelot (`1A/1B`) notation.
- **Psychoacoustic energy and section analysis**: Uses the `psychoacoustic-beatgrid-v18` psychoacoustic model (no ONNX required), exposing 13 score fields in list columns and the collapsible right-side **Track Info & Energy Analysis panel** (**Overall Energy** and **Dancefloor Energy** shown by default, plus groove, activity, driving, body energy, high-energy coverage, drop impact, breakdown contrast, peak energy, dynamic range, danceability, and confidence). The rewritten section engine outputs unified DJ labels (`INTRO`, `GROOVE`, `BUILD`, `DROP`, `BREAKDOWN`, `BRIDGE`, `OUTRO`) usable for range playback; USB tracks without an FRKB structure overlay fall back to native rekordbox phrase data.
- **Audio quality detection**: Read-only single-track check (does not alter files) available on local playlists, DJ libraries, iCloud, and downloaded QQ Music tracks. Decodes up to 24 seconds (centered around ~35% of duration to avoid fades; full track if ≤ 25 s) via bundled FFmpeg, evaluating FFT spectrum and effective bit depth for **4 checks**: fake lossless, fake high bitrate, fake hi-res, and fake 24-bit, with per-check verdicts and a spectrum chart showing the high-frequency cutoff marker.
- **Analysis lock, priority, and progress**: Lock finished analysis on local and USB tracks (not read-only Rekordbox desktop) to protect against re-analysis or clears (synced via SET cloud sync). Queue selected tracks for **batch priority analysis** at the front of the queue. Track-level analysis progress displays inline as a **circular progress ring**, alongside jumping to the first unanalyzed track from the status bar and manual analysis control.
- **Fingerprint library and external caches**: Build a reusable fingerprint library from selected libraries. Serato, Traktor, and ordinary external tracks reuse local analysis caches, while Rekordbox and Engine DJ USB re-analysis persists inside `<USB>/.frkb/analysis/` (Rekordbox desktop stays read-only with no re-analysis).
- **Metadata editing and online fill**: Edit tags and cover art with MusicBrainz search, AcoustID/Chromaprint fingerprinting, Discogs release candidates (label/catalog number/styles), and batch auto-fill. Official builds include the bundled AcoustID app key; enter your **personal AcoustID key** in Settings to enable fingerprint lookup (both are required together; without a personal key, lookup falls back to title/artist search).
- **Fill tags and prefill search from filename**: Split filenames strictly on ` - ` into **artist** and **title** only, with preview and file-revision verification. Auto-fill and metadata search dialogs can also prefill queries from the filename.
- **Fill similarity confirmation and version review**: Batch fill scores candidates on title, artist, duration, and fingerprint agreement (year is light; album match is not required). By default, ≥ 96% writes immediately with field diffs in the report, 60%–95% enters a confirmation queue, and below 60% is shown only (thresholds and preferred source are configurable under Settings → Analysis & Fingerprints). Conflicting versions (such as Extended vs Radio) can be **reviewed track by track** across fields and artwork inside the batch summary before writing.
- **Native Chromaprint fingerprinting**: AcoustID fingerprint generation runs through the native module for lower overhead.

## Playback And Waveforms

- **Wide format playback**: Built-in media tooling supports common and professional audio formats out of the box.
- **Selectable playback range**: Audition a chosen section when checking tracks quickly.
- **Browser-mode mini player**: Pop out a compact player from browser mode with range playback, waveform seeking, cover actions, and deleting tracks above the current song.
- **Output device selection**: Route audio to a chosen output device or follow the system default.
- **RGB waveforms and follow-USB style**: Unified three-band gradient waveforms with peak-adjusted saturation and half/full height options. In Settings, follow the USB drive's style (reads `PIONEER/DEVSETTING.DAT`) or pick RGB, BLUE, or 3Band.
- **Large waveform browsing and caches**: Smooth seeking, cue placement, and grid inspection backed by surface-specific caches for fast repeat opening.
- **Single-track audio editing**: Cut, copy, paste, and repeat audio with undo and redo; **save `±12` semitone pitch shifts** (part of undo checkpoints, automatically updating the displayed key); and **shift all Cues and Loops together** (pick a reference cue, enter a bounds-checked millisecond offset, audition before/after, apply in one undo step). Overwrite the original or save as a new version.
- **Title-bar audio visualization**: Monitor playback energy in the title bar without losing workspace area.
- **File association and global shortcuts**: Open supported audio files from the OS for temporary audition without importing; control playback while minimized and configure global show/hide shortcuts.

## Dual-Deck Browse Mode

- **Side-by-side auditioning**: Compare two tracks in a DJ mixer-style layout with transport controls, waveforms, Hot Cues, Memory Cues, Loops, Quantize, and beat-grid tools.
- **Outer phrase rail and boundary guides**: Displays phrase segments outside the detail waveform (with active/fill segments and hover tooltips) plus vertical boundary guide lines.
- **Hot Cue shortcuts and temporary cue**: Press `1–8` (main keyboard or numpad) for Deck A (top) Hot Cues, and `Shift + 1–8` (main keyboard only) for Deck B (bottom) Hot Cues. Temporary cue markers appear on overview waveforms in both dual-deck and edit modes.
- **Find Next Track**: Matches candidates from the currently open playlist against the reference deck by tempo range (`±3%`, `±6%`, `±10%`), energy direction (steady/raise/lower), key compatibility, double/half-time, and **hide played**. Results include an **overview waveform** with click-to-audition and Hot Cue auditioning.
- **Pitch shift auditioning**: Shift playback by `±12` integer semitones, showing original and transposed keys, with hold-to-audition original and one-click reset (never alters source files).
- **Mixer controls**: Independent deck volume faders, channel controls, and a crossfader (including mouse-wheel adjustment).
- **Beat Sync and Master behavior**: Dual-deck mode preselects Beat Sync on both decks by default (activates once both loaded tracks have BPM; stays off if manually disabled). When Master finishes, the other playing deck takes over; ejecting preserves sync state.
- **Track info, locating, tempo nudge, and temporary tempo**: Locate a loaded track in its playlist, copy info, hold to nudge tempo faster/slower, or adjust temporary tempo without writing back.
- **Auto Gain**: Measures each deck with EBU R128 and matches independently to **-6 LUFS** (±12 dB), adjusting playback level only without shrinking detailed waveform height or shifting on Master handover. Cached by file size/mtime; no tags written.
- **Cue monitoring, recording, and metronome**: Monitor cue output per deck, record dual-deck output as uncompressed WAV into the Recording Library, and use a monitor-only metronome that is excluded from recordings.

## Recording Library

- **Dedicated recording area**: Recordings live separately from normal library curation.
- **High-quality WAV output**: Saved as uncompressed WAV matching the current output device sample rate.
- **Live duration and summary**: Shows millisecond-level duration while recording and a summary (name, format, duration, path) on stop.
- **Analysis isolation**: Excluded from automatic background analysis candidates.

## Rekordbox Desktop And USB Library Integration

To bring tracks from a gig back into your local collection, see [how to import tracks and cues from a rekordbox USB drive](./guides/rekordbox-usb.md).

- **Local Rekordbox browsing and writing**: Read Rekordbox playlists directly without exporting XML first. Reorder tracks, create or move supported playlist nodes, export Rekordbox XML, and automatically sync **My Tags** when writing tracks to desktop playlists (respecting the 4-group and tag limits). Rekordbox desktop stays read-only for analysis (no re-analysis or analysis lock).
- **Cue and Loop support**: Read Hot Cues, Memory Cues, and Loops from desktop and USB libraries and preserve them when copying locally.
- **USB browsing and playlist-tree editing**: Supports Device Library and OneLibrary with multi-drive detection, playlist trees, preview waveforms, playback, and keyboard range selection. With rekordbox closed, create, rename, and move folders/playlists, reorder tracks, add **existing tracks already on the same USB** to another playlist, remove/delete tracks or playlists, and edit Hot Cues, Memory Cues, Loops, and beat grids *(copying new local files onto a USB is not supported)*.
- **Dual-library merge, sync, and conflict review**: On USB drives carrying both Device Library and OneLibrary, merge or complete the counterpart library, sync, repair, undo the last merge/completion, and recover interrupted saves. Includes side-by-side comparison against the last-sync baseline (differences-only filter, search, exclusive tracks always preserved) backed by staged copy, backup, and readback verification.
- **USB FRKB analysis and native write-back**: Re-analysis of Rekordbox USB tracks persists to `<USB>/.frkb/analysis/`, with a native-vs-FRKB BPM/key comparison card in the right-side Track Info panel. Optionally write back **beat grid/BPM**, **key**, and a **comment tag block** (prefixed to the existing comment with 10 customizable metrics, up to 255 UTF-16 characters total; overflowing tracks are skipped without truncation). Supports per-track **Restore original USB data** (removes the `.frkb/analysis/` overlay without reverting data already written back) and whole-drive `.frkb` cleanup.
- **USB recordings and sidebar tabs**: The sidebar separates into Playlists, Performance History, and Recordings tabs. The Recordings tab reads `.wav` files from `PIONEER REC` with search, stream audition, and import into the Recording Library.
- **Import USB playlist to SET**: Import a Rekordbox USB playlist (Device Library / OneLibrary) directly into a new SET playlist with cues preserved.
- **Curated artists and missing files**: Import curated artist data; missing files are marked red, blocked from playback, and can be cleaned from playlist records.

## Engine DJ Desktop And USB Library Integration

- **Engine DJ desktop browsing and editing**: Auto-detected; reads `m.db` schema v2/v3 tracks, metadata, artwork, nested playlists, read-only Smartlists (up to 8 rules), beat grids, quick cues, loops, and overview waveforms. With Engine DJ closed, create, rename, delete, and move folders/playlists (blocks deleting playlists containing a smartlist), reorder tracks, and remove entries while keeping audio files.
- **Writing Engine DJ playlists**: Copies selected tracks into a **dedicated Engine DJ track storage directory** (separate from Rekordbox, Serato, and Traktor) so moving or deleting originals will not break Engine DJ. Writes metadata plus optional overview waveform, beat grid/BPM, Hot Cues, and loops / mapped Memory Cues.
- **Denon / Engine USB libraries**: Reads `All Tracks`, nested playlists, artwork, overview waveforms, beat grids, 8 Hot Cues, and Main Cue / 8 saved loops from `Engine Library`. Detail waveforms are decoded on demand to 150 Hz RGB. Supports reordering, adding **existing same-USB tracks** to another playlist, removing entries, deleting tracks or leaf playlists, and editing cues, loops, and beat grids (blocked if active WAL/SHM/journal files are present).
- **USB analysis and write-back**: Persists FRKB re-analysis to `<USB>/.frkb/analysis/` and writes back beat grid/BPM (skips locked grids or unrepresentable tempo jumps), key, and comment tag blocks (max 255 UTF-16 characters, never truncating the original comment).
- **Differences vs. Rekordbox USB**: Engine DJ desktop has no performance history reader. Denon/Engine USB **does not** support creating/renaming/moving playlist-tree nodes, dual-library merge/sync, "Import USB playlist to SET", USB recordings, or the dedicated sidebar history tab *(direct `hm.db` history is available via drive right-click → View Performance History, see below)*.

## Serato Library Integration

- **Serato library browsing**: Detect a local Serato library and browse its folders, crates, playlists, and tracks.
- **Serato playlist editing**: Create, rename, delete, reorder, and move folders and playlists, and remove entries while keeping audio files.
- **Serato track writing**: Write selected Track Studio tracks to a Serato playlist using dedicated Serato copies so moving original files keeps Serato intact.
- **Serato playback data**: Read metadata, waveform previews, Hot Cues, Memory Cues, and Loops.

## Traktor Library Integration

- **Traktor library browsing**: Detect a local Traktor library and read `collection.nml` directly to browse all tracks, folders, and playlists.
- **Traktor playlist editing**: Create, rename, delete, reorder, and move folders and playlists, drag to reorder or add tracks to another playlist, and remove entries while keeping audio files.
- **Traktor track writing**: Write selected Track Studio tracks to a Traktor playlist and keep dedicated copies in a separately configured storage directory.
- **Traktor playback data and refresh**: Read native beat grids, Cues, Loops, and existing Stripe waveform previews (missing Stripe previews are not auto-generated for the list; detailed waveforms generate in dual-deck or edit mode while keeping native grids). Checks source files for changes and refreshes in place.

## Performance History

Performance history records the tracks actually played that night in play order, rather than a prepared SET or playlist. Two distinct views are available:

- **Synced read-only snapshots**: Covers Rekordbox desktop (`djmdHistory`), legacy Serato (`History/Sessions/*.session`), Serato 4+ (`master.sqlite`), Traktor (`History` NML files), and Rekordbox USB (Device Library / OneLibrary). Rekordbox USB displays these in a dedicated sidebar **Performance History** tab (with search and play count), while desktop libraries show them at the top of the playlist tree. Snapshots store title, artist, and play order without duplicating on re-import or changing when tags are edited later, and never write back or save as a playlist.
- **Direct USB history and SET import**: Right-click a Rekordbox USB or Engine DJ USB (`hm.db`) drive and choose **View Performance History** to inspect sessions, delete history entries from the USB, or click **Add to SET** to copy available tracks and cues into an existing SET playlist (warns on missing files and lets you import the rest; if all import, optionally deletes the USB session).
- **Sessions without a date**: CDJ USB sessions without a recorded date can still be opened; dates are shown only when present in the source data.

## NetEase Cloud Music Library

- **QR sign-in**: Scan a QR code with the NetEase Cloud Music app to sign in locally, with sign-out/re-scan anytime and a link to the official site.
- **Playlist sync**: Syncs liked tracks, created playlists, saved playlists, and saved albums into the sidebar with independent list settings.
- **Audition and download**: Stream undownloaded tracks with a configurable, clearable preview-cache cap. Download at lossless, master (requires membership; falls back to best available), exhigh (MP3 320k), or standard (MP3 128k).
- **Copy and import**: Copy tracks into Filter, Curated, SET, or Mixtape. Downloads first and supports optional fingerprint matching to skip existing duplicates.
- **Playlist and downloaded management**: Remove tracks from created playlists or Liked tracks, delete created playlists, or unfollow saved playlists (optionally moving exclusive local downloads to the recycle bin). Sync skips unreadable playlists and reports them. Downloaded tracks have their own group with size totals, local deletion, and orphan cleanup.

## QQ Music Library

- **Multi-channel QR sign-in**: Scan via **QQ**, **WeChat**, or the **QQ Music app**. Shows VIP tier and a link to the official site; the sidebar icon can be toggled in Settings.
- **Playlist and album browsing**: Syncs Liked tracks, created playlists, saved playlists, saved albums, and a dedicated **Downloaded** group.
- **Audition and download**: Tries full-track streaming first for undownloaded tracks and falls back to 128 kbps preview clips. Uses an **in-memory LRU preview cache** (default 32 MiB, configurable 0–128 MiB, clearable in Settings and cleared on logout). Offers 4 download quality options: **Best available** (`mflac → flac → 320 → 128`), **FLAC**, **MP3 · 320 kbps**, and **MP3 · 128 kbps**, saved as `.flac` or `.mp3` *(no Master, Hi-Res, or Atmos option)*.
- **Copy and import**: Copy into Filter, Curated, SET (supporting pending-download placeholders), or Mixtape with library/batch/none deduplication, optional fingerprint-library push, and optional removal of copied or duplicate-matched tracks from the QQ Music playlist.
- **Playlist and downloaded management**: Remove tracks from Liked tracks or created playlists, delete created playlists, and unfollow saved playlists or albums (optionally moving exclusive local downloads to the recycle bin). The Downloaded group shows track count and total size with batch download, deletion, and orphan cleanup (to the recycle bin).

## iCloud Drive (macOS Only)

- Open **iCloud** in the sidebar to browse iCloud Drive folders and supported audio files. Play tracks in Browse mode; cloud-only files download on demand when played or copied.
- Copy tracks between iCloud Drive and local playlists; macOS handles uploads.
- Use **Remove Download** on uploaded files to free local disk space while keeping them in iCloud Drive.

## Mixtape And Stem Workflow

- **Lanes and three views**: Mixtape Studio provides **2 main deck lanes (A/B)**, up to **10 sample lanes**, and **1 dedicated input/voiceover lane**, across three views (`Alt+1/2/3`): Timeline, Tracklist (with clash filtering, BPM/harmony stats, quick sorting, and batch actions), and Cover Carousel.
- **Timeline tools**: Includes an overview minimap (tracks, 4-color markers, loop/transition zones, clickable unresolved-clash jumping), viewport overlay virtualization, **project-local inline beatgrid editing** (does not modify library grids), a master tempo/BPM track (auto glide, manual, or fixed/linear ramp, with per-transition sync release), cross-window drag-in, and a searchable `?` shortcut guide.
- **Create from external playlists**: From the Export Project menu or empty-project onboarding, import `.m3u`, `.m3u8`, Rekordbox `.xml`, or Traktor `.nml` to create a new Mixtape project without copying audio (multi-playlist files open a searchable picker), normalizing keys to Camelot and preserving native grids, Hot Cues, and Memory Cues.
- **Harmonize ordering and next-track suggestions**: 3 weight presets (BPM Focus, Balanced, Key Focus), 3 energy arc templates (Follow mode, Peak arch, Club wave), fuzzy/mood harmony modes, optional `±1` semitone auto-pitch, respect for locked transition groups, a BPM/energy journey chart, and candidate comparison. Next-track recommendation supports **Drop auditioning**, harmonic filtering, BPM tolerance (Any / `±3%` / `±6%`), energy direction, and continuous append.
- **Transitions and pre-export health check**: **19 built-in transition presets** (4 basic volume/EQ, bass swap, 10 DJ FX composite presets, and 4 stem presets), plus personal transition presets with batch apply and JSON import/export. When the BPM gap is `≥ 10%`, offers a **cross-genre original-tempo brake bridge** (releases sync and applies a 2-bar brake stop or backspin echo). Includes structure/envelope-based vocal/phrase clash and dual-bass clash detection with one-click fixes, up to 3 transition smart prescriptions per transition, silence-gap tightening, and a **pre-export health check** (missing files, clashes, gaps, unready stems, BPM stretch, and review flags).
- **Pitch, stems, voiceover, and samples**: Per-track Key Lock (default on), beat-slice, and vinyl modes; `±12` semitone pitch shift with auto-match neighbors; whole-track and selected-phrase 4-stem isolation plus transition stem handoffs; sample slicing, looping, and bouncing with **6 built-in** 48 kHz beat-synced transition SFX; microphone/voiceover recording (up to 6 minutes per take, default **−9 dB** auto-ducking, and auto-expand bridge); and equal-power cut micro-crossfades (`0 / 15 / 45 / 120 ms`).
- **Built-in FX, VST3, and master bus**: **53 built-in DJ FX** (including Slip Roll, Spinback, and Scratch) plus **26 starter presets**, bendable automation curves, and an XY pad. Includes a **stereo VST3 audio effect rack** (Windows and macOS Universal via an isolated Rust host; up to 8 slots on tracks, sample/input clips, and the master bus; automation, XY pad, and native editor windows). The master bus adds 4 DJ presets (Club, Streaming, Warm, Flat), A/B bypass (compressor, limiter, and auto-gain), peak hold/clip lock, a stereo spectrum analyzer, and **−7.5 / −10.5 / −14 / −16 LUFS** (or Off) auto-gain target loudness. A per-track mixer offers Gain, Compression, Balance, Solo, and Mute; lane headers provide Solo, Mute, Dry-Bypass, and EQ controls.
- **Audio, video, and bus exports**: Export **WAV** (16/24-bit, 32-bit float), **FLAC** (24-bit), or **MP3** (320 kbps), with optional seamless sample-accurate per-track splitting and pre-master aligned **Deck A/B/Samples** and **4-Stem** (Vocals/Drums/Bass/Inst) bus exports. **1080p MP4 video export** (16:9 and 9:16, 30 fps H.264 + 256 kbps AAC) supports embedded covers or custom posters, blurred background, waveform/spectrum/minimal visualizers, progress bar, burned-in subtitles with next-track countdown, 4 visual themes, optional watermark, and an **interactive layout preview card**.
- **DAW/DJ exports and portable archive**: Export Ableton Live (`.als`), Rekordbox Set XML, direct writes to the local Engine DJ library, Traktor Set NML, standalone VirtualDJ Set XML, Serato Crate (`.crate`), `.m3u8`, `.cue`, chapters `.txt`, and Set Report `.csv`. Rekordbox, Engine DJ, Traktor, and VirtualDJ share a guided/expert performance-cue toggle that preserves existing Hot Cues; the Chapters dialog formats 6 outputs (YouTube, SoundCloud, numbered, plain, Markdown, CUE). Export and import **`.frkbmix`** portable archives (bundles audio and project metadata; excludes stem caches, which regenerate on demand).
- **Stem separation and single-track workbench**: Powered by an on-demand managed Python + PyTorch + Demucs runtime (Windows: `CUDA`, `XPU`, `DirectML`, `CPU`; Apple Silicon macOS: `MPS`, `CPU`; Intel macOS: `CPU`) using fixed 4-stem separation (vocals, drums, bass, inst) with a session-scoped cache. Base (`htdemucs`) and optional ultra (`htdemucs_ft`) models download on demand; the single-track Stem workbench lets you audition parts and export WAV.

## Export, Conversion, And Formats

- **Track export**: Export selected tracks to a folder and optionally delete source entries afterward.
- **SET export naming and playlists**: Exporting a SET to a folder can name files `01 Track Name - Artist` and generates `SET.m3u8` by default (automatically adding `SET.wpl` whenever an exported filename contains non-ASCII characters).
- **Persistent export destination**: Export dialogs remember the last destination and verify it still exists.
- **Standalone conversion and one-click MP3**: Convert audio files without importing them first; batch conversions show progress, can be canceled, and summarize results; convert non-MP3 tracks from the context menu while skipping existing copies.
- **Conversion quality confirmation**: Lossy-to-lossy conversions or a target bitrate no higher than the source ask for confirmation first; same-format files are skipped. Lossless-to-lossy exports (such as FLAC→MP3) proceed without interruption.

**Scan, playback, and conversion formats:** `MP3`, `WAV`, `FLAC`, `AIF`, `AIFF`, `OGG`, `OPUS`, `AAC`, `M4A`, `MP4`, `WMA`, `AC3`, `DTS`, `MKA`, `WEBM`, `APE`, `TAK`, `TTA`, `WV`.

## Search, Discovery, And Sync

- **Global and playlist search**: Search across the app and jump to the matching location, with match highlighting in the current playlist. Ignores **Latin-letter accents and common punctuation** while highlighting the original text (literal matching is kept for paths, keys, and punctuation-only queries).
- **Key wheel and compatible keys**: Multi-select Camelot or Classic keys (12 at top, minor inside, major outside). Compatible-keys-only filters against a reference track (the Master deck in dual-deck mode).
- **Song filtering**: Filter by title, artist, album, comment, My Tags, duration, format, BPM, energy, date added (between-date range and relative dates), and more, with optional persistence after restart or saving as a smart playlist.
- **External search and similar tracks**: Search selected tracks on NetEase Cloud Music web or Spotify (desktop app first, web fallback); query multiple sources for similar tracks and hide unwanted suggestions.
- **Cloud fingerprint sync**: Two-way sync of local SHA256 fingerprints with the Track Studio cloud backend, including diff analysis, paginated pulls, batched uploads, quotas, rate limiting, clear summaries, and a minimizable progress window.
- **Curated library cloud sync**: Two-way sync of the Curated library's folder tree, playlists, and audio after choosing initial alignment on first connection.
- **SET library cloud sync**: Three-way merge syncing folder/playlist trees and order, track items, audio files (SHA-256), analysis data (BPM/grid/energy/sections, Memory Cues, and **Hot Cues merged per slot A–H**), waveforms, **locked blocks**, and **analysis locks**. Conflicts pause sync without modifying either side; if all conflicts are Hot Cue slots, resolve per slot, otherwise pick whole-side local or cloud.
- **Curated artist sync**: Split and link multi-artist tracks and sync curated artist data across devices.

## Interface And Personalization

- **Settings search and categories**: Search by name, description, or English and Chinese aliases and jump directly to the setting. The Common page groups frequent settings and the five most recently changed items.
- **Custom accent color**: Choose a preset in Settings or set a custom accent with the color picker.
- **Internationalization**: Built-in Simplified Chinese and English language packs.
- **Unified download and update card**: Component downloads and app updates share one card in the bottom-right corner across macOS and Windows.

## Installation And Updates

- **Windows install**: The installer overwrites the previous version and keeps settings and library intact.
- **macOS signing and notarization**: Builds are signed with a Developer ID Application certificate and notarized by Apple, so Gatekeeper opens the app without the unidentified-developer warning.
- **In-app updates**: From 1.2.8, macOS checks, downloads, installs, and restarts in place. The manual download-and-replace flow is used only when running from a mounted disk image or read-only volume, or when upgrading from 1.2.7 and earlier.
- **On-demand components**: The shared **Analysis Runtime** (used by beat grid/BPM, dual-deck mode, BPM drift repair, and Stem separation), the **Rekordbox support component**, the base Stem model (`htdemucs`), and the optional ultra Stem model (`htdemucs_ft`) download on demand with SHA-256 verification, keeping installers minimal. The Rekordbox component download entry appears only after a local installation or library is detected.
