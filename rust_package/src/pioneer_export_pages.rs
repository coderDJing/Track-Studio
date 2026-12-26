//! Bounded page traversal. Strict readers stop at the first fault. Only the
//! separate browsing API may keep complete pages preceding a broken link.
use binrw::BinRead;
use rekordcrate::pdb::{
  DatabaseType, Header, Page, PageHeader, PageIndex, PageType, PlainPageType, PlainRow, Row,
};
use std::collections::HashSet;

use std::io::{Cursor, Read, Seek, SeekFrom};

// Bound the count before passing the file to a count-driven decoder.
pub(super) fn header(reader: &mut (impl Read + Seek)) -> Result<Header, &'static str> {
  let mut prefix = [0u8; 12];
  reader.read_exact(&mut prefix).map_err(|_| "short header")?;
  let size = word(&prefix, 4);
  let count = word(&prefix, 8);
  if !(40..=1_048_576).contains(&size) || count > (size - 28) / 16 {
    return Err("invalid table directory");
  }
  reader.rewind().map_err(|_| "seek")?;
  Header::read_args(reader, (DatabaseType::Plain,)).map_err(|_| "decode")
}

fn word(bytes: &[u8], offset: usize) -> u32 {
  u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap())
}

// Preserve the table names consumed by the iOS diagnostics and write guards.
pub(super) fn table_name(kind: PageType) -> String {
  match kind {
    PageType::Plain(PlainPageType::Menu) => "Unknown(17)".into(),
    PageType::Plain(table) => format!("{table:?}"),
    other => format!("{other:?}"),
  }
}

pub(super) fn plain_rows(page: Page) -> impl Iterator<Item = PlainRow> {
  page
    .content
    .into_data()
    .into_iter()
    .flat_map(|data| data.rows.into_values())
    .filter_map(|row| match row {
      Row::Plain(item) => Some(item),
      _ => None,
    })
}

// Check the table tail and the active bitmap before decoding. This also
// retains the precise reason when the decoder would reject the whole page.
fn check_membership(bytes: &[u8], candidate: Option<u32>) -> Result<(), &'static str> {
  if let Some(candidate) = candidate {
    let next = word(bytes, 12);
    if next != candidate && next != 0x03ff_ffff {
      return Err("tailMismatch");
    }
  }
  if bytes[27] & 0x40 != 0 {
    return Ok(());
  }
  let packed = u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]);
  let slots = (packed & 0x1fff) as usize;
  if 40 + 2 * slots + 4 * slots.div_ceil(16) > bytes.len() {
    return Err("pageStructure");
  }
  let mut live = 0;
  for first in (0..slots).step_by(16) {
    let at = bytes.len() - (first / 16) * 36 - 4;
    let mask = u16::from_le_bytes([bytes[at], bytes[at + 1]]);
    if slots - first < 16 && mask >> (slots - first) != 0 {
      return Err("rowCountMismatch");
    }
    live += mask.count_ones();
  }
  if live != packed >> 13 {
    return Err("rowCountMismatch");
  }
  Ok(())
}

pub(super) fn pages<R: Read + Seek>(
  reader: &mut R,
  header: &Header,
  ordinal: usize,
  browsing: Option<&mut Vec<String>>,
) -> Result<Vec<Page>, String> {
  let table = &header.tables[ordinal];
  let size = header.page_size;
  let length = reader
    .seek(SeekFrom::End(0))
    .map_err(|_| "stat export.pdb failed: io")?;
  let mut index = table.first_page;
  let mut visited = HashSet::new();
  let mut result = Vec::new();
  let mut bytes = vec![0; size as usize];
  let read_page = |reader: &mut R,
                   bytes: &mut [u8],
                   index: PageIndex|
   -> Result<(PageIndex, Option<Page>), &'static str> {
    let offset = index.offset(size);
    if offset == 0 || offset + u64::from(size) > length {
      return Err("outOfBounds");
    }
    reader.seek(SeekFrom::Start(offset)).map_err(|_| "seek")?;
    reader.read_exact(bytes).map_err(|_| "read")?;
    if word(bytes, 4) != index.0 {
      return Err("indexMismatch");
    }
    if table.page_type == PageType::Plain(PlainPageType::Tracks) && word(bytes, 8) != 0 {
      return Err("typeMismatch");
    }
    if size == 4096
      && table.page_type == PageType::Plain(PlainPageType::History)
      && bytes[27] & 0x40 == 0
    {
      let header = PageHeader::read_args(&mut Cursor::new(&*bytes), (DatabaseType::Plain,))
        .map_err(|_| "decode")?;
      if header.page_type != table.page_type {
        return Err("typeMismatch");
      }
      super::pioneer_export_page_rows::check_export_page(
        (&*bytes).try_into().map_err(|_| "pageStructure")?,
      )?;
      return Ok((header.next_page, None));
    }
    if size == 4096 && table.page_type == PageType::Plain(PlainPageType::PlaylistEntries) {
      if word(bytes, 8) != 8 {
        return Err("typeMismatch");
      }
      let candidate = if index == table.last_page {
        // The reserved page field is private in the upstream API.
        let mut raw = [0; 4];
        reader
          .seek(SeekFrom::Start(28 + 16 * ordinal as u64 + 4))
          .map_err(|_| "seek")?;
        reader.read_exact(&mut raw).map_err(|_| "read")?;
        Some(u32::from_le_bytes(raw))
      } else {
        None
      };
      check_membership(bytes, candidate)?;
    }
    let text = super::pioneer_export_page_rows::PageText::prepare(bytes)?;
    // A corrupt field offset must never read from another page.
    let mut page = Page::read_args(&mut Cursor::new(&*bytes), (size, DatabaseType::Plain))
      .map_err(|error| {
        if error.is_eof() {
          "unexpectedEnd"
        } else {
          "decode"
        }
      })?;
    if page.header.page_type != table.page_type {
      return Err("typeMismatch");
    }
    text.apply(&mut page)?;
    Ok((page.header.next_page, Some(page)))
  };
  let reason = loop {
    if !visited.insert(index) {
      break "cycle";
    }
    match read_page(reader, &mut bytes, index) {
      Ok((next, page)) => {
        let end = index == table.last_page;
        index = next;
        result.extend(page);
        if end {
          return Ok(result);
        }
      }
      Err(reason) => break reason,
    }
  };
  let error = format!(
    "read pages for {} failed: page={} reason={reason}",
    table_name(table.page_type),
    index.0
  );
  match browsing {
    None => Err(error),
    Some(problems) => {
      problems.push(error);
      Ok(result)
    }
  }
}
