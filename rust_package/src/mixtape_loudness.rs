// Adapted from ClubCraft crates/analysis/src/loudness.rs and dsp.rs at 9afec47.
// Copyright (c) 2026 The ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.

//! EBU R128 / ITU-R BS.1770-4 integrated loudness.
//!
//! K-weighting (high shelf + RLB high pass, coefficients derived for any sample rate),
//! 400 ms blocks with 75 % overlap, absolute gate at −70 LUFS and relative gate at −10 LU.

use std::borrow::Cow;
use std::path::Path;

use napi::bindgen_prelude::{AsyncTask, Task};
use napi::{Env, Error, Result};
use rayon::prelude::*;

use crate::ffmpeg_decode_native_f32;

/// RBJ cookbook biquad (direct form I, f64 state for low-frequency precision).
#[derive(Clone, Copy, Debug)]
pub struct Biquad {
  b0: f64,
  b1: f64,
  b2: f64,
  a1: f64,
  a2: f64,
  x1: f64,
  x2: f64,
  y1: f64,
  y2: f64,
}

impl Biquad {
  /// Raw coefficients (b0, b1, b2, a1, a2) with a0 = 1.
  pub fn raw(b0: f64, b1: f64, b2: f64, a1: f64, a2: f64) -> Biquad {
    Biquad {
      b0,
      b1,
      b2,
      a1,
      a2,
      x1: 0.0,
      x2: 0.0,
      y1: 0.0,
      y2: 0.0,
    }
  }
  #[inline]
  pub fn tick(&mut self, x: f64) -> f64 {
    let y =
      self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2;
    self.x2 = self.x1;
    self.x1 = x;
    self.y2 = self.y1;
    self.y1 = y;
    y
  }
}

fn k_weighting(sr: f64) -> (Biquad, Biquad) {
  use std::f64::consts::PI;
  // Stage 1: high shelf.
  let (g, f0, q) = (3.999843853973347, 1681.974450955533, 0.7071752369554196);
  let k = (PI * f0 / sr).tan();
  let vh = 10f64.powf(g / 20.0);
  let vb = vh.powf(0.4996667741545416);
  let a0 = 1.0 + k / q + k * k;
  let shelf = Biquad::raw(
    (vh + vb * k / q + k * k) / a0,
    2.0 * (k * k - vh) / a0,
    (vh - vb * k / q + k * k) / a0,
    2.0 * (k * k - 1.0) / a0,
    (1.0 - k / q + k * k) / a0,
  );
  // Stage 2: RLB high pass.
  let (f0, q) = (38.13547087602444, 0.5003270373238773);
  let k = (PI * f0 / sr).tan();
  let a0 = 1.0 + k / q + k * k;
  let hp = Biquad::raw(
    1.0,
    -2.0,
    1.0,
    2.0 * (k * k - 1.0) / a0,
    (1.0 - k / q + k * k) / a0,
  );
  (shelf, hp)
}

/// Sum of K-weighted squares per 100 ms step.
fn step_energies(pcm: &[f32], channel: usize, sr: f64, step: usize) -> Vec<f64> {
  let (mut a, mut b) = k_weighting(sr);
  let mut out = Vec::with_capacity(pcm.len() / (2 * step) + 1);
  for chunk in pcm.chunks(2 * step) {
    let mut s = 0.0;
    for frame in chunk.chunks_exact(2) {
      let y = b.tick(a.tick(frame[channel] as f64));
      s += y * y;
    }
    out.push(s);
  }
  out
}

/// Integrated loudness (LUFS) of a stereo signal. `None` for silence / too short input.
pub(crate) fn integrated_lufs(stereo: &[f32], sample_rate: u32) -> Option<f32> {
  let sr = sample_rate as f64;
  let step = (sr * 0.1).round() as usize;
  let chans: Vec<Vec<f64>> = [0, 1]
    .into_par_iter()
    .map(|channel| step_energies(stereo, channel, sr, step))
    .collect();
  let n = chans[0].len().min(chans[1].len());
  if n < 4 {
    return None;
  }
  let block_len = (4 * step) as f64;
  // Mean square (summed over channels, weights 1.0 for L/R) of each 400 ms block.
  let blocks: Vec<f64> = (0..=n - 4)
    .map(|i| {
      (0..4)
        .map(|j| chans[0][i + j] + chans[1][i + j])
        .sum::<f64>()
        / block_len
    })
    .collect();
  let lk = |z: f64| -0.691 + 10.0 * z.max(1e-20).log10();
  let abs: Vec<f64> = blocks.iter().copied().filter(|z| lk(*z) > -70.0).collect();
  if abs.is_empty() {
    return None;
  }
  let rel_gate = lk(abs.iter().sum::<f64>() / abs.len() as f64) - 10.0;
  let gated: Vec<f64> = abs.into_iter().filter(|z| lk(*z) > rel_gate).collect();
  if gated.is_empty() {
    return None;
  }
  Some(lk(gated.iter().sum::<f64>() / gated.len() as f64) as f32)
}


#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PcmLoudnessMeasurement {
  pub integrated_lufs: f32,
  pub peak_db: f32,
  pub duration_sec: f32,
}

fn peak_db_from_pcm(pcm: &[f32]) -> Option<f32> {
  let mut peak = 0.0_f64;
  for sample in pcm {
    peak = peak.max((*sample as f64).abs());
  }
  if peak <= 0.0 {
    return None;
  }
  Some((20.0 * peak.max(1e-20).log10()) as f32)
}

fn to_stereo_interleaved<'a>(pcm: &'a [f32], channels: u16) -> Option<Cow<'a, [f32]>> {
  let channel_count = channels as usize;
  if channel_count == 0 || pcm.is_empty() {
    return None;
  }
  if channel_count == 2 {
    return Some(Cow::Borrowed(pcm));
  }
  let frames = pcm.len() / channel_count;
  if frames == 0 {
    return None;
  }
  let mut stereo = Vec::with_capacity(frames * 2);
  if channel_count == 1 {
    for frame in 0..frames {
      let sample = pcm[frame];
      stereo.push(sample);
      stereo.push(sample);
    }
    return Some(Cow::Owned(stereo));
  }
  for frame in 0..frames {
    let base = frame * channel_count;
    stereo.push(pcm[base]);
    stereo.push(pcm[base + 1]);
  }
  Some(Cow::Owned(stereo))
}

/// Shared EBU R128 integrated loudness + sample peak for any channel count.
pub(crate) fn measure_pcm_loudness(
  pcm: &[f32],
  sample_rate: u32,
  channels: u16,
) -> Option<PcmLoudnessMeasurement> {
  if sample_rate == 0 || channels == 0 || pcm.is_empty() {
    return None;
  }
  let channel_count = channels as usize;
  let frames = pcm.len() / channel_count;
  if frames == 0 {
    return None;
  }
  let stereo = to_stereo_interleaved(pcm, channels)?;
  let integrated = integrated_lufs(&stereo, sample_rate)?;
  let peak_db = peak_db_from_pcm(pcm)?;
  Some(PcmLoudnessMeasurement {
    integrated_lufs: integrated,
    peak_db,
    duration_sec: frames as f32 / sample_rate as f32,
  })
}

pub struct MixtapeLoudnessTask(String);

impl Task for MixtapeLoudnessTask {
  type Output = Option<f64>;
  type JsValue = Option<f64>;

  fn compute(&mut self) -> Result<Self::Output> {
    let (pcm, rate, channels, _, _, _) =
      ffmpeg_decode_native_f32(Path::new(&self.0), None, None, 48000, 2)
        .map_err(Error::from_reason)?;
    Ok(
      measure_pcm_loudness(&pcm, rate, channels.max(1) as u16)
        .map(|measured| f64::from(measured.integrated_lufs)),
    )
  }

  fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
    Ok(output)
  }
}

#[napi]
pub fn measure_mixtape_loudness(file_path: String) -> AsyncTask<MixtapeLoudnessTask> {
  AsyncTask::new(MixtapeLoudnessTask(file_path))
}

#[napi(object)]
pub struct AudioLoudnessMeasurement {
  pub integrated_lufs: f64,
  pub peak_db: f64,
  pub duration_sec: f64,
}

pub struct AudioLoudnessTask(String);

impl Task for AudioLoudnessTask {
  type Output = Option<AudioLoudnessMeasurement>;
  type JsValue = Option<AudioLoudnessMeasurement>;

  fn compute(&mut self) -> Result<Self::Output> {
    let (pcm, rate, channels, _, _, _) =
      ffmpeg_decode_native_f32(Path::new(&self.0), None, None, 48000, 2)
        .map_err(Error::from_reason)?;
    Ok(
      measure_pcm_loudness(&pcm, rate, channels.max(1) as u16).map(|measured| {
        AudioLoudnessMeasurement {
          integrated_lufs: f64::from(measured.integrated_lufs),
          peak_db: f64::from(measured.peak_db),
          duration_sec: f64::from(measured.duration_sec),
        }
      }),
    )
  }

  fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
    Ok(output)
  }
}

#[napi]
pub fn measure_audio_loudness(file_path: String) -> AsyncTask<AudioLoudnessTask> {
  AsyncTask::new(AudioLoudnessTask(file_path))
}


#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn sine_1k_minus_20() {
    // A 1 kHz sine at -20 dBFS peak on both channels is ~ -20 LUFS (+3 dB for two channels,
    // -3 dB sine RMS, ~0 dB K-weighting at 1 kHz) => about -20.0.
    let sr = 48000;
    let a = 10f32.powf(-20.0 / 20.0);
    let x: Vec<f32> = (0..sr * 5)
      .map(|i| a * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / sr as f32).sin())
      .collect();
    let stereo: Vec<f32> = x.into_iter().flat_map(|value| [value, value]).collect();
    let l = integrated_lufs(&stereo, sr as u32).unwrap();
    assert!((l + 20.0).abs() < 0.2, "{l}");
  }

  #[test]
  fn measure_pcm_loudness_matches_integrated_and_reports_peak() {
    let sr = 48000_u32;
    let a = 10f32.powf(-20.0 / 20.0);
    let x: Vec<f32> = (0..sr as usize * 5)
      .map(|i| a * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / sr as f32).sin())
      .collect();
    let stereo: Vec<f32> = x.iter().flat_map(|value| [*value, *value]).collect();
    let measured = measure_pcm_loudness(&stereo, sr, 2).unwrap();
    let integrated = integrated_lufs(&stereo, sr).unwrap();
    assert!((measured.integrated_lufs - integrated).abs() < 1e-6);
    assert!((measured.peak_db + 20.0).abs() < 0.05, "{}", measured.peak_db);
    assert!((measured.duration_sec - 5.0).abs() < 0.001);
  }

  #[test]
  fn mono_measure_uses_shared_r128() {
    let sr = 48000_u32;
    let a = 10f32.powf(-20.0 / 20.0);
    let mono: Vec<f32> = (0..sr as usize * 5)
      .map(|i| a * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / sr as f32).sin())
      .collect();
    let measured = measure_pcm_loudness(&mono, sr, 1).unwrap();
    assert!((measured.integrated_lufs + 20.0).abs() < 0.25, "{}", measured.integrated_lufs);
  }
}
