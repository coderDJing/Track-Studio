use crate::song_structure_decode::{AudioFrames, StructureAudio};
use crate::song_structure_mp3_bits::{Bits, Granule, SideInfo};
use crate::song_structure_mp3_filterbank::Synthesis;
use crate::song_structure_mp3_frames::{scan, FrameMap, Header};
use crate::song_structure_mp3_spectral::{joint_stereo, unpack, BandExtent};
use crate::song_structure_mp3_tables::{tables, Tables};
use crate::song_structure_mp3_transform::{long_block, short_block};
use std::{ops::Range, path::Path};

struct Channel {
  history: [[f32; 18]; 32],
  bank: Synthesis,
}
impl Default for Channel {
  fn default() -> Self {
    Self {
      history: [[0.0; 18]; 32],
      bank: Synthesis::default(),
    }
  }
}
impl Channel {
  fn synthesize(
    &mut self,
    mut spectrum: [f32; 576],
    row: Granule,
    active: usize,
    tables: &Tables,
  ) -> [i16; 576] {
    let seams = if row.block == 2 {
      usize::from(row.mixed)
    } else {
      active.saturating_sub(1)
    };
    for seam in 1..=seams {
      for k in 0..8 {
        let lower = 18 * seam - 1 - k;
        let upper = 18 * seam + k;
        let (a, b) = (spectrum[lower], spectrum[upper]);
        let (c, s) = (tables.alias[k], tables.alias[8 + k]);
        spectrum[lower] = a * c - b * s;
        spectrum[upper] = b * c + a * s;
      }
    }
    let mut slots = [[0.0; 32]; 18];
    let limit = (active.max(if row.mixed { 2 } else { 0 }) + 1) & !1;
    for (band, hist) in self.history.iter_mut().enumerate() {
      let samples = if band >= limit {
        std::mem::take(hist)
      } else {
        let shape = if row.mixed && band < 2 { 0 } else { row.block };
        let window = &tables.overlap[36 * (4 * (band % 2) + shape)..];
        let input = &spectrum[18 * band..18 * (band + 1)];
        if shape == 2 {
          short_block(input, hist, window)
        } else {
          long_block(input, hist, window)
        }
      };
      for (slot, v) in slots.iter_mut().zip(samples) {
        slot[band] = v;
      }
    }
    let mut pcm = [0; 576];
    for (block, slot) in pcm.chunks_exact_mut(32).zip(slots) {
      block.copy_from_slice(&self.bank.render(slot, &tables.synthesis));
    }
    pcm
  }
}

#[derive(Default)]
struct LayerThree {
  channels: [Channel; 2],
  reservoir: Vec<u8>,
  data: Vec<u8>,
  ready: bool,
}
impl LayerThree {
  fn frame(&mut self, frame: &[u8], output: &mut AudioFrames) -> Result<(), String> {
    let h = Header::parse(frame).ok_or("Invalid MPEG audio header")?;
    if h.layer != 3 || frame.len() != h.bytes {
      return Err("Invalid MPEG Layer III frame extent".into());
    }
    let side = SideInfo::parse(frame, h)?;
    let payload = &frame[side.payload_offset..];
    let start = self.reservoir.len().checked_sub(side.preceding);
    self.data.clear();
    if let Some(first) = start {
      self.data.extend_from_slice(&self.reservoir[first..]);
      self.data.extend_from_slice(payload);
    } else if self.ready {
      return Err("MPEG bit reservoir underflow".into());
    }
    self.reservoir.extend_from_slice(payload);
    self
      .reservoir
      .drain(..self.reservoir.len().saturating_sub(511));
    let tables = tables();
    if start.is_none() {
      // A cut stream can start at a valid frame that refers to earlier main
      // data. Keep its payload for the next frame. Synthesize empty granules
      // so the polyphase bank advances by exactly the missing time.
      for _ in side.granules {
        for channel in &mut self.channels[..h.channels] {
          channel.synthesize([0.0; 576], Granule::default(), 0, tables);
        }
        output.append(std::iter::repeat([0.0; 2]).take(576))?;
      }
      return Ok(());
    }
    let mut previous = [[0; 39]; 2];
    let mut position = 0;
    for mut rows in side.granules {
      let mut spectra = [[0.0; 576]; 2];
      let mut extents: [BandExtent; 2] = Default::default();
      for ch in 0..h.channels {
        let row = &mut rows[ch];
        let mut bits = Bits::new(&self.data, position, row.length)?;
        position += row.length;
        previous[ch] = row.scales(
          &mut bits,
          previous[ch],
          tables,
          h.low_rate,
          ch == 1 && h.intensity,
        )?;
        extents[ch] = unpack(&mut bits, row, &previous[ch], h, tables, &mut spectra[ch])?;
      }
      let joint = h.mid_side || h.intensity;
      let common = extents[0].subbands.max(extents[1].subbands);
      if joint {
        joint_stereo(
          &mut spectra,
          &extents[1],
          common,
          &rows[1],
          &previous[1],
          h,
          tables,
        );
      }
      let mut pcm = [[0; 576]; 2];
      for ch in 0..h.channels {
        pcm[ch] = self.channels[ch].synthesize(
          spectra[ch],
          rows[ch],
          if joint { common } else { extents[ch].subbands },
          tables,
        );
      }
      output.append(
        (0..576).map(|i| [pcm[0][i], pcm[h.channels - 1][i]].map(|x| f32::from(x) / 32768.0)),
      )?;
    }
    self.ready = true;
    Ok(())
  }
}

fn legacy_layers(raw: &[u8], map: &FrameMap, output: &mut AudioFrames) -> Result<(), String> {
  use std::io::Cursor;
  use symphonia::core::{
    audio::{AudioBufferRef, Signal},
    io::MediaSourceStream,
    probe::Hint,
  };
  use symphonia::default::{get_codecs, get_probe};
  let mut data = Vec::new();
  for span in &map.audio {
    if let Some(frame) = raw.get(span.clone()) {
      data.extend_from_slice(frame);
    }
  }
  let source = MediaSourceStream::new(Box::new(Cursor::new(data)), Default::default());
  let mut hint = Hint::new();
  hint.with_extension("mp3");
  let mut reader = get_probe()
    .format(&hint, source, &Default::default(), &Default::default())
    .map_err(|e| e.to_string())?
    .format;
  let track = reader.default_track().ok_or("Missing MPEG audio stream")?;
  let id = track.id;
  let mut decoder = get_codecs()
    .make(&track.codec_params, &Default::default())
    .map_err(|e| e.to_string())?;
  let mut remaining = map.audio.len() * map.header.samples;
  while remaining > 0 {
    let Ok(packet) = reader.next_packet() else {
      break;
    };
    if packet.track_id() != id {
      continue;
    }
    if let Ok(AudioBufferRef::F32(block)) = decoder.decode(&packet) {
      let count = remaining.min(block.frames());
      let right = if block.spec().channels.count() > 1 {
        map.header.channels - 1
      } else {
        0
      };
      output.append((0..count).map(|i| {
        [block.chan(0)[i], block.chan(right)[i]]
          .map(|v| f32::from((v * 32768.0).clamp(-32768.0, 32767.0) as i16) / 32768.0)
      }))?;
      remaining -= count;
    }
  }
  Ok(())
}

pub(super) fn decode(path: &Path) -> Result<StructureAudio, String> {
  let raw = std::fs::read(path).map_err(|e| e.to_string())?;
  let map = scan(&raw)?;
  let mut out = AudioFrames::new(map.header.rate, map.header.channels as u16, 16)?;
  out.append(std::iter::repeat([0.0; 2]).take(map.leading))?;
  if map.header.layer == 3 {
    let mut decoder = LayerThree::default();
    for (i, Range { start, end }) in map.audio.iter().enumerate() {
      let frame = raw.get(*start..*end).ok_or("Truncated MPEG audio frame")?;
      decoder
        .frame(frame, &mut out)
        .map_err(|e| format!("MPEG frame {i}: {e}"))?;
    }
    if !decoder.ready {
      return Err("MPEG stream has no complete Layer III data".into());
    }
  } else {
    legacy_layers(&raw, &map, &mut out)?;
  }
  out.finish(Some(map.frames))
}

#[cfg(test)]
mod tests {
  use super::*;

  fn packet(previous: usize) -> Vec<u8> {
    let header = [0xff, 0xfb, 0x90, 0x00];
    let mut frame = vec![0; Header::parse(&header).unwrap().bytes];
    frame[..4].copy_from_slice(&header);
    frame[4..6].copy_from_slice(&((previous as u16) << 7).to_be_bytes());
    frame
  }

  #[test]
  fn prime_only_complete_initial_packets_with_unavailable_back_references() {
    let mut decoder = LayerThree::default();
    let mut out = AudioFrames::new(44_100, 2, 16).unwrap();
    let mut first = packet(137);
    *first.last_mut().unwrap() = 42;
    decoder.frame(&first, &mut out).unwrap();
    assert!(!decoder.ready);
    assert_eq!(decoder.reservoir.last(), Some(&42));
    decoder.frame(&packet(1), &mut out).unwrap();
    assert!(decoder.ready);
    assert_eq!(decoder.data[0], 42);
    let audio = out.finish(None).unwrap();
    assert_eq!(audio.source_frames, 2304);
    assert!(audio.samples.iter().all(|&v| v == 0));
  }

  #[test]
  fn invalid_extent_and_midstream_underflow_still_fail() {
    let mut decoder = LayerThree::default();
    let mut out = AudioFrames::new(44_100, 2, 16).unwrap();
    assert!(decoder.frame(&packet(5)[..41], &mut out).is_err());
    decoder.frame(&packet(0), &mut out).unwrap();
    assert!(decoder.frame(&packet(511), &mut out).is_err());
  }
}
