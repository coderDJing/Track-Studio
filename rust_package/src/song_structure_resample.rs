use std::f64::consts::{FRAC_1_PI, TAU};
use std::sync::{Arc, OnceLock};

use parking_lot::Mutex;
use rayon::prelude::*;

use crate::song_structure_filters::{fused_double, fused_single};

const TAPS: usize = 29;
const HALF: usize = TAPS / 2;

pub fn analysis_rate(source: u32) -> Result<u32, String> {
  if !(8_000..=200_000).contains(&source) || source % 50 != 0 {
    return Err(format!("Unsupported analysis sample rate: {source} Hz"));
  }
  Ok(if source % 8_000 == 0 { 48_000 } else { 44_100 })
}

fn filter_parameters(source: u32, target: u32) -> (f64, f64) {
  match (source, target) {
    (48_000, 44_100) => (0.52, 8.0),
    (96_000 | 88_200, 44_100) => (0.55, 6.0),
    (96_000, 48_000) => (0.47, 10.0),
    (44_100, 48_000) => (0.54, 8.0),
    _ => (0.45, 12.0),
  }
}

fn bessel_series(half_argument: f64, weights: &[f64; 22]) -> f64 {
  weights
    .iter()
    .enumerate()
    .fold(0.0, |sum, (order, &weight)| {
      fused_double(weight, half_argument.powf((2 * order) as f64), sum)
    })
}

struct PhaseBank {
  input_step: usize,
  phases: Vec<[f32; TAPS]>,
}

impl PhaseBank {
  fn design(source: u32, target: u32) -> Self {
    let input_step = (source / 50) as usize;
    let phase_count = (target / 50) as usize;
    let length = TAPS * phase_count;
    let (cutoff, beta) = filter_parameters(source, target);
    let bandwidth = (1.0 / input_step.max(phase_count) as f64) * cutoff;
    let window_scale = 1.0 / (length - 1) as f64;
    let mut factorial = 1.0;
    let weights = std::array::from_fn(|order| {
      if order > 1 {
        factorial *= order as f64;
      }
      1.0 / (factorial * factorial)
    });
    let normalization = bessel_series(beta * 0.5, &weights);
    let prototype: Vec<_> = (0..length)
      .map(|index| {
        let position = fused_double(2.0 * index as f64, window_scale, -1.0);
        let radius = fused_double(-position, position, 1.0).max(0.0).sqrt();
        let window = bessel_series((radius * beta) * 0.5, &weights) / normalization;
        let offset = index as isize - (length / 2) as isize;
        let sinc = if offset == 0 {
          2.0 * bandwidth
        } else {
          (offset as f64 * TAU * bandwidth).sin() * (FRAC_1_PI / offset as f64)
        };
        window * sinc
      })
      .collect();
    let phases = (0..phase_count)
      .map(|phase| {
        let start = phase_count - 1 - (phase * input_step % phase_count);
        std::array::from_fn(|tap| {
          (phase_count as f64 * prototype[start + tap * phase_count]) as f32
        })
      })
      .collect();

    Self { input_step, phases }
  }
}

fn phase_bank(source: u32, target: u32) -> Arc<PhaseBank> {
  // Workers normally process many tracks at just one or two sample rates.
  // Keep a bounded cache even when a library uses many unusual rates.
  type BankEntry = ((u32, u32), Arc<PhaseBank>);
  static BANKS: OnceLock<Mutex<Vec<BankEntry>>> = OnceLock::new();
  let cache = BANKS.get_or_init(Mutex::default);
  let mut banks = cache.lock();
  if let Some((_, bank)) = banks.iter().find(|(key, _)| *key == (source, target)) {
    return Arc::clone(bank);
  }
  let bank = Arc::new(PhaseBank::design(source, target));
  if banks.len() == 8 {
    banks.remove(0);
  }
  banks.push(((source, target), Arc::clone(&bank)));
  bank
}

#[inline]
fn quantize(value: f32) -> i16 {
  (value * 32768.0).clamp(-32768.0, 32767.0) as i16
}

fn convolve(stereo: &[f32], taps: &[f32; TAPS], output: &mut [i16]) {
  for channel in 0..2 {
    let mut sum = 0.0;
    for tap in 0..HALF {
      let mirror = TAPS - 1 - tap;
      // Only the leading tap of each pair has a single rounding.
      sum = fused_single(stereo[2 * tap + channel], taps[tap], sum);
      sum += stereo[2 * mirror + channel] * taps[mirror];
    }
    output[channel] = quantize(fused_single(stereo[2 * HALF + channel], taps[HALF], sum));
  }
}

pub fn analysis_pcm(samples: &[f32], source: u32) -> Result<Vec<i16>, String> {
  let target = analysis_rate(source)?;
  if samples.len() % 2 != 0 || samples.iter().any(|value| !value.is_finite()) {
    return Err("Expected complete finite stereo frames".into());
  }
  if source == target || samples.is_empty() {
    return Ok(samples.iter().map(|&s| quantize(s)).collect());
  }
  let bank = phase_bank(source, target);
  let period = bank.phases.len();
  let frames = (samples.len() / 2 * period).div_ceil(bank.input_step);
  let mut result = vec![0; 2 * frames];
  result
    .par_chunks_mut(2)
    .enumerate()
    .for_each(|(index, output)| {
      // The last tap is the current source sample for every phase. Shortening
      // the history for decimation reads future input on the first frame.
      let start = (index * bank.input_step / period) as isize - (TAPS - 1) as isize;
      let taps = &bank.phases[index % period];
      if start >= 0 && (start as usize + TAPS) * 2 <= samples.len() {
        convolve(&samples[start as usize * 2..][..2 * TAPS], taps, output);
      } else {
        let mut edge = [0.0; 2 * TAPS];
        for (tap, frame) in edge.chunks_exact_mut(2).enumerate() {
          let input = start + tap as isize;
          if input >= 0 && (input as usize) < samples.len() / 2 {
            frame.copy_from_slice(&samples[input as usize * 2..][..2]);
          }
        }
        convolve(&edge, taps, output);
      }
    });
  Ok(result)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn two_impulses_anchor_the_phase_of_the_decimation_filter() {
    let mut stereo = [0.0; 512];
    stereo[0] = -1.0;
    stereo[22] = 0.25;
    for (source, expected) in [
      (
        96_000,
        [
          0, 3, -11, 3, 100, -511, 1888, -13971, -5247, 1930, -675, -150, 1214, 3511, -475, 128,
        ],
      ),
      (
        88_200,
        [
          0, -24, 122, -374, 876, -1764, 3542, -15796, -3561, 647, 77, -393, 1076, 3853, -858, 441,
        ],
      ),
      (
        192_000,
        [
          0, -26, 472, -3447, -5695, 410, 1398, 860, -118, 6, 0, 0, 0, 0, 0, 0,
        ],
      ),
    ] {
      let pcm = analysis_pcm(&stereo, source).unwrap();
      let left: Vec<_> = pcm.iter().copied().step_by(2).take(16).collect();
      assert_eq!(left, expected, "{source} Hz");
      assert!(pcm.iter().skip(1).step_by(2).all(|&v| v == 0));
    }
  }

  #[test]
  fn quantization_truncates_toward_zero_and_saturates() {
    assert_eq!(
      analysis_pcm(&[-1.25, 1.25, -0.00006, 0.00006], 44_100).unwrap(),
      [-32768, 32767, -1, 1]
    );
    assert!(analysis_pcm(&[f32::NAN, 0.0], 48_000).is_err());
    assert!(analysis_rate(44_101).is_err());
  }
}
