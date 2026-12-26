//! Field-aware DeviceSQL decoding adapted from Track Go 8b5fe0a.
use binrw::BinRead;
use std::io::{Cursor, Read, Seek, SeekFrom};

use rekordcrate::pdb::{
  offset_array::OffsetArrayItems, string::DeviceSQLString, Page, PlainRow, Row, Track, TrackStrings,
};

fn half(bytes: &[u8], offset: usize) -> Option<u16> {
  Some(u16::from_le_bytes(
    bytes.get(offset..offset + 2)?.try_into().ok()?,
  ))
}

fn word(bytes: &[u8], offset: usize) -> Option<u32> {
  Some(u32::from_le_bytes(
    bytes.get(offset..offset + 4)?.try_into().ok()?,
  ))
}

// Callers buffer tentative results until the entire footer has been verified.
fn visit_declared_rows(
  bytes: &[u8],
  mut visit: impl FnMut(usize, &[u8]) -> Option<()>,
) -> Option<()> {
  let page_size = bytes.len();
  const HEAP_START: usize = 40;
  if *bytes.get(27)? & 0x40 != 0 {
    return Some(());
  }
  let packed = word(bytes, 24)? & 0x00ff_ffff;
  let slots = (packed & 0x1fff) as usize;
  let used = usize::from(half(bytes, 30)?);
  if used % 4 != 0
    || HEAP_START + used + usize::from(half(bytes, 28)?) + 2 * slots + 4 * slots.div_ceil(16)
      != page_size
  {
    return None;
  }

  let mut offsets = Vec::with_capacity(slots + 1);
  for slot in 0..slots {
    let footer = page_size - (slot / 16) * 36;
    let offset = usize::from(half(bytes, footer - 6 - (slot % 16) * 2)?);
    if offset >= used || offset % 4 != 0 || offsets.last().is_some_and(|last| *last >= offset) {
      return None;
    }
    offsets.push(offset);
  }
  offsets.push(used);

  let mut live = 0;
  for (slot, bounds) in offsets.windows(2).enumerate() {
    let mask = half(bytes, page_size - (slot / 16) * 36 - 4)?;
    if mask & (1 << (slot % 16)) != 0 {
      live += 1;
      visit(
        HEAP_START + bounds[0],
        &bytes[HEAP_START + bounds[0]..HEAP_START + bounds[1]],
      )?;
    }
  }
  if !slots.is_multiple_of(16)
    && half(bytes, page_size - (slots / 16) * 36 - 4)? >> (slots % 16) != 0
  {
    return None;
  }
  (live == packed >> 13).then_some(())
}

// DeviceSQL uses tag 0x90 for both UTF-16LE text and a special recording
// identifier. Only track column zero can hold that identifier. Decode the
// complete field inside its live row before the untyped reader can guess.
fn long_text(row: &[u8], at: usize, isrc: bool) -> Option<DeviceSQLString> {
  let end = at + usize::from(half(row, at + 1)?);
  let payload = row.get(at + 4..end)?;
  if row[at] != 0x90 || row[at + 3] != 0 || payload.len() % 2 != 0 {
    return None;
  }
  if isrc && payload.first() == Some(&3) {
    let code = payload[1..].strip_suffix(&[0])?;
    if code.len() != 12 || !code.iter().all(u8::is_ascii_graphic) {
      return None;
    }
    return DeviceSQLString::new_isrc(std::str::from_utf8(code).ok()?.to_owned()).ok();
  }
  let units = payload
    .chunks_exact(2)
    .map(|b| u16::from_le_bytes([b[0], b[1]]));
  let decoded = char::decode_utf16(units)
    .collect::<Result<String, _>>()
    .ok()?;
  if decoded.contains('\0') {
    return None;
  }
  DeviceSQLString::new(&decoded).ok()
}

fn string_offset(row: &[u8], base: usize, field: usize) -> Option<usize> {
  let width = if half(row, 0)? & 4 != 0 { 2 } else { 1 };
  let pos = base + width * (1 + field);
  let at = if width == 2 {
    usize::from(half(row, pos)?)
  } else {
    usize::from(*row.get(pos)?)
  };
  let fields = if base == 0x5c { 21 } else { 1 };
  (at >= base + width * (1 + fields)).then_some(at)
}

struct TextField {
  at: usize,
  index: usize,
  value: DeviceSQLString,
}

enum RowText {
  Track(Vec<TextField>),
  Name(TextField),
}

// Offsets are relative to this record. A valid string elsewhere on this
// page can belong to a different song. Also reject a length that consumes
// another column's header, even if that happens to form valid UTF-16.
fn track_text(row: &[u8]) -> Option<Vec<TextField>> {
  let mut fields = Vec::new();
  let mut spans = [(0, 0); 21];
  for (index, span) in spans.iter_mut().enumerate() {
    let at = string_offset(row, 0x5c, index)?;
    let tag = *row.get(at)?;
    let len = if tag & 1 != 0 {
      usize::from(tag >> 1)
    } else {
      let size = usize::from(half(row, at + 1)?);
      if size < 4 {
        return None;
      }
      size
    };
    if len == 0 || at + len > row.len() {
      return None;
    }
    *span = (at, at + len);
    if tag == 0x90 {
      let value = long_text(row, at, index == 0)?;
      fields.push(TextField { at, index, value });
    }
  }
  // Allow shared offsets and out-of-order strings. A placeholder must
  // never change a byte inside a neighboring field.
  if !fields.is_empty() {
    spans.sort_unstable();
    for pair in spans.windows(2) {
      if pair[0].0 != pair[1].0 && pair[0].1 > pair[1].0 {
        return None;
      }
    }
  }
  Some(fields)
}

fn set_track_text(track: &mut Track, fields: Vec<TextField>) {
  if fields.is_empty() {
    return;
  }
  // Use the crate's column order, including fields not shown in the UI.
  let mut strings = track.offsets.inner.as_items().map(Clone::clone);
  for field in fields {
    strings[field.index] = field.value;
  }
  track.offsets.inner = TrackStrings::from_items(strings);
}

fn name_slot(item: &mut PlainRow) -> Option<&mut DeviceSQLString> {
  Some(match item {
    PlainRow::Artist(a) => &mut a.offsets.inner.name,
    PlainRow::Album(a) => &mut a.offsets.inner.name,
    PlainRow::Genre(g) => &mut g.name,
    PlainRow::Label(l) => &mut l.name,
    PlainRow::Artwork(a) => &mut a.path,
    PlainRow::Color(c) => &mut c.name,
    PlainRow::ColumnEntry(c) => &mut c.column_name,
    PlainRow::Key(k) => &mut k.name,
    PlainRow::PlaylistTreeNode(n) => &mut n.name,
    PlainRow::HistoryPlaylist(h) => &mut h.name,
    _ => return None,
  })
}

pub(super) struct PageText(Vec<(usize, RowText)>);

impl PageText {
  pub(super) fn prepare(bytes: &mut [u8]) -> Result<Self, &'static str> {
    let table = word(bytes, 8).ok_or("pageStructure")?;
    let mut rows = Vec::new();
    if table != 0 && (!matches!(table, 1..=7 | 11 | 13 | 16) || !bytes.contains(&0x90)) {
      return Ok(Self(rows));
    }
    let mut markers = Vec::new();
    let mut invalid_track = false;
    visit_declared_rows(bytes, |start, row| {
      if table == 0 {
        let Some(fields) = track_text(row) else {
          invalid_track = true;
          return Some(());
        };
        if legacy_track_marker(row) {
          markers.push(start + 0x5c);
        }
        if !fields.is_empty() {
          rows.push((start, RowText::Track(fields)));
        }
      } else {
        let at = match table {
          1 | 4 | 11 | 13 | 16 => 4,
          2 => string_offset(row, 8, 0)?,
          3 => string_offset(row, 20, 0)?,
          5 | 6 => 8,
          7 => 20,
          _ => return None,
        };
        if *row.get(at)? == 0x90 {
          let value = long_text(row, at, false)?;
          rows.push((
            start,
            RowText::Name(TextField {
              at,
              index: 0,
              value,
            }),
          ));
        }
      }
      Some(())
    })
    .ok_or(if table == 0 {
      "pageStructure"
    } else {
      "rowBoundary"
    })?;
    if invalid_track {
      return Err("rowBoundary");
    }

    // Only after validating the entire footer. These are offset-addressed
    // fields or final names. An empty short string keeps the generic parser
    // out of the payload. This scratch page is never used for writing.
    for marker in markers {
      bytes[marker] = 3;
    }
    for (start, row) in &rows {
      let fields = match row {
        RowText::Track(fields) => fields.as_slice(),
        RowText::Name(field) => std::slice::from_ref(field),
      };
      for field in fields {
        bytes[start + field.at] = 3;
      }
    }
    Ok(Self(rows))
  }

  pub(super) fn apply(self, page: &mut Page) -> Result<(), &'static str> {
    for (start, row) in self.0 {
      let item = page
        .content
        .as_data_mut()
        .and_then(|data| data.rows.get_mut(&((start - 40) as u16)));
      let Some(Row::Plain(item)) = item else {
        return Err("rowBoundary");
      };
      match (row, item) {
        (RowText::Track(fields), PlainRow::Track(t)) => set_track_text(t, fields),
        (RowText::Name(field), item) => {
          *name_slot(item).ok_or("rowBoundary")? = field.value;
        }
        _ => return Err("rowBoundary"),
      }
    }
    Ok(())
  }
}

fn read_track(row: &[u8]) -> Option<Track> {
  if half(row, 0)? != 0x24 {
    return None;
  }
  let fields = track_text(row)?;
  let mut view = row.to_vec();
  if legacy_track_marker(row) {
    view[0x5c] = 3;
  }
  for field in &fields {
    view[field.at] = 3;
  }
  let mut track = Track::read(&mut Cursor::new(view)).ok()?;
  set_track_text(&mut track, fields);
  Some(track)
}

// Only the decoder's page buffer is mutable. The older 0x24 record layout
// has the same 21 bounded u16 offsets but the preceding word can be 0 or 2.
// rekordcrate 0.4 reads that word as a constant 3. Never serialize this view.
fn legacy_track_marker(row: &[u8]) -> bool {
  half(row, 0) == Some(0x24) && matches!(half(row, 0x5c), Some(0 | 2))
}

// Table 19 is export metadata, distinct from play history (11 and 12).
// Our reader does not expose this table. Verify each live record against
// the variable label offset used by UsbPdbPlan._exportMetadata. The stock
// decoder expects a fixed label at 30, rejecting longer versions and padding.
pub(super) fn check_export_page(bytes: &[u8; 4096]) -> Result<(), &'static str> {
  visit_declared_rows(bytes, |_, row| {
    if half(row, 0)? != 0x280 || word(row, 8)? != 0 || *row.get(12)? != 23 || *row.get(23)? != 25 {
      return None;
    }
    let date = row.get(13..23)?;
    if !date.iter().enumerate().all(|(i, &b)| {
      if i == 4 || i == 7 {
        b == b'-'
      } else {
        b.is_ascii_digit()
      }
    }) {
      return None;
    }
    let tag = *row.get(25)?;
    let end = 25 + usize::from(tag >> 1);
    if tag & 1 == 0 || !matches!(row.get(26..end)?, b"1000" | b"10000" | b"1.0.0") {
      return None;
    }
    let at = usize::from(*row.get(24)?);
    let label = *row.get(at)?;
    if at != end
      && !(at == end.next_multiple_of(4)
        && label & 1 == 0
        && row.get(end..at)?.iter().all(|&v| v == 0))
    {
      return None;
    }
    let value = if label & 1 != 0 {
      let count = usize::from(label >> 1);
      row.get(at + 1..at + count)?
    } else {
      let len = usize::from(half(row, at + 1)?);
      if !matches!(label, 0x40 | 0x90) || *row.get(at + 3)? != 0 {
        return None;
      }
      row.get(at + 4..at + len)?
    };
    if label == 0x90 {
      if value.len() % 2 != 0 || value.len() > 8192 {
        return None;
      }
      let units = value
        .chunks_exact(2)
        .map(|p| u16::from_le_bytes([p[0], p[1]]));
      if char::decode_utf16(units).any(|c| !matches!(c, Ok(v) if v != '\0')) {
        return None;
      }
    } else if value.contains(&0) || value.len() > 4096 {
      return None;
    }
    Some(())
  })
  .ok_or("decode")
}

/// Browsing only. Follow the declared track chain from the failed page.
/// A row gets its own bounded cursor so an invalid offset cannot consume
/// another song. A page with an untrustworthy footer contributes no rows.
pub(super) fn browse_track_tail(
  reader: &mut std::fs::File,
  table: &rekordcrate::pdb::Table,
  prefix: &[Page],
  mut visit: impl FnMut(u32, Option<rekordcrate::pdb::Track>),
) {
  let mut seen: std::collections::HashSet<_> = prefix
    .iter()
    .map(|p| p.header.page_index.offset(1))
    .collect();
  let mut id = prefix.last().map_or_else(
    || table.first_page.offset(1),
    |p| p.header.next_page.offset(1),
  );
  let mut bytes = [0; 4096];
  while id != 0 && seen.insert(id) {
    if reader.seek(SeekFrom::Start(id * 4096)).is_err()
      || reader.read_exact(&mut bytes).is_err()
      || word(&bytes, 0) != Some(0)
      || word(&bytes, 4) != Some(id as u32)
      || word(&bytes, 8) != Some(0)
    {
      break;
    }
    let mut rows = Vec::new();
    if visit_declared_rows(&bytes, |_, row| {
      let Some(track_id) = word(row, 0x48) else {
        // The slot boundaries can still be trustworthy when only
        // this row is too short. Never borrow an ID from its neighbor.
        return Some(());
      };
      let decoded = read_track(row);
      rows.push((track_id, decoded));
      Some(())
    })
    .is_some()
    {
      // Never emit tentative rows from a page with a bad footer. Its
      // separately checked header can still lead to the next track
      // page, which must pass the same identity and footer checks.
      for (track_id, decoded) in rows {
        visit(track_id, decoded);
      }
    }
    if id == table.last_page.offset(1) {
      break;
    }
    id = u64::from(word(&bytes, 12).unwrap_or_default());
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn page_reader_decodes_names_before_guessing_from_their_first_byte() {
    use rekordcrate::pdb::DatabaseType;
    for (table, offset) in [
      (1, 4),
      (2, 10),
      (2, 12),
      (3, 22),
      (3, 24),
      (4, 4),
      (5, 8),
      (6, 8),
      (7, 20),
      (11, 4),
      (13, 4),
      (16, 4),
    ] {
      let mut bytes = [0u8; 4096];
      bytes[4] = 2;
      bytes[8] = table;
      bytes[24..28].copy_from_slice(&[1, 0x20, 0, 0x34]);
      bytes[28..30].copy_from_slice(&4010u16.to_le_bytes());
      bytes[30] = 40;
      bytes[4092] = 1;
      let row = &mut bytes[40..80];
      if matches!(table, 2 | 3) {
        let base = if table == 2 { 8 } else { 20 };
        let width = (offset - base) / 2;
        row[0] = if table == 2 { 0x60 } else { 0x80 };
        if width == 2 {
          row[0] |= 4;
        }
        row[base] = 3;
        row[base + width] = offset as u8;
      } else if table == 6 {
        row[5] = 1;
      }
      row[offset..offset + 10].copy_from_slice(&[0x90, 10, 0, 0, 3, 0xd8, 0, 0xdc, 3, 0x90]);
      let text = PageText::prepare(&mut bytes).unwrap();
      assert_eq!(bytes[40 + offset], 3);
      let mut page = Page::read_args(&mut Cursor::new(bytes), (4096, DatabaseType::Plain)).unwrap();
      text.apply(&mut page).unwrap();
      let Row::Plain(item) = page
        .content
        .as_data_mut()
        .unwrap()
        .rows
        .get_mut(&0)
        .unwrap()
      else {
        panic!("missing plain row")
      };
      let decoded = name_slot(item).unwrap().clone().into_string().unwrap();
      assert_eq!(decoded, "\u{10c00}逃", "table {table}, offset {offset}");
    }
  }

  #[test]
  fn every_non_nul_unicode_scalar_round_trips_in_the_first_position() {
    let mut scalars = 0;
    let mut collisions = 0;
    let mut buffer = [0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for scalar in (1..=0x10ffff).filter_map(char::from_u32) {
      let mut pair = [0u16; 2];
      let units = scalar.encode_utf16(&mut pair);
      let end = 4 + units.len() * 2;
      buffer[1] = (end + 2) as u8;
      for (dest, unit) in buffer[4..end].chunks_exact_mut(2).zip(units) {
        dest.copy_from_slice(&unit.to_le_bytes());
      }
      buffer[end..end + 2].copy_from_slice(&[b'A', 0]);
      let text = long_text(&buffer[..end + 2], 0, false)
        .unwrap()
        .into_string()
        .unwrap();
      assert!(text.chars().eq([scalar, 'A']), "U+{:04X}", scalar as u32);
      scalars += 1;
      collisions += usize::from(buffer[4] == 3);
    }
    assert_eq!((scalars, collisions), (1_112_063, 4_344));
  }

  #[test]
  fn the_same_bytes_are_an_identifier_only_in_the_isrc_column() {
    let bytes = b"\x90\x12\0\0\x03ZZAAA0000001\0";
    let text = long_text(bytes, 0, false).unwrap().into_string().unwrap();
    assert_eq!(
      text
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>(),
      &bytes[4..]
    );
    assert_eq!(
      long_text(bytes, 0, true).unwrap().into_string().unwrap(),
      "ZZAAA0000001"
    );
    let mut truncated = *bytes;
    truncated[1] -= 2; // the terminator is now outside the field
    assert!(long_text(&truncated, 0, true).is_none());
  }

  #[test]
  fn every_track_string_uses_its_own_offset_and_role() {
    let src = include_bytes!("../__test__/fixtures/usb-abb.bin");
    let start = 4096 * 2 + 40 + 840;
    let mut row = src[start..start + 0x88].to_vec();
    for i in 0..21 {
      let at = row.len() as u16;
      row[0x5e + i * 2..0x60 + i * 2].copy_from_slice(&at.to_le_bytes());
      if i == 0 {
        row.extend_from_slice(b"\x90\x12\0\0\x03ZZAAA0000001\0");
      } else {
        row.extend_from_slice(&[0x90, 8, 0, 0, 3, 0x4e, 64 + i as u8, 0]);
      }
    }
    let original = row.clone();
    let track = read_track(&row).unwrap();
    let items = track.offsets.inner.as_items();
    assert_eq!(items[0].clone().into_string().unwrap(), "ZZAAA0000001");
    for (i, field) in items.into_iter().enumerate().skip(1) {
      assert_eq!(
        field.clone().into_string().unwrap(),
        format!("七{}", (64 + i as u8) as char)
      );
    }
    assert_eq!(row, original);
    // The next string's tag and length would make another valid unit.
    let first_text = usize::from(half(&row, 0x60).unwrap());
    row[first_text + 1] += 2;
    assert!(long_text(&row, first_text, false).is_some());
    assert!(read_track(&row).is_none());
  }

  #[test]
  fn utf16_text_is_distinct_from_a_real_isrc_in_the_same_row() {
    let src = include_bytes!("../__test__/fixtures/usb-abb.bin");
    let start = 4096 * 2 + 40 + 840;
    let mut row = src[start..start + 396].to_vec();
    // Relocate ISRC into the original title slot, with an empty title.
    row[0x5e..0x60].copy_from_slice(&222u16.to_le_bytes());
    row[0x80..0x82].copy_from_slice(&221u16.to_le_bytes());
    row[222..240].copy_from_slice(b"\x90\x12\0\0\x03ZZAAA0000001\0");
    for name in ["逃离 1.mp3", "七A.mp3", "ăB.mp3", "七号🎧"] {
      let data: Vec<_> = name.encode_utf16().flat_map(u16::to_le_bytes).collect();
      row[249..253].copy_from_slice(&[0x90, 4 + data.len() as u8, 0, 0]);
      row[253..253 + data.len()].copy_from_slice(&data);
      let track = read_track(&row).unwrap();
      assert_eq!(track.offsets.inner.filename.into_string().unwrap(), name);
      assert_eq!(
        track.offsets.inner.isrc.into_string().unwrap(),
        "ZZAAA0000001"
      );
    }
  }

  #[test]
  fn ordinary_text_rejects_malformed_or_out_of_slot_utf16() {
    for row in [
      &[0x90, 8, 0, 0, 3, 0x90][..],   // crosses the row end
      &[0x90, 6, 0, 0, 0, 0xdc],       // unpaired low surrogate
      &[0x90, 6, 0, 1, 1, 0x4e],       // invalid padding
      &[0x90, 5, 0, 0, 3],             // incomplete code unit
      &[0x90, 6, 0, 0, 3, 0xd8],       // unpaired surrogate
      &[0x90, 8, 0, 0, 3, 0x4e, 0, 0], // embedded NUL
    ] {
      assert!(long_text(row, 0, false).is_none());
    }
  }

  #[test]
  fn export_metadata_uses_the_declared_label_offset_and_stays_inside_the_row() {
    let src = include_bytes!("../__test__/fixtures/usb-abb.bin");
    let mut page: [u8; 4096] = src[40 * 4096..41 * 4096].try_into().unwrap();
    let start = 40 + usize::from(half(&page, 4096 - 6 - 2 * 6).unwrap());
    assert_eq!(check_export_page(&page), Ok(()));
    for version in ["1000", "10000", "1.0.0"] {
      let end = 26 + version.len();
      page[start + 25] = (version.len() as u8 + 1) * 2 + 1;
      page[start + 26..start + end].copy_from_slice(version.as_bytes());
      page[start + end..start + 40].fill(0);
      page[start + 24] = end as u8;
      page[start + end] = 3; // empty short label
      assert_eq!(check_export_page(&page), Ok(()));
      page[start + end] = 0;
      page[start + 24] = 32;
      page[start + 32..start + 38].copy_from_slice(&[0x90, 6, 0, 0, 0xd8, 0x76]);
      assert_eq!(check_export_page(&page), Ok(()));
      page[start + 33] = 10;
      assert!(check_export_page(&page).is_err());
      page[start + 33] = 6;
      page[start + 24] = 29;
      assert!(check_export_page(&page).is_err());
    }
  }

  #[test]
  fn legacy_marker_needs_a_fully_bounded_track_before_decoding() {
    let src = include_bytes!("../__test__/fixtures/usb-abb.bin");
    let mut page: [u8; 4096] = src[8192..12288].try_into().unwrap();
    let start = 40 + usize::from(half(&page, 4096 - 6 - 2 * 2).unwrap());
    for marker in [0, 2] {
      page[start + 0x5c] = marker;
      PageText::prepare(&mut page).map(drop).unwrap();
      assert_eq!(half(&page, start + 0x5c), Some(3));
    }
    page[start + 0x5c] = 2;
    page[start + 0x86..start + 0x88].fill(0xff);
    assert_eq!(PageText::prepare(&mut page).map(drop), Err("rowBoundary"));
    assert_eq!(page[start + 0x5c], 2);
  }

  #[test]
  fn track_paths_must_end_inside_their_own_live_record() {
    let src = include_bytes!("../__test__/fixtures/usb-abb.bin");
    let mut page: [u8; 4096] = src[8192..12288].try_into().unwrap();
    let slot = |n: usize| 40 + usize::from(half(&page, 4096 - 6 - 2 * n).unwrap());
    let (first, next, last) = (slot(2), slot(3), slot(6));
    assert_eq!(PageText::prepare(&mut page).map(drop), Ok(()));
    let path = last + usize::from(half(&page, last + 0x86).unwrap());
    page[first + 0x86..first + 0x88].copy_from_slice(&((path - first) as u16).to_le_bytes());
    assert_eq!(PageText::prepare(&mut page).map(drop), Err("rowBoundary"));
    // Even a field starting in this live row must not borrow the next slot.
    page[first + 0x86..first + 0x88].copy_from_slice(&((next - first - 1) as u16).to_le_bytes());
    page[next - 1] = 5;
    assert_eq!(PageText::prepare(&mut page).map(drop), Err("rowBoundary"));
    page[next - 1] = 3;
    assert_eq!(PageText::prepare(&mut page).map(drop), Ok(()));
  }
}
