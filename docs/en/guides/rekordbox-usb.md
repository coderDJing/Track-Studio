---
description: Import a rekordbox USB playlist into Track Studio on Windows or macOS. Read Device Library or OneLibrary drives and keep Hot Cues, Memory Cues, and loops with the tracks.
---

# How to import a rekordbox USB playlist and keep your cues

If your gig USB holds a set you want in your local collection, open the device playlist directly in Track Studio. Both Windows and macOS can read rekordbox drives exported with **Device Library** or **OneLibrary**.

## Copy the playlist into your library

1. Plug in the rekordbox USB drive and expand it in Track Studio’s device list. Open the playlist to browse the running order and audition its tracks.
2. Right-click the device playlist. Choose **Copy to Filter Library** if you still want to audition the selection, or **Copy to Curated Library** for tracks you already want to keep.
3. Open the destination playlist and load a track you marked on the USB. Its **Hot Cues, Memory Cues, and loops** come with it, so you can jump straight to a familiar mix point.

<ProductShot kind="usb" alt="Five tracks on a rekordbox USB playlist with waveforms, tempo and key" />

## Create or extend a SET from a USB playlist

Right-click a regular playlist on the USB drive and choose where to send it.

- Choose **Import to SET Library** to create a new SET from the playlist.
- Choose **Add to SET Playlist** and select an existing SET to append the whole playlist.

If **Add to SET · Cue points** opens, select the tracks whose Hot Cues, Memory Cues, and loops you want to keep. Unchecked tracks still join the SET without those markers.

## Editing the USB playlist

To reorder tracks, create or move playlists, or edit cues on the device, close rekordbox first and open the device playlist in Track Studio. If a drive contains both **Device Library** and **OneLibrary**, use the drive menu to merge, sync, and review conflicts side by side.

Re-analysis results are saved to `.frkb/analysis/` on the drive without automatically altering native device data. You can write beat grids/BPM, key, and comment tag blocks back to the drive manually. Switching back to the original USB display won’t undo changes already written to the drive.

## View USB performance history and recordings

The **Performance History** tab in the sidebar shows a read-only record of the tracks the CDJs played, in order. To import or delete a session, right-click the USB drive and choose **View Performance History**.

- **Import a session**. Open the session, click **Add to SET Playlist**, and choose an existing SET. If some audio files are missing, you can still import the available tracks.
- **Delete a session without importing it**. Right-click the session in the list, choose **Delete This Performance History**, and confirm. This removes only the play history for that session. Audio files on the drive and previously imported SET playlists stay intact.

In the sidebar’s **Recordings** tab, browse and audition `.wav` recordings under `PIONEER REC` and import them into Track Studio’s Recording Library.

[See supported DJ libraries](../index.md#sources)
