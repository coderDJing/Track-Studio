use std::collections::HashMap;
use std::fs::File;
use std::path::Path;

use rekordcrate::pdb::{
  string::StringError, PageType, PlainPageType, PlainRow, PlaylistTreeNode, PlaylistTreeNodeId,
  Track,
};

#[path = "pioneer_export_anlz.rs"]
mod pioneer_export_anlz;
pub use pioneer_export_anlz::{
  read_pioneer_beat_grid, read_pioneer_detail_waveform, read_pioneer_preview_waveform,
};

/// Pioneer 旧 Device Library 调试输出
#[napi(object)]
pub struct PioneerExportDebugDump {
  /// export.pdb 路径
  pub export_pdb_path: String,
  /// 表摘要
  pub table_summaries: Vec<String>,
  /// 以树形文本打印的播放列表结构
  pub playlist_tree_lines: Vec<String>,
  /// 播放列表树原始行总数
  pub playlist_tree_total: u32,
  /// 播放列表项原始行总数
  pub playlist_entry_total: u32,
  /// 曲目原始行总数
  pub track_total: u32,
  /// 播放列表项调试文本
  pub playlist_entries: Vec<String>,
  /// 曲目调试文本
  pub tracks: Vec<String>,
  /// 错误描述（失败时）
  pub error: Option<String>,
}

/// Pioneer 播放列表树节点
#[napi(object)]
pub struct PioneerPlaylistTreeNodeRecord {
  /// 节点 ID
  pub id: u32,
  /// 父节点 ID（根为 0）
  pub parent_id: u32,
  /// 节点名称
  pub name: String,
  /// 是否为文件夹
  pub is_folder: bool,
  /// 读取顺序，用于前端稳定排序
  pub order: u32,
  /// Rekordbox 排序字段
  pub sort_order: u32,
}

/// Pioneer 播放列表树读取结果
#[napi(object)]
pub struct PioneerPlaylistTreeDump {
  /// export.pdb 路径
  pub export_pdb_path: String,
  /// 节点总数
  pub node_total: u32,
  /// 文件夹节点数
  pub folder_total: u32,
  /// 歌单节点数
  pub playlist_total: u32,
  /// 播放列表树节点
  pub nodes: Vec<PioneerPlaylistTreeNodeRecord>,
  pub history_nodes: Vec<PioneerPlaylistTreeNodeRecord>,
  /// 错误描述（失败时）
  pub error: Option<String>,
}

/// Pioneer 歌单曲目记录
#[napi(object)]
#[derive(Default)]
pub struct PioneerPlaylistTrackRecord {
  /// 播放列表 ID
  pub playlist_id: u32,
  /// 曲目 ID
  pub track_id: u32,
  /// 原始 entry_index
  pub entry_index: u32,
  /// 曲目标题
  pub title: String,
  /// 文件名
  pub file_name: String,
  /// 文件路径
  pub file_path: String,
  /// 艺术家
  pub artist: String,
  /// 专辑
  pub album: String,
  /// 厂牌
  pub label: String,
  /// 流派
  pub genre: String,
  /// 调性文本
  pub key_text: String,
  /// BPM
  pub bpm: f64,
  /// 时长（秒）
  pub duration_sec: u32,
  /// 比特率
  pub bitrate: u32,
  /// 采样率
  pub sample_rate: u32,
  /// 采样位深
  pub sample_depth: u32,
  /// 音轨号
  pub track_number: u32,
  /// 碟号
  pub disc_number: u32,
  /// 年份
  pub year: u32,
  /// 分析文件路径
  pub analyze_path: String,
  /// 评论
  pub comment: String,
  /// 导入日期
  pub date_added: String,
  /// 封面 Artwork ID
  pub artwork_id: u32,
  /// 封面路径（相对 U 盘根目录的 Pioneer 路径）
  pub artwork_path: String,
  /// 星级评分（0-5）
  pub rating: u32,
  /// 颜色标签 ID（0-8）
  pub color_id: u32,
  /// 盘上自定义颜色名称
  pub color_name: String,
}

/// Pioneer 单歌单曲目读取结果
#[napi(object)]
pub struct PioneerPlaylistTrackDump {
  /// export.pdb 路径
  pub export_pdb_path: String,
  /// 播放列表 ID
  pub playlist_id: u32,
  /// 播放列表名称
  pub playlist_name: String,
  /// 曲目总数
  pub track_total: u32,
  /// 曲目列表
  pub tracks: Vec<PioneerPlaylistTrackRecord>,
  pub partial: bool,
  /// 盘上 1-8 颜色表名称（键为 "1".."8"）
  pub color_names: HashMap<String, String>,
  /// 错误描述（失败时）
  pub error: Option<String>,
}

/// Pioneer 预览波形单列
#[napi(object)]
pub struct PioneerPreviewWaveformColumn {
  pub intensity: Option<u8>,
  pub band_low: Option<u8>,
  pub band_mid: Option<u8>,
  pub band_high: Option<u8>,
  /// 背景层高度
  pub back_height: u8,
  /// 前景层高度
  pub front_height: u8,
  /// 背景层颜色 R
  pub back_color_r: u8,
  /// 背景层颜色 G
  pub back_color_g: u8,
  /// 背景层颜色 B
  pub back_color_b: u8,
  /// 前景层颜色 R
  pub front_color_r: u8,
  /// 前景层颜色 G
  pub front_color_g: u8,
  /// 前景层颜色 B
  pub front_color_b: u8,
}

/// Pioneer 预览波形读取结果
#[napi(object)]
pub struct PioneerPreviewWaveformDump {
  /// export.pdb 里记录的分析文件路径
  pub analyze_file_path: String,
  /// 实际读取的预览文件路径
  pub preview_file_path: String,
  /// 波形样式（blue / rgb / threeBand）
  pub style: String,
  /// 波形列数
  pub column_count: u32,
  /// 最大高度
  pub max_height: u32,
  /// 预览波形列
  pub columns: Vec<PioneerPreviewWaveformColumn>,
  /// 错误描述（失败时）
  pub error: Option<String>,
}

/// Pioneer Rekordbox 网格单拍（PQTZ，时间为 Rekordbox timeline 毫秒）
#[napi(object)]
pub struct PioneerBeatGridEntry {
  pub beat_number: u8,
  pub bpm: f64,
  pub time_ms: f64,
}

/// Pioneer Rekordbox 完整网格读取结果
#[napi(object)]
pub struct PioneerBeatGridDump {
  pub analyze_file_path: String,
  pub grid_file_path: String,
  pub entries: Vec<PioneerBeatGridEntry>,
  pub error: Option<String>,
}

/// Pioneer 细节波形单列（Rekordbox ANLZ 的 PWV3/PWV5/PWV7）
#[napi(object)]
pub struct PioneerDetailWaveformColumn {
  pub intensity: Option<u8>,
  pub height: u8,
  pub color_r: u8,
  pub color_g: u8,
  pub color_b: u8,
  pub band_low: Option<u8>,
  pub band_mid: Option<u8>,
  pub band_high: Option<u8>,
}

/// Pioneer 细节波形读取结果
#[napi(object)]
pub struct PioneerDetailWaveformDump {
  pub analyze_file_path: String,
  pub detail_file_path: String,
  pub style: String,
  /// 原始 ANLZ 细节列的时间频率（Hz）。
  pub detail_rate: Option<f64>,
  pub column_count: u32,
  pub columns: Vec<PioneerDetailWaveformColumn>,
  pub error: Option<String>,
}

#[napi]
pub fn dump_pioneer_export_debug(
  export_pdb_path: String,
  max_rows: Option<u32>,
) -> PioneerExportDebugDump {
  fn build_empty(path: String, error: impl Into<String>) -> PioneerExportDebugDump {
    PioneerExportDebugDump {
      export_pdb_path: path,
      table_summaries: Vec::new(),
      playlist_tree_lines: Vec::new(),
      playlist_tree_total: 0,
      playlist_entry_total: 0,
      track_total: 0,
      playlist_entries: Vec::new(),
      tracks: Vec::new(),
      error: Some(error.into()),
    }
  }

  fn push_limited(target: &mut Vec<String>, limit: usize, value: String) {
    if target.len() < limit {
      target.push(value);
    }
  }

  fn render_playlist_tree(
    map: &HashMap<PlaylistTreeNodeId, Vec<PlaylistTreeNode>>,
    id: PlaylistTreeNodeId,
    level: usize,
    output: &mut Vec<String>,
  ) {
    if let Some(nodes) = map.get(&id) {
      for node in nodes {
        let name = node
          .name
          .clone()
          .into_string()
          .unwrap_or_else(|_| format!("{:?}", node.name));
        let node_type = if node.is_folder() {
          "folder"
        } else {
          "playlist"
        };
        output.push(format!(
          "{}- [{}] id={} parent={} name={}",
          "  ".repeat(level),
          node_type,
          node.id.0,
          node.parent_id.0,
          name
        ));
        render_playlist_tree(map, node.id, level + 1, output);
      }
    }
  }

  let limit = max_rows.unwrap_or(80).max(1) as usize;
  let normalized_path = export_pdb_path.trim().to_string();
  if normalized_path.is_empty() {
    return build_empty(export_pdb_path, "export_pdb_path is empty");
  }

  let pdb_path = Path::new(&normalized_path);
  if !pdb_path.exists() {
    return build_empty(normalized_path, "export.pdb not found");
  }

  let mut reader = match File::open(pdb_path) {
    Ok(file) => file,
    Err(error) => return build_empty(normalized_path, format!("open export.pdb failed: {error}")),
  };

  let header = match pioneer_export_pages::header(&mut reader) {
    Ok(header) => header,
    Err(error) => {
      return build_empty(
        normalized_path,
        format!("parse export.pdb header failed: {error}"),
      )
    }
  };

  let table_summaries = header
    .tables
    .iter()
    .enumerate()
    .map(|(index, table)| format!("{index}: {:?}", table.page_type))
    .collect::<Vec<String>>();

  let mut playlist_tree_total = 0u32;
  let mut playlist_entry_total = 0u32;
  let mut track_total = 0u32;
  let mut playlist_entries = Vec::new();
  let mut tracks = Vec::new();
  let mut playlist_tree_map: HashMap<PlaylistTreeNodeId, Vec<PlaylistTreeNode>> = HashMap::new();

  for ordinal in 0..header.tables.len() {
    let pages = match pioneer_export_pages::pages(&mut reader, &header, ordinal, None) {
      Ok(pages) => pages,
      Err(error) => return build_empty(normalized_path, error),
    };

    for page in pages {
      for row in pioneer_export_pages::plain_rows(page) {
        match row {
          PlainRow::PlaylistTreeNode(node) => {
            playlist_tree_total += 1;
            playlist_tree_map
              .entry(node.parent_id)
              .or_default()
              .push(node);
          }
          PlainRow::PlaylistEntry(entry) => {
            playlist_entry_total += 1;
            push_limited(&mut playlist_entries, limit, format!("{entry:?}"));
          }
          PlainRow::Track(track) => {
            track_total += 1;
            push_limited(&mut tracks, limit, format!("{track:?}"));
          }
          _ => {}
        }
      }
    }
  }

  for nodes in playlist_tree_map.values_mut() {
    nodes.sort_by(|left, right| {
      left
        .name
        .clone()
        .into_string()
        .unwrap_or_default()
        .cmp(&right.name.clone().into_string().unwrap_or_default())
    });
  }

  let mut playlist_tree_lines = Vec::new();
  render_playlist_tree(
    &playlist_tree_map,
    PlaylistTreeNodeId(0),
    0,
    &mut playlist_tree_lines,
  );
  if playlist_tree_lines.len() > limit {
    playlist_tree_lines.truncate(limit);
  }

  PioneerExportDebugDump {
    export_pdb_path: normalized_path,
    table_summaries,
    playlist_tree_lines,
    playlist_tree_total,
    playlist_entry_total,
    track_total,
    playlist_entries,
    tracks,
    error: None,
  }
}

#[napi]
pub fn read_pioneer_playlist_tree(export_pdb_path: String) -> PioneerPlaylistTreeDump {
  fn build_empty(path: String, error: impl Into<String>) -> PioneerPlaylistTreeDump {
    PioneerPlaylistTreeDump {
      export_pdb_path: path,
      node_total: 0,
      folder_total: 0,
      playlist_total: 0,
      nodes: Vec::new(),
      history_nodes: Vec::new(),
      error: Some(error.into()),
    }
  }

  let normalized_path = export_pdb_path.trim().to_string();
  if normalized_path.is_empty() {
    return build_empty(export_pdb_path, "export_pdb_path is empty");
  }

  let pdb_path = Path::new(&normalized_path);
  if !pdb_path.exists() {
    return build_empty(normalized_path, "export.pdb not found");
  }

  let mut reader = match File::open(pdb_path) {
    Ok(file) => file,
    Err(error) => return build_empty(normalized_path, format!("open export.pdb failed: {error}")),
  };

  let header = match pioneer_export_pages::header(&mut reader) {
    Ok(header) => header,
    Err(error) => {
      return build_empty(
        normalized_path,
        format!("parse export.pdb header failed: {error}"),
      )
    }
  };

  let mut nodes = Vec::new();
  let mut history_nodes = Vec::new();
  let mut tree_errors = Vec::new();
  let mut order = 0u32;
  let mut folder_total = 0u32;
  let mut playlist_total = 0u32;

  for (ordinal, table) in header.tables.iter().enumerate() {
    if !matches!(
      table.page_type,
      PageType::Plain(PlainPageType::PlaylistTree | PlainPageType::HistoryPlaylists)
    ) {
      continue;
    }

    let pages =
      match pioneer_export_pages::pages(&mut reader, &header, ordinal, Some(&mut tree_errors)) {
        Ok(pages) => pages,
        Err(error) => return build_empty(normalized_path, error),
      };

    for page in pages {
      let page_number = page.header.page_index.0;
      for row in pioneer_export_pages::plain_rows(page) {
        if let PlainRow::HistoryPlaylist(history) = row {
          let id = history.id.0;
          if let Ok(name) = history.name.into_string() {
            history_nodes.push(PioneerPlaylistTreeNodeRecord {
              id,
              parent_id: 0,
              name,
              is_folder: false,
              order: id,
              sort_order: id,
            });
          }
        } else if let PlainRow::PlaylistTreeNode(node) = row {
          let is_folder = node.is_folder();
          let sort_order = node.sort_order;
          let Ok(name) = node.name.into_string() else {
            tree_errors.push(format!(
              "read pages for PlaylistTree failed: page={page_number} reason=decode"
            ));
            continue;
          };
          if is_folder {
            folder_total += 1;
          } else {
            playlist_total += 1;
          }
          nodes.push(PioneerPlaylistTreeNodeRecord {
            id: node.id.0,
            parent_id: node.parent_id.0,
            name,
            is_folder,
            order,
            sort_order,
          });
          order += 1;
        }
      }
    }
  }

  if nodes.is_empty() && history_nodes.is_empty() && !tree_errors.is_empty() {
    return build_empty(normalized_path, tree_errors.join(", "));
  }
  PioneerPlaylistTreeDump {
    export_pdb_path: normalized_path,
    node_total: nodes.len() as u32,
    folder_total,
    playlist_total,
    nodes,
    history_nodes,
    error: None,
  }
}

#[derive(Debug, Default, Clone)]
struct ParsedTrackRow {
  track_id: u32,
  artwork_id: u32,
  artist_id: u32,
  album_id: u32,
  label_id: u32,
  genre_id: u32,
  key_id: u32,
  title: String,
  file_name: String,
  file_path: String,
  analyze_path: String,
  comment: String,
  date_added: String,
  rating: u32,
  color_id: u32,
  bpm: f64,
  duration_sec: u32,
  bitrate: u32,
  sample_rate: u32,
  sample_depth: u32,
  track_number: u32,
  disc_number: u32,
  year: u32,
}

// Convert typed values directly. Debug formatting is not a data format and
// filenames or comments may themselves contain text resembling field names.
fn parse_track_row(track: Track) -> Result<ParsedTrackRow, StringError> {
  let text = track.offsets.inner;
  Ok(ParsedTrackRow {
    track_id: track.id.0,
    artwork_id: track.artwork_id.0,
    artist_id: track.artist_id.0,
    album_id: track.album_id.0,
    label_id: track.label_id.0,
    genre_id: track.genre_id.0,
    key_id: track.key_id.0,
    title: text.title.into_string()?,
    file_name: text.filename.into_string()?,
    file_path: text.file_path.into_string()?,
    analyze_path: text.analyze_path.into_string()?,
    comment: text.comment.into_string()?,
    date_added: text.date_added.into_string()?,
    rating: track.rating.into(),
    color_id: track.color as u32,
    bpm: f64::from(track.tempo) / 100.0,
    duration_sec: track.duration.into(),
    bitrate: track.bitrate,
    sample_rate: track.sample_rate,
    sample_depth: track.sample_depth.into(),
    track_number: track.track_number,
    disc_number: track.disc_number.into(),
    year: track.year.into(),
  })
}

#[path = "pioneer_export_page_rows.rs"]
mod pioneer_export_page_rows;
#[path = "pioneer_export_pages.rs"]
mod pioneer_export_pages;
#[path = "pioneer_export_playlist_entries.rs"]
mod pioneer_export_playlist_entries;
#[path = "pioneer_export_tracks.rs"]
mod pioneer_export_tracks;
pub use pioneer_export_tracks::{read_pioneer_history_tracks, read_pioneer_playlist_tracks};

// This gate never consults the browse cache. The argument is the exact PDB
// image staged by the writer, including any auxiliary tables.
#[napi]
pub fn validate_pioneer_export(bytes: napi::bindgen_prelude::Buffer) -> napi::Result<()> {
  let mut reader = std::io::Cursor::new(bytes.as_ref());
  let header = pioneer_export_pages::header(&mut reader).map_err(napi::Error::from_reason)?;
  let mut seen = std::collections::HashSet::new();
  let mut members = std::collections::HashSet::new();
  for ordinal in 0..header.tables.len() {
    let pages = pioneer_export_pages::pages(&mut reader, &header, ordinal, None)
      .map_err(napi::Error::from_reason)?;
    for row in pages.into_iter().flat_map(pioneer_export_pages::plain_rows) {
      let valid = match row {
        PlainRow::Track(track) => {
          track.id.0 != 0 && seen.insert(track.id.0) && parse_track_row(track).is_ok()
        }
        PlainRow::PlaylistEntry(e) if e.playlist_id.0 > 0 => {
          members.insert(e.track_id.0);
          true
        }
        PlainRow::HistoryPlaylist(t) => t.name.into_string().is_ok(),
        PlainRow::PlaylistTreeNode(t) => t.name.into_string().is_ok(),
        PlainRow::Artist(t) => t.offsets.inner.name.into_string().is_ok(),
        PlainRow::Album(t) => t.offsets.inner.name.into_string().is_ok(),
        PlainRow::Label(t) => t.name.into_string().is_ok(),
        PlainRow::Genre(t) => t.name.into_string().is_ok(),
        PlainRow::Key(t) => t.name.into_string().is_ok(),
        PlainRow::Color(t) => t.name.into_string().is_ok(),
        PlainRow::Artwork(t) => t.path.into_string().is_ok(),
        _ => true,
      };
      if !valid {
        return Err(napi::Error::from_reason("Invalid Device Library record"));
      }
    }
  }
  if !members.is_subset(&seen) {
    return Err(napi::Error::from_reason(
      "Device Library has missing playlist members",
    ));
  }
  Ok(())
}
#[cfg(test)]
mod metadata_tests {
  use super::*;
  use binrw::BinRead;
  use rekordcrate::pdb::{string::DeviceSQLString, ArtistId, TrackId};
  use rekordcrate::util::ColorIndex;

  fn fixture_track() -> Track {
    let src = include_bytes!("../__test__/fixtures/usb-abb.bin");
    Track::read(&mut std::io::Cursor::new(
      &src[2 * 4096 + 40 + 840..3 * 4096],
    ))
    .unwrap()
  }

  #[test]
  fn artist_reference_is_not_original_artist_or_remixer() {
    let mut track = fixture_track();
    track.id = TrackId(9);
    track.orig_artist_id = ArtistId(8);
    track.remixer_id = ArtistId(7);
    track.artist_id = ArtistId(42);
    let row = parse_track_row(track.clone()).unwrap();
    assert_eq!(row.artist_id, 42);
    assert_eq!(row.track_id, 9);
    track.artist_id = ArtistId(0);
    assert_eq!(parse_track_row(track).unwrap().artist_id, 0);
  }

  #[test]
  fn display_text_cannot_supply_a_track_field() {
    let mut track = fixture_track();
    let title = "夜曲\n\"DJ\" \\ 𠮷";
    let comment = "title: DeviceSQLString(\"spoof\"), tempo: 1, id: TrackId(22)";
    track.offsets.inner.title = DeviceSQLString::new(title).unwrap();
    track.offsets.inner.comment = DeviceSQLString::new(comment).unwrap();
    track.tempo = 12825;
    let row = parse_track_row(track).unwrap();
    assert_eq!(row.bpm, 128.25);
    assert_eq!(row.track_id, 1);
    assert_eq!(row.title, title);
    assert_eq!(row.comment, comment);
  }

  #[test]
  fn parses_track_rating_and_color_including_unset() {
    let mut track = fixture_track();
    track.rating = 4;
    track.color = ColorIndex::Aqua;
    let row = parse_track_row(track.clone()).unwrap();
    assert_eq!((row.rating, row.color_id), (4, 6));
    track.rating = 0;
    track.color = ColorIndex::None;
    let row = parse_track_row(track).unwrap();
    assert_eq!((row.rating, row.color_id), (0, 0));
  }
}
