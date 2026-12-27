---
description: Match duplicate tracks by audio or exact file, restore copies from the recycle bin, and see how Track Studio prioritizes locked tracks when deduplicating a SET.
---

# How to find duplicate tracks in a DJ playlist

Say you update a track’s artwork, then import the old file into the same playlist. The two files can have different sizes even though they play the same audio. Track Studio lets you choose which differences matter when it checks for duplicates.

## Choose what to compare

In Settings, find **Track fingerprint analysis mode**. Choose **Content-based** to catch copies of the same audio with different titles, artists, or cover art. Choose **File-based** to match only files that are identical byte for byte. Each mode has its own fingerprint library. Switching modes changes how subsequent scans run.

## Scan the playlist and review the result

1. In the Filter or Curated library, right-click a regular playlist, choose **Fingerprint deduplication**, and confirm.
2. Track Studio sorts each group of duplicates by file path and keeps the first file. Extra copies go to the recycle bin unless a SET still uses them, in which case they move to SET storage. The results show how many tracks were scanned and how many were removed.
3. To recover a file, right-click it in the recycle bin and choose **Restore to original playlist**. This works even if you renamed or moved the playlist. You can also choose another playlist in Filter or Curated.

In this example, Track Studio checked six tracks by audio content and moved one duplicate to the recycle bin.

<ProductShot kind="dedup" alt="Content-based scan results for six tracks with one duplicate" />

## Remove duplicates from a SET

If you planned to play a track twice, check the running order first. Right-click the SET playlist, choose **Fingerprint deduplication**, and confirm. For each group of duplicates, Track Studio keeps the earliest entry in a locked block. If none are locked, it keeps the first occurrence in the SET.

This removes duplicate entries only from the selected SET and keeps the original audio in your library. Copies in SET storage that are no longer in use go to the recycle bin. You can recover a file there, but you can’t restore its position in the SET.
