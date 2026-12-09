---
title: DJ Library, Dual Decks & Mixtape Features
description: Explore playlist deduplication, BPM and beatgrids, dual-deck Beat Sync, four-lane Mixtapes, and library integration with rekordbox, Serato, and Traktor.
---

# Track Studio Features

A detailed reference for Track Studio’s library, playback, analysis, and preparation tools. [简体中文](../features.md)

## Library Organization

- **Real file management**: Track Studio manages the audio files themselves, so playlists and library folders stay reflected on disk.
- **Filter and Curated libraries**: A two-stage DJ workflow for fast triage and long-term selection.
- **SET playlists**: Prepare performance sets as mapping-based playlists that support duplicate entries, stable track indices, drag reordering, and deletion protection for referenced source tracks.
- **SET duration**: Estimate SET length in playlist order, using Hot Cues as start and end points when available.
- **Merge Track Studio libraries**: Merge another Track Studio library into the current one, including playlists, tracks, analysis, SET, and Mixtape data, without modifying the source library. Integrity and disk space are checked first, and same-name playlists are kept on both sides. Curated libraries can also be merged separately.
- **Move Track Studio library**: Relocate the current Track Studio library to a new folder, including same-disk and cross-disk transfers with resume. Settings can also open the library folder in Explorer or Finder.
- **Playlist-specific settings**: Save sorting, column layouts, and filters for an individual playlist. Switch back to shared settings without discarding its saved configuration.
- **Two-playlist browsing and selection**: Open another playlist on the left or right while preserving the original list position and selection. View selection counts for each pane and the total duration of selected tracks.
- **Playlist tree sorting**: Sort the playlist tree by name or track count, or switch back to manual order.
- **Drag-and-drop import and movement**: Import files or folders, move tracks between playlists, and drag copies out to Explorer/Finder with Ctrl/Option.
- **Safe recycle bin**: Deleted tracks and deduplicated items go to Track Studio's recycle bin and can be restored to their original playlists.
- **Playlist cleanup tools**: Clear playlists with visible progress, batch rename playlist tracks, clean missing external-library records, and keep selection counts visible before bulk operations.
- Open **Collection health** from a library's context menu to check for low bitrates, damaged or undecodable files, missing artwork, inconsistent album tags, incomplete albums, and possible duplicate audio. Incomplete albums are reported from track numbers and track totals; official titles are added only when one release matches, and the check does not change tags or download audio. Damaged-file results are reused while a file is unchanged, and can be rechecked manually. Jump to a track in its playlist, edit tags, fill missing artwork, or move tracks to the recycle bin.
- **Portable library state**: Library data can be moved with the music collection for use across devices.

## Deduplication, Analysis, And Metadata

When the same recording has different tags or cover art, see [how to find duplicate audio in a DJ playlist](./guides/playlist-deduplication.md).

- **Song deduplication**: Detect duplicate tracks by content hash or whole-file hash. Content hash mode ignores metadata differences such as cover art, title, and artist.
- **Playlist fingerprint deduplication**: Analyze a playlist and move duplicates to the recycle bin in one workflow.
- **BPM and beat-grid analysis**: Analyze tempo and grid placement, tap BPM manually, restore system-analyzed BPM, and work with stricter grid candidate rules for difficult tracks.
- A **grid quality badge** appears next to the BPM when a beat grid may need review. Hover over the badge for details and the affected timestamp.
- **BPM drift repair**: Select local tracks and choose Repair BPM drift from the track menu. Analyze the full track, confirm the beat interpretation and target BPM, then correct the audio to a steady tempo. Save copies in the current playlist or overwrite originals after verification. Choose 24-bit WAV or a supported original format; lossy formats are re-encoded, and ambiguous beats require individual confirmation.
- **Key analysis** uses fast template matching by default, with an optional neural-network method. Display results in Classic notation such as `C#m` or Camelot notation such as `1A/1B`.
- **Energy and section analysis**: View and filter tracks by overall energy, dancefloor energy, danceability, and other measures; use analyzed sections for range playback.
- **Locate unanalyzed tracks**: Jump from the bottom status bar to the first track that still needs analysis.
- **Visible analysis progress**: Track-level analysis status is surfaced in the song list instead of leaving background work invisible.
- **Manual analysis control**: Playlist analysis can be confirmed, skipped, or started manually, so imported crates do not unexpectedly consume foreground playback resources.
- **Fingerprint library scanning**: Build a reusable fingerprint library from selected libraries to make future deduplication and similar-track workflows faster and more consistent.
- **External-source analysis cache**: Rekordbox desktop and USB libraries, Serato, Traktor, and ordinary external tracks can reuse cached analysis data instead of repeatedly reprocessing the same files.
- **Metadata editing and online fill**: Edit tags and cover art, search MusicBrainz, use AcoustID/Chromaprint matching, Discogs release candidates (label/catalog number/styles), and batch-fill metadata.
- **Fill similarity confirmation**: Batch fill scores each candidate against the current tags. Title, artist, duration, and fingerprint agreement count the most; year is light, and an album match is not required. By default, 96% or higher is written immediately and the report keeps the field diff. 60% to 95% waits in a confirmation queue, where a selection can be written or skipped. Below 60% is shown and not written. Thresholds and the preferred source are in Settings → Analysis & Fingerprints. AcoustID, MusicBrainz, and Discogs each show a source badge. Conflicting versions, such as Extended and Radio, still need their own review and are not written automatically.
- **Native Chromaprint fingerprinting**: AcoustID fingerprint generation runs through the native module for lower overhead during metadata matching.

## Playback And Waveforms

- **Wide format playback**: Built-in media tooling supports common and professional audio formats without sending files through another app first.
- **Selectable playback range**: Start and stop playback within a chosen section when only part of a track needs to be checked.
- **Browser-mode mini player**: Open a compact player window from browser mode, with range playback, waveform seeking, cover actions, and deleting tracks above the current song.
- **Output device selection**: Play through a selected audio device or follow the system default.
- **RGB waveform visualization**: The player, list previews, and single-track editing all use RGB three-band energy waveforms, with a half/full height option.
- **Large waveform browsing**: Dual-track and edit-mode waveforms support precise seeking, cue placement, grid inspection, and smooth redraw during playback.
- **Single-track audio editing**: Cut, copy, paste, and repeat audio, with undo and redo; save over the original track or create a new version.
- **Lightweight waveform caches**: RGB display data and surface-specific caches keep large waveforms, list previews, and Mixtape timelines responsive across repeat visits.
- **Title-bar audio visualization**: Monitor playback energy from the title bar without giving up screen space.
- **File association and external playback**: Open supported audio files from the system and audition them temporarily without importing them into the library.
- **Global shortcuts**: Control playback while the window is minimized, with configurable show/hide behavior.

## Dual-Deck Browse Mode

- **Side-by-side auditioning**: Browse two tracks at once in a DJ mixer-style interface.
- **Deck controls**: Each deck has transport controls, waveform display, Hot Cue, Memory Cue, Loop, Quantize, and beat-grid tools.
- **Mixer controls**: Use independent deck volume faders, channel controls, and a crossfader, including mouse-wheel adjustment, to judge transitions quickly.
- **Beat Sync and Master behavior**: Sync tempo and grid behavior between decks while keeping visible waveform scale stable. When the Master reaches the end, the other deck takes over if it is still playing. Ejecting a track preserves that deck's sync setting.
- **Track information and locating**: Locate a loaded track in its playlist, copy track information, and hover over the figures below the cover for short explanations.
- **Tempo nudge**: Temporarily push a deck faster or slower with hold controls, then return cleanly to the base tempo.
- **Temporary tempo**: Temporarily change a deck's tempo during dual-deck auditioning without writing back to the source file.
- **Auto Gain**: Measure each deck's loudness with EBU R128 and match it independently to -6 LUFS (±12 dB), adjusting playback level only without shrinking detailed waveform height, so Master handovers never shift gain. Measurements are cached by file size/mtime so repeat loads can skip re-analysis; no loudness tags are written to audio files.
- **Cue monitoring**: Monitor cue output per deck while preparing comparisons.
- **Recording**: Record the dual-deck output to high-quality WAV and save it directly into the Recording Library.
- **Monitor-only metronome**: Use the beat-grid metronome while listening without printing the metronome into recorded audio.

## Recording Library

- **Dedicated recording area**: Recordings are stored in a separate Recording Library instead of being mixed into the normal organization flow.
- **High-quality WAV output**: Recordings are saved as uncompressed WAV with the current output device sample rate.
- **Live duration display**: The recording control shows millisecond-level duration while recording.
- **Post-recording summary**: After stopping, Track Studio shows the saved file name, format, duration, and path.
- **Analysis isolation**: Recording-library files are excluded from normal background analysis candidates so fresh recordings do not steal resources from library work.

## Rekordbox Desktop And USB Library Integration

To bring tracks from a gig back into your local collection, see [how to import tracks and cues from a rekordbox USB drive](./guides/rekordbox-usb.md).

- **Local Rekordbox database browsing**: Read Rekordbox playlists directly without manually exporting XML first.
- **Cue and Loop support**: Read Hot Cues, Memory Cues, and Loop data from Rekordbox desktop and USB libraries and preserve them when copying into local Track Studio libraries.
- **Rekordbox playlist operations**: Browse playlists, reorder tracks, create or move playlist nodes where supported, and export Rekordbox XML.
- **USB library support**: Read Device Library and OneLibrary structures, including playlist trees, waveform previews, multiple drives, and track playback.
- **USB library editing**: On Windows or macOS, close rekordbox before changing a detected USB drive. Reorder tracks in playlists, add or remove tracks, delete playlists or tracks, and edit Hot Cues, Memory Cues, Loops, and beat-grid positions in Device Library and OneLibrary.
- **External-library context menus**: Use familiar right-click actions on Rekordbox desktop and USB tracks, including copying to Filter or Curated libraries.
- **Keyboard multi-selection**: Select multiple songs in Rekordbox desktop and USB libraries with keyboard-style range selection.
- **Curated artist import**: Import curated artist data from Rekordbox desktop and USB libraries to keep selection tags useful across sources.
- **Read-only analysis for external tracks**: Analyze BPM, beat grid, energy, and sections for Rekordbox desktop and USB libraries, Serato, Traktor, and ordinary external tracks. These analysis results stay inside Track Studio and are not automatically written back to the source library.
- **Missing-file handling**: Missing source files are clearly marked, blocked from playback, and can be cleaned from Rekordbox playlist records when appropriate.

## Serato Library Integration

- **Serato library browsing**: Detect a local Serato library and browse its folders, crates, playlists, and tracks inside Track Studio.
- **Serato playlist editing**: Create, rename, delete, reorder, and move folders and playlists, and remove entries from playlists while keeping the audio files.
- **Serato track writing**: Write selected Track Studio tracks to a Serato playlist. Track Studio can keep dedicated Serato copies so the Serato library remains usable when the original files move.
- **Serato playback data**: Read Serato metadata, waveform previews, Hot Cues, Memory Cues, and Loops for browsing and auditioning.

## Traktor Library Integration

- **Traktor library browsing**: Detect a local Traktor library and read collection.nml directly to browse all tracks, folders, and playlists inside Track Studio.
- **Traktor playlist editing**: Create, rename, delete, reorder, and move folders and playlists. Drag tracks to change their order or add them to another playlist in the same library; removing playlist entries keeps the audio files.
- **Traktor track writing**: Write selected Track Studio tracks to a Traktor playlist and keep dedicated Traktor copies in a separately configured storage directory.
- **Traktor playback data**: Read native beat grids, Cues, Loops, and existing Stripe waveform previews. Missing Stripe previews are not generated automatically for the track list. Loading a track into two-deck or audio-edit mode generates its detailed waveform in Track Studio while preserving an available native beat grid.
- **Library refresh**: Check source files for changes, reuse snapshots when unchanged, and reread changed libraries to update the list in place.

## Performance history

Performance history is the tracks actually played that night, in play order. It is not a prepared SET or playlist.

- **Where to open it**: Open a local Rekordbox library, Serato, Traktor, or a CDJ Device Library / OneLibrary USB drive. A Performance History folder sits at the top of the playlist tree. Expand it and choose a session to see that night’s tracks in play order.
- **Sources**: Rekordbox `djmdHistory`, legacy Serato `History/Sessions/*.session` files, Serato 4+ `history_session` / `history_entry` tables in `master.sqlite`, Traktor history NML files in the library `History` folder, and CDJ sessions stored on Device Library and OneLibrary USB drives.
- **Read-only snapshots**: Import copies the title, artist, and play order from the history record into Track Studio. Importing the same session again does not add a duplicate, and later tag edits in the music library do not rewrite what that session displays. Tracks that are not in the Track Studio library still show the title and artist from the history record.
- **Sessions without a date**: CDJ USB sessions often have no date and can still be opened. A date is shown only when the source records one. Track Studio does not invent a clock time.
- **Nothing is written back**: Viewing and importing do not modify audio files, and do not write history, cues, beat grids, or playlists back to Rekordbox, Serato, Traktor, or the USB drive. This view does not save a session as a playlist and does not import cues changed on the CDJs.

## NetEase Cloud Music Library

- **QR sign-in**: Scan a QR code with the NetEase Cloud Music app to sign in; the session stays on this machine and you can sign out or scan again at any time. The sign-in dialog links to the official site so newcomers can see what the service is.
- **Playlist sync**: Liked tracks, playlists you created, saved playlists, and saved albums sync into the sidebar with their original grouping. The NetEase library keeps its own list settings and never changes your local playlists.
- **Audition and download**: Stream tracks that are not downloaded yet, with a separate preview-cache cap you can clear at any time. Download locally at the quality set in Settings: lossless, master, exhigh (MP3 320k), or standard (MP3 128k). Master requires a membership and falls back to the best quality available for that track.
- **Copy and import**: Copy NetEase tracks into Filter, Curated, SET, or Mixtape. Tracks are downloaded first, and optional fingerprint matching skips duplicates already in your library.
- **Playlist management** lets you remove tracks from playlists you created or Liked tracks, delete a playlist you created, or unfollow a saved playlist. You can keep local downloads or move downloads exclusive to the affected playlist to the recycle bin.
- Sync skips playlists it cannot read and reports them in the sync summary.
- **Downloaded management**: Downloaded tracks get their own group with size totals, local-file deletion to the recycle bin, and cleanup for tracks no longer in any playlist.

## iCloud Drive (macOS Only)

- Open **iCloud** in the sidebar to browse iCloud Drive folders and supported audio files. Play tracks in Browse mode. Cloud-only files download on demand when played or copied.
- Copy tracks from iCloud Drive to a local playlist or copy local tracks to a folder in iCloud Drive. macOS handles uploads.
- Use **Remove Download** on an uploaded file to free local disk space and keep it in iCloud Drive.

## Mixtape And Stem Workflow

- **Mixtape timeline workspace**: Arrange tracks on a timeline, preview transitions, edit beat alignment, and export a timeline-accurate result.
- Switch between **two and four timeline lanes**. Four lanes let you layer up to four tracks at once.
- Choose **Chapters** from the timeline menu to generate timestamps based on when each track first becomes audible. The first entry starts at `0:00`. Edit the chapter text before copying it.
- **Cross-window track drag-in**: Drag songs from the main library directly into the Mixtape workspace.
- **Add to Mixtape from playlists**: Add tracks to Mixtape auto-recording from ordinary playlist context menus.
- **Beat alignment tools**: Adjust grids, preview alignment on unified waveform controls, use metronome tools, and keep timeline playback aligned with edited grid data.
- **Gain, BPM, mute, and loop controls**: Shape the mix with timeline controls, envelopes, mute sections, loop overlays, and undo support.
- **Stem preparation**: Managed Stem runtime, separation cache, ONNX fast separation, and DirectML/XPU acceleration support auto-recording and mix preparation. Base models download on demand instead of shipping in the installer.
- **Single-track Stem workspace**: Separate a single track into high-quality 4 stems (vocals / drums / bass / other), preview and export WAV files, and download the ultra-quality model when needed.

## Export, Conversion, And Formats

- **Track export**: Export selected tracks to a folder and optionally delete the source entries after export.
- **SET export naming**: When exporting a SET to a folder, audio files can be named `01 Track Name - Artist`, ready for other players and software.
- **Persistent export destination**: Export dialogs remember the last destination and validate that it still exists.
- **Standalone conversion**: Convert audio files without first importing them into the main library.
- **Batch conversion with cancel**: Long conversion jobs show progress, can be canceled, and summarize completed, skipped, failed, and canceled items.
- **One-click MP3 conversion**: Convert non-MP3 tracks from the context menu while skipping existing converted copies.
- **Conversion quality confirmation**: Lossy-to-lossy converts or a target bitrate no higher than the source ask for confirmation first; you can continue or cancel. Same-format files are still skipped. Lossless-to-lossy exports (such as FLAC→MP3) are treated as normal DJ exports and do not trigger this warning.

**Scan, playback, and conversion formats:** `MP3`, `WAV`, `FLAC`, `AIF`, `AIFF`, `OGG`, `OPUS`, `AAC`, `M4A`, `MP4`, `WMA`, `AC3`, `DTS`, `MKA`, `WEBM`, `APE`, `TAK`, `TTA`, `WV`.

## Search, Discovery, And Sync

- **Global track search**: Search across the app and jump back to the matching location.
- **Key wheel and compatible keys**: Select multiple keys using Camelot or Classic notation. The wheel places 12 at the top, minor keys inside, and major keys outside. Compatible keys only filters against a reference track; dual-deck mode uses the Master deck and requires a loaded track with a valid key.
- **Playlist search highlighting**: Matching text is highlighted in the current playlist to make results easier to locate.
- **Song filtering**: Filter by title, artist, album, duration, format, BPM, date added, and more, with optional persistence after restart. Date-added supports a between-date range.
- **NetEase Cloud search**: Search the selected track on NetEase Cloud Music from the context menu.
- **Spotify search**: Search by track title, artist, or album, opening the Spotify desktop app when available or the web search otherwise.
- **Similar tracks query**: Query multiple sources for tracks with a similar vibe, launch recommendations from library menus, and hide tracks you no longer want suggested.
- **Cloud fingerprint sync**: Sync local SHA256 fingerprints with the Track Studio cloud backend, including diff analysis, paginated pulls, batched uploads, quotas, rate limiting, clear summaries, and a minimizable progress window.
- **Curated library cloud sync**: Sync the Curated library's folder tree, playlists, and audio. Choose how to align both sides when connecting for the first time; later changes sync automatically in both directions.
- **Curated artist sync**: Split and link multi-artist tracks and sync curated artist data across devices.

## Interface And Personalization

- **Settings search and categories** let you search by name, description, or English and Chinese aliases. Select a result to jump to the matching setting. The Common page groups frequently used settings and the five most recently changed items.
- **Custom accent color**: Choose a preset in Settings or use the color picker to set your own theme accent.
- **Internationalization**: Built-in Simplified Chinese and English language packs.
- **Unified download and update card**: Component downloads and app updates share one card in the bottom-right corner; macOS uses the same update UI as Windows.

## Installation And Updates

- **Windows install**: The installer overwrites the previous version and keeps settings and library.
- **macOS signing and notarization**: Builds are signed with a Developer ID Application certificate and notarized by Apple, so Gatekeeper opens the app without the unidentified-developer warning.
- **In-app updates**: From 1.2.8, macOS checks, downloads, installs, and restarts in place. The manual download-and-replace flow is used only when the app runs from a mounted disk image or read-only volume, or the running build is not Developer ID signed (1.2.7 and earlier).
- **On-demand components**: Base Stem models and the rekordbox environment download the first time they are needed, so the installer carries only the app itself; the rekordbox download entry appears only after a local installation or library is detected.
