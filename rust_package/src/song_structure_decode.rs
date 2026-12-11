use std::path::Path;

use crate::song_structure_resample::{analysis_pcm, analysis_rate};

pub struct StructureAudio {
  pub samples: Vec<i16>,
  pub rate: u32,
  pub source_rate: u32,
  pub channels: u16,
  pub bits: u16,
  pub source_frames: usize,
}

pub struct AudioFrames {
  source_rate: u32,
  rate: u32,
  channels: u16,
  bits: u16,
  storage: SampleStorage,
}

enum SampleStorage {
  Direct(Vec<i16>),
  ToResample(Vec<f32>),
}

impl AudioFrames {
  pub fn new(source_rate: u32, channels: u16, bits: u16) -> Result<Self, String> {
    let rate = analysis_rate(source_rate)?;
    if !(1..=2).contains(&channels) {
      return Err("Structure analysis requires mono or stereo audio".into());
    }
    let storage = if rate == source_rate {
      SampleStorage::Direct(Vec::new())
    } else {
      SampleStorage::ToResample(Vec::new())
    };
    Ok(Self {
      source_rate,
      rate,
      channels,
      bits,
      storage,
    })
  }

  pub fn append(&mut self, frames: impl Iterator<Item = [f32; 2]>) -> Result<(), String> {
    match &mut self.storage {
      SampleStorage::Direct(buffer) => {
        for frame in frames {
          if !frame[0].is_finite() || !frame[1].is_finite() {
            return Err("Non-finite input PCM".into());
          }
          buffer.extend(frame.map(|sample| (sample * 32768.0).clamp(-32768.0, 32767.0) as i16));
        }
      }
      SampleStorage::ToResample(buffer) => buffer.extend(frames.flatten()),
    }
    Ok(())
  }

  pub fn finish(self, declared: Option<usize>) -> Result<StructureAudio, String> {
    fn match_length<T: Default + Clone>(data: &mut Vec<T>, frames: usize) -> Result<(), String> {
      let size = frames.checked_mul(2).ok_or("Audio length overflow")?;
      data
        .try_reserve(size.saturating_sub(data.len()))
        .map_err(|e| e.to_string())?;
      data.resize(size, T::default());
      Ok(())
    }
    let (samples, source_frames) = match self.storage {
      SampleStorage::Direct(mut pcm) => {
        if let Some(count) = declared {
          match_length(&mut pcm, count)?;
        }
        let count = pcm.len() / 2;
        (pcm, count)
      }
      SampleStorage::ToResample(mut floats) => {
        if let Some(count) = declared {
          match_length(&mut floats, count)?;
        }
        (analysis_pcm(&floats, self.source_rate)?, floats.len() / 2)
      }
    };
    Ok(StructureAudio {
      samples,
      rate: self.rate,
      source_rate: self.source_rate,
      channels: self.channels,
      bits: self.bits,
      source_frames,
    })
  }
}

pub fn decode(path: &Path) -> Result<StructureAudio, String> {
  let extension = path
    .extension()
    .and_then(|s| s.to_str())
    .unwrap_or("")
    .to_ascii_lowercase();
  match extension.as_str() {
    "wav" | "aif" | "aiff" | "aifc" => {
      let bytes = std::fs::read(path).map_err(|err| format!("Reading audio: {err}"))?;
      crate::song_structure_pcm::decode(&bytes)
    }
    "flac" => crate::song_structure_flac::decode(path),
    "mp3" => crate::song_structure_mp3::decode(path),
    "mp4" | "m4a" => crate::song_structure_aac::decode(path),
    _ => Err(format!("Unsupported structure audio format: {extension}")),
  }
}
