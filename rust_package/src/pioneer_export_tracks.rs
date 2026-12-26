use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::path::Path;
use std::sync::Arc;
use std::time::SystemTime;

use parking_lot::Mutex;
use rekordcrate::pdb::{HistoryPlaylist, PageType, PlainPageType, PlainRow};

use super::pioneer_export_pages::{header, pages, plain_rows, table_name};
use super::pioneer_export_playlist_entries::{
  collect_raw_playlist_entries_by_playlist, recover_complete_raw_playlist_entries,
};
use super::{
  parse_track_row, ParsedTrackRow, PioneerPlaylistTrackDump, PioneerPlaylistTrackRecord,
};
#[derive(Clone, PartialEq, Eq)]
struct PdbIdentity {
  path: String,
  len: u64,
  modified: SystemTime,
}

struct CachedPdbLibrary {
  identity: PdbIdentity,
  partial: bool,
  playlist_name_by_id: HashMap<u32, String>,
  playlist_entries_by_id: HashMap<u32, Vec<(u32, u32)>>,
  history_name_by_id: HashMap<u32, String>,
  history_entries_by_id: HashMap<u32, Vec<(u32, u32)>>,
  artist_map: HashMap<u32, String>,
  album_map: HashMap<u32, String>,
  label_map: HashMap<u32, String>,
  genre_map: HashMap<u32, String>,
  key_map: HashMap<u32, String>,
  color_map: HashMap<u32, String>,
  artwork_map: HashMap<u32, String>,
  track_map: HashMap<u32, ParsedTrackRow>,
}

static PDB_LIBRARY_CACHE: Mutex<Option<Arc<CachedPdbLibrary>>> = Mutex::new(None);

fn build_empty(
  path: String,
  playlist_id: u32,
  error: impl Into<String>,
) -> PioneerPlaylistTrackDump {
  PioneerPlaylistTrackDump {
    export_pdb_path: path,
    playlist_id,
    playlist_name: String::new(),
    track_total: 0,
    partial: false,
    tracks: Vec::new(),
    color_names: HashMap::new(),
    error: Some(error.into()),
  }
}

fn read_pdb_identity(path: &Path, normalized_path: &str) -> Result<PdbIdentity, String> {
  let metadata =
    std::fs::metadata(path).map_err(|error| format!("stat export.pdb failed: {error}"))?;
  let modified = metadata
    .modified()
    .map_err(|error| format!("mtime export.pdb failed: {error}"))?;
  Ok(PdbIdentity {
    path: normalized_path.to_string(),
    len: metadata.len(),
    modified,
  })
}

fn history_name(row: &HistoryPlaylist) -> Option<(u32, String)> {
  Some((row.id.0, row.name.clone().into_string().ok()?))
}

fn parse_pdb_library(pdb_path: &Path, identity: PdbIdentity) -> Result<CachedPdbLibrary, String> {
  let mut reader =
    File::open(pdb_path).map_err(|error| format!("open export.pdb failed: {error}"))?;
  let header =
    header(&mut reader).map_err(|error| format!("parse export.pdb header failed: {error}"))?;

  let mut playlist_name_by_id: HashMap<u32, String> = HashMap::new();
  let mut playlist_entries_by_id: HashMap<u32, Vec<(u32, u32)>> = HashMap::new();
  let mut artist_map: HashMap<u32, String> = HashMap::new();
  let mut album_map: HashMap<u32, String> = HashMap::new();
  let mut label_map: HashMap<u32, String> = HashMap::new();
  let mut genre_map: HashMap<u32, String> = HashMap::new();
  let mut key_map: HashMap<u32, String> = HashMap::new();
  let mut color_map: HashMap<u32, String> = HashMap::new();
  let mut artwork_map: HashMap<u32, String> = HashMap::new();
  let mut track_map: HashMap<u32, ParsedTrackRow> = HashMap::new();
  let mut skipped_ids = HashSet::new();
  let mut history_name_by_id = HashMap::new();
  let mut history_entries_by_id: HashMap<u32, Vec<(u32, u32)>> = HashMap::new();
  let mut browse_problems = Vec::new();
  let mut ambiguous_tracks = HashSet::new();

  for ordinal in 0..header.tables.len() {
    let previous_faults = browse_problems.len();
    let pages = pages(&mut reader, &header, ordinal, Some(&mut browse_problems))?;

    let table = &header.tables[ordinal];
    if header.page_size == 4096
      && table.page_type == PageType::Plain(PlainPageType::Tracks)
      && browse_problems.len() > previous_faults
      && browse_problems.last().is_some_and(|p| {
        p.starts_with("read pages for Tracks ")
          && (p.ends_with("reason=decode")
            || p.ends_with("reason=unexpectedEnd")
            || p.ends_with("reason=pageStructure")
            || p.ends_with("reason=rowBoundary"))
      })
    {
      super::pioneer_export_page_rows::browse_track_tail(
        &mut reader,
        table,
        &pages,
        |id, track| {
          let row = track.and_then(|t| parse_track_row(t).ok());
          if let Some(row) =
            row.filter(|t| id > 0 && t.track_id == id && t.file_path.starts_with('/'))
          {
            if track_map.insert(id, row).is_some() {
              ambiguous_tracks.insert(id);
            }
          } else {
            skipped_ids.insert(id);
          }
        },
      );
    }
    for page in pages {
      let page_number = page.header.page_index.0;
      let mut bad_text = false;
      for row in plain_rows(page) {
        let named = match row {
          PlainRow::PlaylistEntry(entry) => {
            if entry.playlist_id.0 > 0 {
              playlist_entries_by_id
                .entry(entry.playlist_id.0)
                .or_default()
                .push((entry.entry_index, entry.track_id.0));
            }
            continue;
          }
          PlainRow::Track(track) => {
            let id = track.id.0;
            if id == 0 {
              continue;
            }
            let Ok(parsed) = parse_track_row(track) else {
              bad_text = true;
              skipped_ids.insert(id);
              continue;
            };
            if track_map.insert(id, parsed).is_some() {
              ambiguous_tracks.insert(id);
            }
            continue;
          }
          PlainRow::HistoryPlaylist(history) => {
            if let Some(name) = history_name(&history) {
              history_name_by_id.insert(name.0, name.1);
            } else {
              bad_text = true;
            }
            continue;
          }
          PlainRow::HistoryEntry(entry) => {
            history_entries_by_id
              .entry(entry.playlist_id.0)
              .or_default()
              .push((entry.entry_index, entry.track_id.0));
            continue;
          }
          PlainRow::PlaylistTreeNode(node) => (&mut playlist_name_by_id, node.id.0, node.name),
          PlainRow::Artist(row) => (&mut artist_map, row.id.0, row.offsets.inner.name),
          PlainRow::Album(row) => (&mut album_map, row.id.0, row.offsets.inner.name),
          PlainRow::Label(row) => (&mut label_map, row.id.0, row.name),
          PlainRow::Genre(row) => (&mut genre_map, row.id.0, row.name),
          PlainRow::Key(row) => (&mut key_map, row.id.0, row.name),
          PlainRow::Color(row) => {
            let id = row.color as u32;
            if !(1..=8).contains(&id) {
              continue;
            }
            (&mut color_map, id, row.name)
          }
          PlainRow::Artwork(row) => (&mut artwork_map, row.id.0, row.path),
          _ => continue,
        };
        let (map, id, text) = named;
        if let Ok(value) = text.into_string() {
          map.insert(id, value);
        } else {
          bad_text = true;
        }
      }
      if bad_text {
        let fault = format!(
          "read pages for {} failed: page={page_number} reason=decode",
          table_name(table.page_type)
        );

        browse_problems.push(fault);
      }
    }
  }

  {
    track_map.retain(|id, _| !ambiguous_tracks.contains(id) && !skipped_ids.contains(id));
    if !ambiguous_tracks.is_empty() {
      skipped_ids.extend(ambiguous_tracks);
      browse_problems.push("read pages for Tracks failed: reason=duplicate".into());
    }
  }
  // Do not let raw row recovery reintroduce a rejected membership page.
  let mut raw_by_playlist = if browse_problems
    .iter()
    .any(|p| p.starts_with("read pages for PlaylistEntries "))
  {
    HashMap::new()
  } else {
    collect_raw_playlist_entries_by_playlist(pdb_path)
  };
  let mut playlist_ids: HashSet<u32> = playlist_entries_by_id.keys().copied().collect();
  playlist_ids.extend(raw_by_playlist.keys().copied());
  for playlist_id in playlist_ids {
    let mut entries = playlist_entries_by_id
      .remove(&playlist_id)
      .unwrap_or_default();
    let raw_entries = raw_by_playlist.remove(&playlist_id).unwrap_or_default();
    recover_complete_raw_playlist_entries(&mut entries, &raw_entries, &track_map);
    entries.sort_by(|left, right| left.0.cmp(&right.0));
    playlist_entries_by_id.insert(playlist_id, entries);
  }

  Ok(CachedPdbLibrary {
    partial: !browse_problems.is_empty()
      || playlist_entries_by_id
        .values()
        .flatten()
        .any(|(_, id)| !track_map.contains_key(id)),
    identity,
    playlist_name_by_id,
    playlist_entries_by_id,
    history_name_by_id,
    history_entries_by_id,
    artist_map,
    album_map,
    label_map,
    genre_map,
    key_map,
    color_map,
    artwork_map,
    track_map,
  })
}

fn load_cached_pdb_library(normalized_path: &str) -> Result<Arc<CachedPdbLibrary>, String> {
  let pdb_path = Path::new(normalized_path);
  if !pdb_path.exists() {
    return Err("export.pdb not found".to_string());
  }
  let identity = read_pdb_identity(pdb_path, normalized_path)?;
  {
    let cache = PDB_LIBRARY_CACHE.lock();
    if let Some(cached) = cache.as_ref() {
      if cached.identity == identity {
        return Ok(Arc::clone(cached));
      }
    }
  }

  let parsed = Arc::new(parse_pdb_library(pdb_path, identity)?);
  let mut cache = PDB_LIBRARY_CACHE.lock();
  if let Some(cached) = cache.as_ref() {
    if cached.identity == parsed.identity {
      return Ok(Arc::clone(cached));
    }
  }
  *cache = Some(Arc::clone(&parsed));
  Ok(parsed)
}

fn assemble_playlist_tracks(
  library: &CachedPdbLibrary,
  export_pdb_path: String,
  playlist_id: u32,
  max_rows: Option<u32>,
  is_history: bool,
) -> PioneerPlaylistTrackDump {
  let (names, entries) = if is_history {
    (&library.history_name_by_id, &library.history_entries_by_id)
  } else {
    (
      &library.playlist_name_by_id,
      &library.playlist_entries_by_id,
    )
  };
  let mut playlist_entries = entries.get(&playlist_id).cloned().unwrap_or_default();
  if is_history {
    playlist_entries.sort_by_key(|entry| entry.0);
  }
  let limit = max_rows.unwrap_or(u32::MAX) as usize;
  let mut tracks = Vec::new();
  for (entry_index, track_id) in playlist_entries.iter().take(limit) {
    let Some(track) = library.track_map.get(track_id) else {
      if is_history {
        tracks.push(PioneerPlaylistTrackRecord {
          playlist_id,
          track_id: *track_id,
          entry_index: *entry_index,
          ..Default::default()
        });
      }
      continue;
    };
    tracks.push(PioneerPlaylistTrackRecord {
      playlist_id,
      track_id: track.track_id,
      entry_index: *entry_index,
      title: track.title.clone(),
      file_name: track.file_name.clone(),
      file_path: track.file_path.clone(),
      artist: library
        .artist_map
        .get(&track.artist_id)
        .cloned()
        .unwrap_or_default(),
      album: library
        .album_map
        .get(&track.album_id)
        .cloned()
        .unwrap_or_default(),
      label: library
        .label_map
        .get(&track.label_id)
        .cloned()
        .unwrap_or_default(),
      genre: library
        .genre_map
        .get(&track.genre_id)
        .cloned()
        .unwrap_or_default(),
      key_text: library
        .key_map
        .get(&track.key_id)
        .cloned()
        .unwrap_or_default(),
      bpm: track.bpm,
      duration_sec: track.duration_sec,
      bitrate: track.bitrate,
      sample_rate: track.sample_rate,
      sample_depth: track.sample_depth,
      track_number: track.track_number,
      disc_number: track.disc_number,
      year: track.year,
      analyze_path: track.analyze_path.clone(),
      comment: track.comment.clone(),
      date_added: track.date_added.clone(),
      artwork_id: track.artwork_id,
      artwork_path: library
        .artwork_map
        .get(&track.artwork_id)
        .cloned()
        .unwrap_or_default(),
      rating: track.rating,
      color_id: track.color_id,
      color_name: library
        .color_map
        .get(&track.color_id)
        .cloned()
        .unwrap_or_default(),
    });
  }

  let color_names = library
    .color_map
    .iter()
    .map(|(id, name)| (id.to_string(), name.clone()))
    .collect();

  PioneerPlaylistTrackDump {
    export_pdb_path,
    playlist_id,
    playlist_name: names.get(&playlist_id).cloned().unwrap_or_default(),
    track_total: playlist_entries.len() as u32,
    tracks,
    color_names,
    partial: library.partial,
    error: None,
  }
}

#[napi]
pub fn read_pioneer_playlist_tracks(
  export_pdb_path: String,
  playlist_id: u32,
  max_rows: Option<u32>,
) -> PioneerPlaylistTrackDump {
  let normalized_path = export_pdb_path.trim().to_string();
  if normalized_path.is_empty() {
    return build_empty(export_pdb_path, playlist_id, "export_pdb_path is empty");
  }
  if playlist_id == 0 {
    return build_empty(normalized_path, playlist_id, "playlist_id is 0");
  }

  match load_cached_pdb_library(&normalized_path) {
    Ok(library) => {
      assemble_playlist_tracks(&library, normalized_path, playlist_id, max_rows, false)
    }
    Err(error) => build_empty(normalized_path, playlist_id, error),
  }
}

#[napi]
pub fn read_pioneer_history_tracks(
  export_pdb_path: String,
  history_id: u32,
) -> PioneerPlaylistTrackDump {
  let path = export_pdb_path.trim().to_string();
  match load_cached_pdb_library(&path) {
    Ok(library) if library.history_name_by_id.contains_key(&history_id) => {
      assemble_playlist_tracks(&library, path, history_id, None, true)
    }
    Ok(_) => build_empty(path, history_id, "history session not found"),
    Err(error) => build_empty(path, history_id, error),
  }
}
