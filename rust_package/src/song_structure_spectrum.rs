use std::f64::consts::{PI, TAU};
use std::sync::OnceLock;

use rayon::prelude::*;

const FRAME: usize = 4096;
const BINS: usize = FRAME / 2;

struct Transform {
  window: [f64; FRAME],
  stages: Vec<Vec<(f64, f64)>>,
  unpack: [(f64, f64); BINS],
}

fn rotation(index: usize, period: usize) -> (f64, f64) {
  let angle = -TAU * index as f64 / period as f64;
  (angle.cos(), angle.sin())
}

fn decibels(magnitude: f64) -> f64 {
  if magnitude < 1e-10 {
    -200.0
  } else {
    20.0 * magnitude.log10()
  }
}

impl Transform {
  fn shared() -> &'static Self {
    static PLAN: OnceLock<Transform> = OnceLock::new();
    PLAN.get_or_init(|| Self {
      window: std::array::from_fn(|i| {
        let sine = (PI * (i as f64 + 1.0) / (FRAME + 1) as f64).sin();
        sine * sine
      }),
      stages: (1..=BINS.ilog2())
        .map(|power| {
          let span = 1 << power;
          (0..span / 2).map(|k| rotation(k, span)).collect()
        })
        .collect(),
      unpack: std::array::from_fn(|i| rotation(i, FRAME)),
    })
  }

  fn write_spectrum(&self, frame: &[f64], destination: &mut [f64]) {
    // Pack even and odd real samples into a half-length complex transform.
    let mut work = [[0.0, 0.0]; BINS];
    for (index, pair) in frame.chunks_exact(2).enumerate() {
      let reversed = index.reverse_bits() >> (usize::BITS - BINS.ilog2());
      work[reversed] = [
        pair[0] * self.window[2 * index],
        pair[1] * self.window[2 * index + 1],
      ];
    }
    for stage in &self.stages {
      for group in work.chunks_exact_mut(2 * stage.len()) {
        let (low, high) = group.split_at_mut(stage.len());
        for ((first, second), &(cos, sin)) in low.iter_mut().zip(high).zip(stage) {
          let [re, im] = *first;
          let rotated_re = second[0] * cos - second[1] * sin;
          let rotated_im = second[0] * sin + second[1] * cos;
          *first = [re + rotated_re, im + rotated_im];
          *second = [re - rotated_re, im - rotated_im];
        }
      }
    }
    destination[0] = decibels((work[0][0] + work[0][1]).abs());
    for k in 1..BINS {
      let [re, im] = work[k];
      let mirror = work[BINS - k];
      let even = [0.5 * (re + mirror[0]), 0.5 * (im - mirror[1])];
      let odd = [0.5 * (im + mirror[1]), -0.5 * (re - mirror[0])];
      let (cos, sin) = self.unpack[k];
      let real = even[0] + (odd[0] * cos - odd[1] * sin);
      let imaginary = even[1] + (odd[0] * sin + odd[1] * cos);
      destination[k] = decibels(real.hypot(imaginary));
    }
  }
}

pub fn frame_spectra(input: &[f64]) -> Result<Vec<f64>, String> {
  if input.len() % FRAME != 0 {
    return Err(format!(
      "Spectrum input must contain complete {FRAME}-sample windows"
    ));
  }
  let transform = Transform::shared();
  let mut output = vec![0.0; input.len() / 2];
  output
    .par_chunks_exact_mut(BINS)
    .zip(input.par_chunks_exact(FRAME))
    .for_each(|(row, frame)| transform.write_spectrum(frame, row));
  Ok(output)
}
