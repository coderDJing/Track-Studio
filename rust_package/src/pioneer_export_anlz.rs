use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::result::Result as StdResult;

use super::{
  PioneerBeatGridDump, PioneerBeatGridEntry, PioneerDetailWaveformColumn,
  PioneerDetailWaveformDump, PioneerPreviewWaveformColumn, PioneerPreviewWaveformDump,
};
use crate::pioneer_anlz_raw;
use crate::pioneer_anlz_raw::RawAnlzSection;

fn waveform_candidates(input: &Path, style: &str) -> Vec<PathBuf> {
  let extensions = if style == "threeBand" {
    ["2EX", "EXT", "DAT"]
  } else {
    ["EXT", "DAT", "2EX"]
  };
  let mut files = extensions.map(|ext| input.with_extension(ext)).to_vec();
  if !files.iter().any(|file| file == input) {
    files.push(input.to_path_buf());
  }
  files
}

fn waveform_entries(section: &RawAnlzSection, stride: usize) -> Option<&[u8]> {
  let word =
    |offset| pioneer_anlz_raw::read_be_u32(section.header_data.get(offset..offset + 4)?).ok();
  let mono = matches!(&section.kind, b"PWAV" | b"PWV2");
  if !mono && word(0)? as usize != stride {
    return None;
  }
  let count = word(if mono { 0 } else { 4 })? as usize;
  if count == 0 {
    return None;
  }
  section.content.get(..count.checked_mul(stride)?)
}

fn preview_column(
  height: u8,
  rgb: [u8; 3],
  intensity: Option<u8>,
  bands: Option<[u8; 3]>,
) -> PioneerPreviewWaveformColumn {
  PioneerPreviewWaveformColumn {
    back_height: height,
    front_height: rgb[2],
    back_color_r: rgb[0],
    back_color_g: rgb[1],
    back_color_b: rgb[2],
    front_color_r: rgb[0],
    front_color_g: rgb[1],
    front_color_b: rgb[2],
    intensity,
    band_low: bands.map(|v| v[0]),
    band_mid: bands.map(|v| v[1]),
    band_high: bands.map(|v| v[2]),
  }
}

fn parse_preview(
  sections: &[RawAnlzSection],
  style: &str,
) -> Option<(&'static str, Vec<PioneerPreviewWaveformColumn>)> {
  let entries = |tag: &[u8; 4], stride| {
    sections
      .iter()
      .filter(|section| &section.kind == tag)
      .find_map(|section| waveform_entries(section, stride))
  };
  if let Some(bytes) = entries(b"PWV6", 3).filter(|_| style == "threeBand") {
    let columns = bytes
      .chunks_exact(3)
      .map(|c| {
        preview_column(
          c[0].max(c[1]).max(c[2]),
          [0; 3],
          None,
          Some([c[0], c[1], c[2]]),
        )
      })
      .collect();
    return Some(("threeBand", columns));
  }
  let rgb = entries(b"PWV4", 6);
  if let Some(bytes) = rgb {
    if style == "blue" {
      // EXT 的 1200 列轮廓和同一时间片中最高 BLUE 帧的亮度。
      let frames = sections
        .iter()
        .filter(|s| &s.kind == b"PWV3" && read_pioneer_detail_rate(s).is_some())
        .find_map(|s| waveform_entries(s, 1));
      if let Some(frames) = frames {
        let count = bytes.len() / 6;
        let columns = bytes
          .chunks_exact(6)
          .enumerate()
          .map(|(i, c)| {
            let first = i * frames.len() / count;
            let end = ((i + 1) * frames.len() / count).max(first + 1);
            let peak = frames[first..end]
              .iter()
              .copied()
              .reduce(|a, b| if b & 31 > a & 31 { b } else { a })
              .unwrap_or(0);
            preview_column(
              scale_pioneer_waveform_level(c[3].max(c[4]).max(c[5]), 127),
              [0; 3],
              Some(peak >> 5),
              None,
            )
          })
          .collect();
        return Some(("blue", columns));
      }
    } else {
      let columns = bytes
        .chunks_exact(6)
        .map(|c| preview_column(c[3].max(c[4]).max(c[5]), [c[3], c[4], c[5]], None, None))
        .collect();
      return Some(("rgb", columns));
    }
  }
  for tag in [b"PWAV", b"PWV2"] {
    if let Some(bytes) = entries(tag, 1) {
      let columns = bytes
        .iter()
        .map(|v| {
          let (height, intensity) = if tag == b"PWAV" {
            (scale_pioneer_waveform_level(v & 31, 31), v >> 5)
          } else {
            (scale_pioneer_waveform_level(v & 15, 15), 2)
          };
          preview_column(height, [0; 3], Some(intensity), None)
        })
        .collect();
      return Some(("blue", columns));
    }
  }
  if style != "threeBand" && entries(b"PWV6", 3).is_some() {
    return parse_preview(sections, "threeBand");
  }
  None
}

#[napi]
pub fn read_pioneer_preview_waveform(
  analyze_file_path: String,
  preference: Option<String>,
) -> PioneerPreviewWaveformDump {
  fn build_empty(
    analyze_file_path: String,
    error: impl Into<String>,
  ) -> PioneerPreviewWaveformDump {
    PioneerPreviewWaveformDump {
      analyze_file_path,
      preview_file_path: String::new(),
      style: String::new(),
      column_count: 0,
      max_height: 0,
      columns: Vec::new(),
      error: Some(error.into()),
    }
  }

  let normalized_path = analyze_file_path.trim().to_string();
  if normalized_path.is_empty() {
    return build_empty(analyze_file_path, "analyze_file_path is empty");
  }

  let style = preference.as_deref().unwrap_or("rgb");
  let mut last_error = None;
  let mut alternate = None;
  for candidate in waveform_candidates(Path::new(&normalized_path), style) {
    if !candidate.exists() {
      continue;
    }
    let sections = match pioneer_anlz_raw::read_pioneer_anlz_sections(&candidate) {
      Ok(value) => value,
      Err(error) => {
        last_error = Some(format!("{}: {error}", candidate.display()));
        continue;
      }
    };
    let dump =
      |(kind, columns): (&str, Vec<PioneerPreviewWaveformColumn>)| PioneerPreviewWaveformDump {
        analyze_file_path: normalized_path.clone(),
        preview_file_path: candidate.to_string_lossy().to_string(),
        style: kind.to_string(),
        column_count: columns.len() as u32,
        max_height: columns
          .iter()
          .map(|c| u32::from(c.back_height))
          .max()
          .unwrap_or(0),
        columns,
        error: None,
      };
    if let Some(parsed) = parse_preview(&sections, style) {
      return dump(parsed);
    }
    if style == "blue" && alternate.is_none() {
      alternate = parse_preview(&sections, "rgb").map(dump);
    }
  }
  if let Some(dump) = alternate {
    return dump;
  }

  build_empty(
    normalized_path,
    last_error.unwrap_or_else(|| "preview waveform file not found".to_string()),
  )
}

fn build_pioneer_beat_grid_candidates(input_path: &Path) -> Vec<PathBuf> {
  let mut candidates = Vec::new();
  let mut seen = HashSet::new();
  let mut push_unique = |path: PathBuf| {
    let key = crate::file_path_comparison::file_path_key(&path.to_string_lossy());
    if seen.insert(key) {
      candidates.push(path);
    }
  };

  let normalized = input_path.to_path_buf();
  push_unique(normalized.with_extension("DAT"));
  push_unique(normalized);
  candidates
}

fn read_pioneer_beat_grid_from_file(
  grid_path: &Path,
) -> StdResult<Vec<PioneerBeatGridEntry>, String> {
  let sections = pioneer_anlz_raw::read_pioneer_anlz_sections(grid_path)
    .map_err(|error| format!("parse beat grid file failed: {error}"))?;
  let section = sections
    .iter()
    .find(|section| pioneer_anlz_raw::section_kind_eq(section, b"PQTZ"))
    .ok_or_else(|| "missing PQTZ section".to_string())?;
  parse_pioneer_pqtz_section(section)
}

fn parse_pioneer_pqtz_section(
  section: &pioneer_anlz_raw::RawAnlzSection,
) -> StdResult<Vec<PioneerBeatGridEntry>, String> {
  if section.header_data.len() < 12 {
    return Err("PQTZ header is too short".to_string());
  }
  let entry_count = pioneer_anlz_raw::read_be_u32(&section.header_data[8..12])?;
  let required_size = usize::try_from(entry_count)
    .ok()
    .and_then(|count| count.checked_mul(8))
    .ok_or_else(|| "PQTZ entry size overflow".to_string())?;
  if section.content.len() < required_size {
    return Err(format!(
      "PQTZ content is too short: expected {required_size}, got {}",
      section.content.len()
    ));
  }

  let mut previous_time_ms: Option<u32> = None;
  let mut entries = Vec::with_capacity(entry_count as usize);
  for chunk in section.content[..required_size].chunks_exact(8) {
    let beat_number = u16::from_be_bytes([chunk[0], chunk[1]]);
    let tempo = u16::from_be_bytes([chunk[2], chunk[3]]);
    let time_ms = u32::from_be_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
    if !(1..=4).contains(&beat_number) {
      return Err(format!("invalid PQTZ beat number: {beat_number}"));
    }
    if tempo == 0 {
      return Err("invalid PQTZ tempo: 0".to_string());
    }
    if previous_time_ms.is_some_and(|previous| time_ms <= previous) {
      return Err("PQTZ times are not strictly increasing".to_string());
    }
    previous_time_ms = Some(time_ms);
    entries.push(PioneerBeatGridEntry {
      beat_number: beat_number as u8,
      bpm: f64::from(tempo) / 100.0,
      time_ms: f64::from(time_ms),
    });
  }
  if entries.is_empty() {
    return Err("PQTZ has no entries".to_string());
  }
  Ok(entries)
}

#[cfg(test)]
mod pioneer_beat_grid_tests {
  use super::{parse_pioneer_detail_waveform_sections, parse_pioneer_pqtz_section};
  use crate::pioneer_anlz_raw::RawAnlzSection;

  #[test]
  fn parses_full_pqtz_entries_in_timeline_milliseconds() {
    let section = RawAnlzSection {
      kind: *b"PQTZ",
      header_data: [0u8, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 2].to_vec(),
      content: [
        0, 1, 0x25, 0x80, 0, 0, 0, 111, // 96.00 BPM, downbeat at 111 ms
        0, 2, 0x25, 0x80, 0, 0, 2, 99,
      ]
      .to_vec(),
    };

    let entries = parse_pioneer_pqtz_section(&section).expect("PQTZ should parse");
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].beat_number, 1);
    assert_eq!(entries[0].bpm, 96.0);
    assert_eq!(entries[0].time_ms, 111.0);
    assert_eq!(entries[1].beat_number, 2);
    assert_eq!(entries[1].time_ms, 611.0);
  }

  #[test]
  fn parses_pwv5_rgb_detail_waveform_columns() {
    let value = (7u16 << 13) | (4u16 << 10) | (1u16 << 7) | (31u16 << 2);
    let sections = [RawAnlzSection {
      kind: *b"PWV5",
      header_data: [0u8, 0, 0, 2, 0, 0, 0, 1, 0, 150, 3, 5].to_vec(),
      content: value.to_be_bytes().to_vec(),
    }];

    let parsed =
      parse_pioneer_detail_waveform_sections(&sections, "rgb").expect("PWV5 should parse");
    assert_eq!(parsed.style, "rgb");
    assert_eq!(parsed.detail_rate, Some(150.0));
    assert_eq!(parsed.columns.len(), 1);
    assert_eq!(parsed.columns[0].height, 255);
    assert_eq!(parsed.columns[0].color_r, 255);
    assert_eq!(parsed.columns[0].color_g, 145);
    assert_eq!(parsed.columns[0].color_b, 36);
  }

  #[test]
  fn parses_pwv3_blue_detail_waveform_columns() {
    let sections = [RawAnlzSection {
      kind: *b"PWV3",
      header_data: [0u8, 0, 0, 1, 0, 0, 0, 1, 0, 150, 0, 0].to_vec(),
      content: vec![0xbf],
    }];

    let parsed =
      parse_pioneer_detail_waveform_sections(&sections, "rgb").expect("PWV3 should parse");
    assert_eq!(parsed.style, "blue");
    assert_eq!(parsed.detail_rate, Some(150.0));
    assert_eq!(parsed.columns.len(), 1);
    assert_eq!(parsed.columns[0].height, 255);
    assert_eq!(parsed.columns[0].intensity, Some(5));
  }

  #[test]
  fn parses_pwv7_native_frequency_bands_without_reanalysis() {
    let sections = [RawAnlzSection {
      kind: *b"PWV7",
      header_data: [0u8, 0, 0, 3, 0, 0, 0, 1, 0, 150, 0, 0].to_vec(),
      content: vec![11, 73, 127],
    }];

    let parsed =
      parse_pioneer_detail_waveform_sections(&sections, "rgb").expect("PWV7 should parse");
    assert_eq!(parsed.style, "triband-detail");
    assert_eq!(parsed.detail_rate, Some(150.0));
    assert_eq!(parsed.columns.len(), 1);
    assert_eq!(parsed.columns[0].height, 127);
    assert_eq!(parsed.columns[0].band_low, Some(11));
    assert_eq!(parsed.columns[0].band_mid, Some(73));
    assert_eq!(parsed.columns[0].band_high, Some(127));
  }

  #[test]
  fn blue_preview_uses_ext_envelope_and_peak_frame_shade() {
    let sections = [
      RawAnlzSection {
        kind: *b"PWV4",
        header_data: vec![0, 0, 0, 6, 0, 0, 0, 2],
        content: vec![0, 0, 0, 63, 127, 32, 0, 0, 0, 0, 0, 0],
      },
      RawAnlzSection {
        kind: *b"PWV3",
        header_data: vec![0, 0, 0, 1, 0, 0, 0, 4, 0, 150, 0, 0],
        content: vec![0xe1, 0x5f, 0, 0],
      },
    ];
    let (style, columns) = super::parse_preview(&sections, "blue").unwrap();
    assert_eq!(style, "blue");
    assert_eq!(columns[0].intensity, Some(2));
    assert_eq!(columns[0].back_height, 255);
    assert_eq!(columns[1].back_height, 0);
    let (style, columns) = super::parse_preview(&sections, "rgb").unwrap();
    assert_eq!(style, "rgb");
    assert_eq!(columns[0].back_height, 127);
    assert_eq!(columns[0].back_color_r, 63);
  }

  #[test]
  fn legacy_mono_previews_and_truncated_tags() {
    for (tag, shade) in [(b"PWAV", 7), (b"PWV2", 2)] {
      let mut sections = [RawAnlzSection {
        kind: *tag,
        header_data: vec![0, 0, 0, 2],
        content: vec![0xff, 0],
      }];
      let (style, columns) = super::parse_preview(&sections, "rgb").unwrap();
      assert_eq!(style, "blue");
      assert_eq!(columns[0].intensity, Some(shade));
      assert_eq!(columns[0].back_height, 255);
      assert_eq!(columns[1].back_height, 0);
      sections[0].content.pop();
      assert!(super::parse_preview(&sections, "blue").is_none());
      sections[0].header_data[3] = 0;
      assert!(super::parse_preview(&sections, "blue").is_none());
    }
  }

  #[test]
  fn skips_malformed_detail_tags_and_does_not_use_overviews_for_detail() {
    let sections = [
      RawAnlzSection {
        kind: *b"PWV6",
        header_data: vec![0, 0, 0, 3, 0, 0, 0, 1],
        content: vec![1, 2, 3],
      },
      RawAnlzSection {
        kind: *b"PWV3",
        header_data: vec![0, 0, 0, 1, 0, 0, 0, 2, 0, 150, 0, 0],
        content: vec![1],
      },
      RawAnlzSection {
        kind: *b"PWV7",
        header_data: vec![0, 0, 0, 3, 0, 0, 0, 1, 0, 150, 0, 0],
        content: vec![4, 5, 6],
      },
    ];
    for style in ["blue", "threeBand"] {
      let parsed = parse_pioneer_detail_waveform_sections(&sections, style).unwrap();
      assert_eq!(parsed.style, "triband-detail");
      assert_eq!(parsed.columns[0].band_low, Some(4));
    }
  }

  #[test]
  fn pwv6_is_an_overview_only() {
    let sections = [RawAnlzSection {
      kind: *b"PWV6",
      header_data: [0u8, 0, 0, 3, 0, 0, 0, 1].to_vec(),
      content: vec![8, 4, 2],
    }];

    assert!(parse_pioneer_detail_waveform_sections(&sections, "threeBand").is_err());
    let (style, columns) = super::parse_preview(&sections, "threeBand").unwrap();
    assert_eq!(style, "threeBand");
    assert_eq!(columns[0].band_low, Some(8));
    assert_eq!(columns[0].band_mid, Some(4));
    assert_eq!(columns[0].band_high, Some(2));
  }
}

#[napi]
pub fn read_pioneer_beat_grid(analyze_file_path: String) -> PioneerBeatGridDump {
  fn build_empty(analyze_file_path: String, error: impl Into<String>) -> PioneerBeatGridDump {
    PioneerBeatGridDump {
      analyze_file_path,
      grid_file_path: String::new(),
      entries: Vec::new(),
      error: Some(error.into()),
    }
  }

  let normalized_path = analyze_file_path.trim().to_string();
  if normalized_path.is_empty() {
    return build_empty(analyze_file_path, "analyze_file_path is empty");
  }

  let input_path = Path::new(&normalized_path);
  let candidates = build_pioneer_beat_grid_candidates(input_path);
  let mut last_error: Option<String> = None;
  for candidate in candidates {
    if !candidate.exists() {
      continue;
    }
    match read_pioneer_beat_grid_from_file(&candidate) {
      Ok(entries) => {
        return PioneerBeatGridDump {
          analyze_file_path: normalized_path,
          grid_file_path: candidate.to_string_lossy().to_string(),
          entries,
          error: None,
        }
      }
      Err(error) => last_error = Some(format!("{}: {error}", candidate.to_string_lossy())),
    }
  }

  build_empty(
    normalized_path,
    last_error.unwrap_or_else(|| "PQTZ grid file not found".to_string()),
  )
}

fn scale_pioneer_waveform_level(value: u8, max_value: u8) -> u8 {
  if max_value == 0 {
    0
  } else {
    ((u16::from(value) * 255) / u16::from(max_value)).min(255) as u8
  }
}

struct ParsedPioneerDetailWaveform {
  style: String,
  detail_rate: Option<f64>,
  columns: Vec<PioneerDetailWaveformColumn>,
}

fn read_pioneer_detail_rate(section: &pioneer_anlz_raw::RawAnlzSection) -> Option<f64> {
  // PWV3/PWV5/PWV7 的第三个 u32 高 16 位是列频率；官方文件为 0x00960000
  // （150Hz），PWV5 低 16 位还带有格式标志，不能把整个 u32 当作频率。
  let value = pioneer_anlz_raw::read_be_u32(section.header_data.get(8..12)?).ok()?;
  let rate = value >> 16;
  (rate > 0).then_some(f64::from(rate))
}

fn parse_pioneer_detail_waveform_sections(
  sections: &[RawAnlzSection],
  preference: &str,
) -> StdResult<ParsedPioneerDetailWaveform, String> {
  let tags = match preference {
    "blue" => [b"PWV3", b"PWV5", b"PWV7"],
    "threeBand" => [b"PWV7", b"PWV5", b"PWV3"],
    _ => [b"PWV5", b"PWV3", b"PWV7"],
  };
  for tag in tags {
    let (stride, style) = match tag {
      b"PWV3" => (1, "blue"),
      b"PWV5" => (2, "rgb"),
      _ => (3, "triband-detail"),
    };
    for section in sections.iter().filter(|s| &s.kind == tag) {
      let Some(rate) = read_pioneer_detail_rate(section) else {
        continue;
      };
      let Some(bytes) = waveform_entries(section, stride) else {
        continue;
      };
      let columns = bytes
        .chunks_exact(stride)
        .map(|c| {
          let mut column = PioneerDetailWaveformColumn {
            height: 0,
            intensity: None,
            color_r: 0,
            color_g: 0,
            color_b: 0,
            band_low: None,
            band_mid: None,
            band_high: None,
          };
          match tag {
            b"PWV3" => {
              column.height = scale_pioneer_waveform_level(c[0] & 31, 31);
              column.intensity = Some(c[0] >> 5);
            }
            b"PWV5" => {
              let value = u16::from_be_bytes([c[0], c[1]]);
              let channel =
                |shift: u32| scale_pioneer_waveform_level(((value >> shift) & 7) as u8, 7);
              column.height = scale_pioneer_waveform_level(((value >> 2) & 31) as u8, 31);
              column.color_r = channel(13);
              column.color_g = channel(10);
              column.color_b = channel(7);
            }
            _ => {
              column.height = c[0].max(c[1]).max(c[2]);
              column.band_low = Some(c[0]);
              column.band_mid = Some(c[1]);
              column.band_high = Some(c[2]);
            }
          }
          column
        })
        .collect();
      return Ok(ParsedPioneerDetailWaveform {
        style: style.to_string(),
        detail_rate: Some(rate),
        columns,
      });
    }
  }
  Err("missing supported PWV3/PWV5/PWV7 detail waveform section".to_string())
}

#[napi]
pub fn read_pioneer_detail_waveform(
  analyze_file_path: String,
  preference: Option<String>,
) -> PioneerDetailWaveformDump {
  fn build_empty(analyze_file_path: String, error: impl Into<String>) -> PioneerDetailWaveformDump {
    PioneerDetailWaveformDump {
      analyze_file_path,
      detail_file_path: String::new(),
      style: String::new(),
      detail_rate: None,
      column_count: 0,
      columns: Vec::new(),
      error: Some(error.into()),
    }
  }

  let normalized_path = analyze_file_path.trim().to_string();
  if normalized_path.is_empty() {
    return build_empty(analyze_file_path, "analyze_file_path is empty");
  }
  let style = preference.as_deref().unwrap_or("rgb");
  let candidates = waveform_candidates(Path::new(&normalized_path), style);
  let mut last_error = None;
  for candidate in candidates {
    if !candidate.exists() {
      continue;
    }
    match pioneer_anlz_raw::read_pioneer_anlz_sections(&candidate)
      .and_then(|sections| parse_pioneer_detail_waveform_sections(&sections, style))
    {
      Ok(parsed) => {
        return PioneerDetailWaveformDump {
          analyze_file_path: normalized_path,
          detail_file_path: candidate.to_string_lossy().to_string(),
          style: parsed.style,
          detail_rate: parsed.detail_rate,
          column_count: parsed.columns.len() as u32,
          columns: parsed.columns,
          error: None,
        }
      }
      Err(error) => last_error = Some(format!("{}: {error}", candidate.to_string_lossy())),
    }
  }
  build_empty(
    normalized_path,
    last_error.unwrap_or_else(|| "detail waveform file not found".to_string()),
  )
}
