---
description: Find duplicate tracks in a DJ playlist with Track Studio. Match audio across tag or artwork changes, compare exact files, and restore a copy from the recycle bin.
---

# How to find duplicate tracks in a DJ playlist

Say you update a track’s artwork, then import the old file into the same playlist. The two files can have different sizes even though they play the same audio. Track Studio lets you choose which differences matter when it checks for duplicates.

## Choose what to compare

In Settings, find **Track fingerprint analysis mode**. Choose **Content-based** to catch copies of the same audio with different titles, artists, or cover art. Choose **File-based** to match only files that are identical byte for byte. Each mode has its own fingerprint library. Switching modes changes how subsequent scans run.

## Scan the playlist and review the result

1. In your local library’s playlist tree, right-click the playlist and choose **Fingerprint deduplication**.
2. Confirm to scan that playlist and move extra copies to Track Studio’s recycle bin. The results show how many tracks were analyzed and how many duplicates were moved.
3. To recover a copy, select it in the recycle bin and choose **Restore to original playlist** (it follows renamed or moved original playlists), or pick another target playlist in Filter or Curated.

In this example, Track Studio checked six tracks by audio content and moved one duplicate to the recycle bin.

<ProductShot kind="dedup" alt="Content-based scan results for six tracks with one duplicate" />
