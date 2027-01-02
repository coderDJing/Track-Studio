use std::ops::Range;

const BITRATES: [[u16; 14]; 5] = [
  [
    32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448,
  ],
  [
    32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384,
  ],
  [
    32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
  ],
  [
    32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256,
  ],
  [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];
#[derive(Clone, Copy)]
pub(super) struct Header {
  key: u32,
  pub rate: u32,
  pub rate_index: usize,
  pub low_rate: bool,
  pub layer: u8,
  pub channels: usize,
  pub samples: usize,
  pub bytes: usize,
  pub side_bytes: usize,
  pub payload_prefix: usize,
  pub mid_side: bool,
  pub intensity: bool,
}
impl Header {
  pub fn parse(data: &[u8]) -> Option<Self> {
    let [a, b, c, d]: [u8; 4] = data.get(..4)?.try_into().ok()?;
    if a != 255 || b >> 4 != 15 {
      return None;
    }
    let low_rate = b & 8 == 0;
    let layer = 4 - ((b >> 1) & 3);
    let rate_index = usize::from((c >> 2) & 3);
    let rate = *[44100, 48000, 32000].get(rate_index)? / if low_rate { 2 } else { 1 };
    let index = (c >> 4).checked_sub(1)? as usize;
    let group = match (low_rate, layer) {
      (false, 1..=3) => layer as usize - 1,
      (true, 1) => 3,
      (true, 2 | 3) => 4,
      _ => return None,
    };
    let kbps = *BITRATES[group].get(index)? as usize;
    let samples = if low_rate { 576 } else { 1152 };
    let bytes = (samples / 8) * kbps * 1000 / rate as usize + usize::from((c >> 1) & 1);
    let channels = if d >> 6 == 3 { 1 } else { 2 };
    let joint = d >> 6 == 1;
    let side_bytes = match (low_rate, channels) {
      (false, 2) => 32,
      (true, 1) => 9,
      _ => 17,
    };
    Some(Self {
      key: u32::from_be_bytes([a, b, c, d]) & 0xfffe_0cc0,
      rate,
      rate_index,
      low_rate,
      layer,
      samples,
      bytes,
      channels,
      side_bytes,
      payload_prefix: if b & 1 == 0 { 6 } else { 4 },
      mid_side: joint && d & 32 != 0,
      intensity: joint && d & 16 != 0,
    })
  }
}

pub(super) struct FrameMap {
  pub header: Header,
  pub audio: Vec<Range<usize>>,
  pub frames: usize,
  pub leading: usize,
}

enum Sync {
  Locked,
  Retry,
  End,
}
fn synchronize(mut data: &[u8], header: Header) -> Sync {
  for i in 0..3 {
    if data.len() < 4 || data.starts_with(b"TAG") {
      return Sync::End;
    }
    match Header::parse(data) {
      Some(h) if h.key == header.key => {
        if i < 2 {
          data = data.get(h.bytes..).unwrap_or_default();
        }
      }
      _ => return Sync::Retry,
    }
  }
  Sync::Locked
}

// A trailing ID3v1 block may be followed by private binary data containing
// isolated sync words. Only trust it if the MPEG index confirms both the
// packet count and byte boundary. Some encoders use another channel mode for
// their Info frame, so remember this index before synchronization.
fn declared_end(data: &[u8], header: Header) -> Option<(usize, usize)> {
  if header.layer != 3 {
    return None;
  }
  let start = header.payload_prefix + header.side_bytes;
  let tag = data.get(start..start + 16)?;
  if !(tag.starts_with(b"Info") || tag.starts_with(b"Xing")) || tag[7] & 3 != 3 {
    return None;
  }
  let count = u32::from_be_bytes(tag[8..12].try_into().ok()?) as usize;
  let bytes = u32::from_be_bytes(tag[12..16].try_into().ok()?) as usize;
  let tail = data.get(bytes..)?;
  if tail.len() < 128 || !tail.starts_with(b"TAG") {
    return None;
  }
  Some((count, bytes))
}

pub(super) fn scan(data: &[u8]) -> Result<FrameMap, String> {
  let mut spans: Vec<Range<usize>> = Vec::new();
  let mut format: Option<Header> = None;
  let mut metadata = false;
  let mut expected_end = None;
  let mut tagged_prefix = None;
  let mut misses = 0;
  let mut start = 0;
  while start + 4 <= data.len() {
    let tail = &data[start..];
    if let (Some(_), Some((count, end))) = (format, expected_end) {
      if end == start
        && spans.len() == count + usize::from(metadata)
        && spans.last().is_some_and(|s| s.end == start)
      {
        tagged_prefix = Some(spans.len());
      }
    }
    if tail.starts_with(b"ID3") {
      if tail.len() >= 5 && matches!((tail[3], tail[4]), (2 | 3 | 4, 0) | (3, 1)) {
        let bytes = tail.get(6..10).ok_or("Truncated MP3 ID3 length")?;
        let size = bytes
          .iter()
          .fold(0usize, |n, &b| (n << 7) + usize::from(b & 127));
        start += 10 + size;
      } else {
        start += 3;
      }
      continue;
    }
    if let Some(h) = Header::parse(tail) {
      if let Some(f) = format {
        if f.key != h.key {
          if spans.len() < 4 {
            start = spans.last().unwrap().start + 1;
            spans.clear();
            format = None;
            misses = 0;
            metadata = false;
            tagged_prefix = None;
            continue;
          }
          if misses == 4 {
            break;
          }
          misses += 1;
        } else {
          if tagged_prefix.is_some() && matches!(synchronize(tail, h), Sync::Locked) {
            tagged_prefix = None;
          }
          spans.push(start..start + h.bytes);
          start += h.bytes;
          misses = 0;
          continue;
        }
      } else {
        if let Some((count, bytes)) = declared_end(tail, h) {
          expected_end = Some((count, start + bytes));
        }
        match synchronize(tail, h) {
          Sync::End => break,
          Sync::Locked => {
            let Some(tag) = tail.get(4 + h.side_bytes..4 + h.side_bytes + 12) else {
              break;
            };
            let counted = tag.starts_with(b"Xing") && tag[7] & 1 != 0;
            if !counted && tail.len() < 54 {
              break;
            }
            metadata = counted || tag.starts_with(b"Info") || tail.get(36..40) == Some(b"VBRI");
            spans.push(start..start + h.bytes);
            start += h.bytes;
            format = Some(h);
            continue;
          }
          Sync::Retry => {}
        }
      }
    }
    start += 1;
    let skip = data[start..]
      .iter()
      .position(|b| *b == 255 || *b == b'I')
      .unwrap_or(data.len() - start);
    start += skip;
  }
  let header = format.ok_or("No synchronized MPEG stream")?;
  let first = usize::from(metadata);
  if spans.len() < first + 2 {
    return Err("Insufficient MPEG audio frames".into());
  }
  let frames = spans
    .len()
    .checked_mul(header.samples)
    .ok_or("MPEG sample extent overflow")?;
  spans.pop();
  // The analysis clock counts all accepted packet headers, including the last
  // delayed interval. Never feed isolated private data to the audio decoder.
  // AudioFrames::finish supplies silence for unrendered intervals.
  if let Some(prefix) = tagged_prefix {
    spans.truncate(prefix);
  }
  if metadata {
    spans.remove(0);
  }
  Ok(FrameMap {
    header,
    audio: spans,
    frames,
    leading: first * header.samples,
  })
}
