use std::path::Path;

use crate::song_structure_decode::StructureAudio;
use crate::song_structure_resample::analysis_rate;

pub struct AudioTrack {
  pub channels: u16,
  pub bits: u16,
  pub rate: u32,
  pub frames: usize,
}

fn number(data: &[u8], offset: usize) -> Result<u32, String> {
  let field = data
    .get(offset..offset + 4)
    .ok_or("Truncated MP4 integer")?;
  Ok(u32::from_be_bytes(field.try_into().unwrap()))
}

fn word(data: &[u8], offset: usize) -> Result<u16, String> {
  let field = data.get(offset..offset + 2).ok_or("Truncated MP4 word")?;
  Ok(u16::from_be_bytes(field.try_into().unwrap()))
}

struct Atom<'a> {
  kind: [u8; 4],
  payload: &'a [u8],
}

fn children(mut bytes: &[u8]) -> Result<Vec<Atom<'_>>, String> {
  let mut atoms = Vec::new();
  while !bytes.is_empty() {
    let size = number(bytes, 0)?;
    let kind = bytes
      .get(4..8)
      .ok_or("Incomplete MP4 header")?
      .try_into()
      .unwrap();
    let (header, length) = match size {
      0 => (8, bytes.len()),
      1 => {
        let full = bytes
          .get(8..16)
          .ok_or("Incomplete MP4 extended size")?
          .try_into()
          .unwrap();
        (
          16,
          usize::try_from(u64::from_be_bytes(full)).map_err(|_| "MP4 box too large")?,
        )
      }
      _ => (8, size as usize),
    };
    let payload = bytes.get(header..length).ok_or("Invalid MP4 box size")?;
    atoms.push(Atom { kind, payload });
    bytes = &bytes[length..];
  }
  Ok(atoms)
}

fn child<'a>(atoms: &[Atom<'a>], kind: &[u8; 4]) -> Option<&'a [u8]> {
  atoms
    .iter()
    .find(|atom| atom.kind == *kind)
    .map(|atom| atom.payload)
}

fn fragment_duration(fragment: &[u8]) -> Result<u64, String> {
  let mut total = 0u64;
  for traf in children(fragment)?.iter().filter(|b| &b.kind == b"traf") {
    let atoms = children(traf.payload)?;
    let header = child(&atoms, b"tfhd").ok_or("Missing fragment header")?;
    let flags = number(header, 0)?;
    let offset = 8 + usize::from(flags & 1 != 0) * 8 + usize::from(flags & 2 != 0) * 4;
    let default_duration = if flags & 8 != 0 {
      number(header, offset)?
    } else {
      0
    };
    for run in atoms.iter().filter(|b| &b.kind == b"trun") {
      let bytes = run.payload;
      let flags = number(bytes, 0)?;
      let count = number(bytes, 4)?;
      let start = 8 + (flags & 5).count_ones() as usize * 4;
      let stride = (flags & 0xf00).count_ones() as usize * 4;
      if flags & 0x100 == 0 {
        total = total
          .checked_add(u64::from(count) * u64::from(default_duration))
          .ok_or("MP4 duration overflow")?;
      } else {
        for i in 0..count as usize {
          total = total
            .checked_add(number(bytes, start + i * stride)? as u64)
            .ok_or("MP4 duration overflow")?;
        }
      }
    }
  }
  Ok(total)
}

fn read_track(media: &[u8], fragments: &[&[u8]]) -> Result<Option<AudioTrack>, String> {
  let atoms = children(media)?;
  let Some(info) = child(&atoms, b"minf") else {
    return Ok(None);
  };
  let Some(table) = child(&children(info)?, b"stbl") else {
    return Ok(None);
  };
  let fields = children(table)?;
  let Some(descriptions) = child(&fields, b"stsd").and_then(|s| s.get(8..)) else {
    return Ok(None);
  };
  let Some(audio) = child(&children(descriptions)?, b"mp4a") else {
    return Ok(None);
  };
  let channels = word(audio, 16)?;
  if !(1..=2).contains(&channels) {
    return Ok(None);
  }
  let subboxes = match word(audio, 8)? {
    1 => 44,
    2 => 64,
    _ => 28,
  };
  let extras = children(
    audio
      .get(subboxes..)
      .ok_or("Truncated MP4 sample description")?,
  )?;
  let mut has_descriptor = child(&extras, b"esds").is_some();
  for wrapper in extras
    .iter()
    .filter(|b| matches!(&b.kind, b"wave" | b"sinf"))
  {
    has_descriptor |= child(&children(wrapper.payload)?, b"esds").is_some();
  }
  if !has_descriptor {
    return Ok(None);
  }
  let mut rate = word(audio, 24)? as u32;
  if let Some(header) = child(&atoms, b"mdhd") {
    let timescale = number(header, if header.first() == Some(&1) { 20 } else { 12 })?;
    if timescale > 0 {
      rate = timescale;
    }
  }
  analysis_rate(rate)?;
  let mut samples = 0u64;
  if fragments.is_empty() {
    let sizes = child(&fields, b"stsz").ok_or("Missing MP4 sample sizes")?;
    let timing = child(&fields, b"stts").ok_or("Missing MP4 sample timing")?;
    let mut remaining = number(sizes, 8)?;
    for i in 0..number(timing, 4)? as usize {
      let count = number(timing, 8 + 8 * i)?.min(remaining);
      samples += u64::from(count) * u64::from(number(timing, 12 + 8 * i)?);
      remaining -= count;
      if remaining == 0 {
        break;
      }
    }
  } else {
    for fragment in fragments {
      samples = samples
        .checked_add(fragment_duration(fragment)?)
        .ok_or("MP4 duration overflow")?;
    }
  }
  if samples == 0 {
    return Ok(None);
  }
  let frames = usize::try_from(samples).map_err(|_| "MP4 duration too large")?;
  Ok(Some(AudioTrack {
    channels,
    rate,
    frames,
    bits: word(audio, 18)?,
  }))
}

fn layout(bytes: &[u8]) -> Result<AudioTrack, String> {
  let top = children(bytes)?;
  let fragments: Vec<_> = top
    .iter()
    .filter(|b| &b.kind == b"moof")
    .map(|b| b.payload)
    .collect();
  if fragments.is_empty() && child(&top, b"mdat").is_none() {
    return Err("No MP4 media data".into());
  }
  let movie = children(child(&top, b"moov").ok_or("Missing MP4 movie header")?)?;
  for track in movie.iter().filter(|b| &b.kind == b"trak") {
    if let Some(media) = child(&children(track.payload)?, b"mdia") {
      if let Some(layout) = read_track(media, &fragments)? {
        return Ok(layout);
      }
    }
  }
  Err("No supported AAC audio track".into())
}

pub fn decode(path: &Path) -> Result<StructureAudio, String> {
  let track = layout(&std::fs::read(path).map_err(|e| e.to_string())?)?;
  #[cfg(target_os = "windows")]
  return crate::song_structure_aac_windows::decode(path, &track);
  #[cfg(target_os = "macos")]
  return crate::song_structure_aac_macos::decode(path, &track);
  #[cfg(not(any(target_os = "windows", target_os = "macos")))]
  Err("AAC analysis requires a supported desktop audio platform".into())
}
