//! Polyphase synthesis of 32 PCM samples from one subband time slot.
use std::sync::OnceLock;

fn rotation() -> &'static [f32; 32] {
  static VALUES: OnceLock<[f32; 32]> = OnceLock::new();
  VALUES.get_or_init(|| {
    let mut table = [0.0; 32];
    for half in [1, 2, 4, 8, 16] {
      for k in 0..half {
        let angle = ((2 * k + 1) as f64) * std::f64::consts::PI / ((4 * half) as f64);
        table[half + k] = (0.5 / angle.cos()) as f32;
      }
    }
    table
  })
}

/// Lee's recursive DCT-II splits reflected pairs into sums and rotated differences.
fn transform(data: &mut [f32], scratch: &mut [f32], factors: &[f32; 32]) {
  let half = data.len() / 2;
  if half == 0 {
    return;
  }
  for k in 0..half {
    let a = data[k];
    let b = data[data.len() - 1 - k];
    scratch[k] = a + b;
    scratch[k + half] = (a - b) * factors[half + k];
  }
  let (even, odd) = scratch.split_at_mut(half);
  transform(even, &mut data[..half], factors);
  transform(odd, &mut data[..half], factors);
  for k in 0..half {
    data[2 * k] = even[k];
    data[2 * k + 1] = if k + 1 < half {
      odd[k] + odd[k + 1]
    } else {
      odd[k]
    };
  }
}

pub(super) struct Synthesis {
  history: [[f32; 272]; 2],
  phase: usize,
}
impl Default for Synthesis {
  fn default() -> Self {
    Self {
      history: [[0.0; 272]; 2],
      phase: 1,
    }
  }
}

impl Synthesis {
  pub(super) fn render(&mut self, mut bands: [f32; 32], window: &[f32]) -> [i16; 32] {
    transform(&mut bands, &mut [0.0; 32], rotation());
    self.phase = (self.phase + 15) % 16;
    let odd = self.phase % 2;
    let forward = (self.phase + odd) % 16;
    let backward = self.phase + 1 - odd;
    for k in 0..17 {
      self.history[odd][16 * k + forward] = bands[16 - k];
    }
    for k in 0..16 {
      self.history[1 - odd][16 * k + backward] = bands[16 + k];
    }
    let buffer = &self.history[1 - odd];
    let start = 16 - backward;
    std::array::from_fn(|i| {
      let mut value;
      if i < 16 {
        let pos = 32 * i + start;
        let samples = &buffer[16 * i..];
        value = window[pos] * samples[0];
        for k in 1..16 {
          let product = window[pos + k] * samples[k];
          if k % 2 == 0 {
            value += product;
          } else {
            value -= product;
          }
        }
      } else if i == 16 {
        value = window[start + 514] * buffer[258] + window[start + 512] * buffer[256];
        for k in (4..16).step_by(2) {
          value += window[start + 512 + k] * buffer[256 + k];
        }
      } else {
        let pos = start + (32 - i) * 32 + 2 * backward - 1;
        let samples = &buffer[(32 - i) * 16..];
        value = -(window[pos] * samples[0]);
        for k in 1..16 {
          value -= window[pos - k] * samples[k];
        }
      }
      value as i16
    })
  }
}
