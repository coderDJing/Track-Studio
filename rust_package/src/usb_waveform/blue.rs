//! PCM16 analysis for PWV3, PWAV and PWV2.
//! Use the consumed frame count for all three tags. File analysis passes
//! N-1 while WaveCreator allocates its own RGB and three-band arrays for N.

use super::blue_events;
use std::f64::consts::{PI, SQRT_2};

pub struct Hop<'a> {
  pub counts: [usize; 5],
  pub done: [bool; 5],
  pub values: [&'a [f32]; 5],
  pub onset: bool,
}

struct Energy {
  values: [f32; 400],
  index: usize,
  previous: usize,
  sum: f32,
  blocks: usize,
  after_onset: bool,
}

impl Energy {
  fn push(&mut self, samples: &[[i16; 2]], hop: usize, tick: usize, width: f32, event: &Hop) {
    for &[l, r] in samples {
      self.sum += ((l as f32 + r as f32) * 0.5).abs();
    }
    self.blocks += 1;
    let target = if event.done[0] {
      400
    } else {
      ((tick as f32 * (1.0 / width)) as usize).min(399)
    };
    if self.index < target {
      self.values[self.index] = (0.5 / width) * (self.values[self.index] * 75.0);
      self.index = target;
    }
    if self.blocks == 9 || event.onset {
      let mut value = self.sum / (self.blocks * hop) as f32;
      if self.index < 400 {
        if self.after_onset {
          if self.index != self.previous {
            value *= 37.5 / width;
          }
        } else {
          self.previous = self.index;
        }
        self.values[self.previous] += value;
      }
      self.sum = 0.0;
      self.blocks = 0;
      self.after_onset = event.onset;
    }
  }
}

struct Band {
  values: [f32; 400],
  index: usize,
  previous: usize,
  read: usize,
  elapsed: f32,
}

impl Band {
  fn push(&mut self, tick: usize, width: f32, count: usize, done: bool, peaks: &[f32]) {
    let end = if done { count } else { count.saturating_sub(1) };
    if self.index == 400 || self.read >= end {
      return;
    }
    self.elapsed += (tick - self.previous) as f32;
    self.previous = tick;
    for (j, &peak) in peaks[self.read..end].iter().enumerate() {
      if self.elapsed >= width {
        let level = (0.5 / width) * (75.0 * self.values[self.index]);
        self.values[self.index] = level;
        self.values[self.index + 1] = level;
        while self.elapsed >= width && self.index < 400 {
          self.elapsed -= width;
          self.index += 2;
        }
        if self.index >= 400 {
          break;
        }
      }
      if (!done || self.read + j + 1 < end) && self.read + j < 36000 {
        self.values[self.index] += peak.trunc();
      }
    }
    self.read = end;
  }
}

struct Compact {
  values: [i32; 100],
  index: usize,
  read: usize,
}

impl Compact {
  fn push(&mut self, tick: usize, width: usize, count: usize, done: bool, peaks: &[f32]) {
    if self.index >= 100 {
      return;
    }
    let target = if done { 100 } else { (tick / width).min(99) };
    if target > self.index {
      self.values[self.index] = self.values[self.index] * 75 / (2 * width as i32);
      self.index = target;
    }
    if self.read < count && self.index < 100 && tick > 50 && self.read < 36000 {
      self.values[self.index] += peaks[self.read] as i32;
    }
    self.read = count;
  }
}

fn db(level: f32) -> i32 {
  if level > 0.0 {
    let value = (20.0 * ((level / 32768.0) as f64).log10()) as f32;
    (value + 30.5).clamp(0.0, 30.0) as i32
  } else {
    0
  }
}

fn intensity(low: f32, mid: f32, high: f32) -> u8 {
  let l = db(0.5 * low);
  let m = db(0.25 * mid);
  let h = db(high);
  if l < 14 {
    if m - h > 3 {
      4
    } else {
      5
    }
  } else if m >= h {
    u8::from(l <= m)
  } else {
    2 + u8::from(l <= h)
  }
}

#[inline(always)]
fn preview(
  pcm: &[[i16; 2]],
  rate: usize,
  heights: &mut [f32],
  colors: &mut [u8],
  small: &mut [f32],
) {
  let hop = rate / 75;
  let total = (pcm.len() as f32 / hop as f32).ceil();
  let width = total * 0.0025;
  let short_width = (pcm.len() / hop / 100).max(1);
  let mut energy = Energy {
    values: [0.0; 400],
    index: 0,
    previous: 0,
    sum: 0.0,
    blocks: 0,
    after_onset: false,
  };
  let mut bands: [Band; 3] = std::array::from_fn(|_| Band {
    values: [0.0; 400],
    index: 0,
    previous: 0,
    read: 0,
    elapsed: 0.0,
  });
  let mut compact: [Compact; 2] = std::array::from_fn(|_| Compact {
    values: [0; 100],
    index: 0,
    read: 0,
  });
  let mut tick = 0;
  let mut column = 0;
  let mut short_column = 0;
  blue_events::events(pcm, rate, |event| {
    let first = tick * hop;
    tick += 1;
    let block = &pcm[first..(first + hop).min(pcm.len())];
    energy.push(block, hop, tick, width, &event);
    for (k, b) in bands.iter_mut().enumerate() {
      b.push(
        tick,
        width * 2.0,
        event.counts[k],
        event.done[k],
        event.values[k],
      );
    }
    for (j, b) in compact.iter_mut().enumerate() {
      let k = j + 3;
      b.push(
        tick,
        short_width,
        event.counts[k],
        event.done[k],
        event.values[k],
      );
    }
    let ready = if event.done[..3].iter().all(|&b| b) {
      400
    } else {
      bands.iter().fold(energy.index, |acc, b| acc.min(b.index))
    };
    for i in column..ready {
      let low = bands[0].values[i];
      let scale = (low / 32768.0).mul_add(0.75, 0.25).min(1.0);
      heights[i] = scale * energy.values[i];
      colors[i] = intensity(low, bands[1].values[i], bands[2].values[i]);
    }
    column = ready;
    let ready = compact[0].index.min(compact[1].index);
    for (i, item) in small.iter_mut().enumerate().take(ready).skip(short_column) {
      let low = compact[0].values[i];
      *item = if low != 0 {
        low as f32
      } else {
        (compact[1].values[i] != 0) as u8 as f32
      };
    }
    short_column = ready;
  });
}

fn lowpass(rate: usize) -> [f64; 5] {
  let t = (PI * 150.0 / rate as f64).tan();
  let t2 = t * t;
  let s = 1.0 / (SQRT_2.mul_add(t, 1.0) + t2);
  let b = t2 * s;
  [
    b,
    2.0 * b,
    b,
    (2.0 * t2 - 2.0) * s,
    ((-SQRT_2).mul_add(t, 1.0) + t2) * s,
  ]
}

#[inline(always)]
fn pwv3(pcm: &[[i16; 2]], rate: usize) -> Vec<u8> {
  let [b0, b1, b2, a1, a2] = lowpass(rate);
  let mut x1 = 0.0;
  let mut x2 = 0.0;
  let mut y1 = 0.0;
  let mut y2 = 0.0;
  let mut max = 0;
  let mut peaks = Vec::with_capacity(pcm.len().div_ceil(rate / 150));
  for window in pcm.chunks(rate / 150) {
    let mut peak = 0;
    let mut bass = 0;
    for &[l, r] in window {
      let mono = (l as i32 + r as i32) / 2;
      peak = peak.max(mono.abs().min(32767));
      let x = mono as f64;
      let y = b1.mul_add(x1, b0 * x);
      let y = b2.mul_add(x2, y);
      let y = (-a1).mul_add(y1, y);
      let y = (-a2).mul_add(y2, y);
      bass = bass.max((y as i32).abs().min(32767));
      (x2, x1, y2, y1) = (x1, x, y1, y);
    }
    max = max.max(peak);
    let intensity = if peak == 0 {
      7
    } else {
      7 - (8 * bass / peak).min(7)
    };
    peaks.push((peak, intensity as u8));
  }
  peaks
    .into_iter()
    .map(|(peak, intensity)| {
      let normalized = (peak as f64 / max.max(1) as f64 * 32767.0).trunc();
      let height = (normalized * normalized * 2.9327451233027466e-8) as u8;
      (intensity << 5) | (height & 31)
    })
    .collect()
}

#[inline(always)]
pub fn blue_waves(pcm: &[[i16; 2]], rate: usize) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
  const LARGE: [f32; 23] = [
    0.067, 0.095, 0.125, 0.155, 0.185, 0.215, 0.245, 0.275, 0.305, 0.335, 0.365, 0.395, 0.425,
    0.455, 0.485, 0.53, 0.59, 0.65, 0.71, 0.79, 0.94, 1.2, 1.55,
  ];
  const SMALL: [i32; 13] = [
    0x518, 0x66a, 0x813, 0xa2a, 0xccc, 0x101d, 0x1449, 0x198a, 0x2026, 0x287a, 0x32f5, 0x4026,
    0x50c3,
  ];
  let mut heights = [0.0; 400];
  let mut colors = [5; 400];
  let mut small = [0.0; 100];
  preview(pcm, rate, &mut heights, &mut colors, &mut small);
  let large = heights
    .iter()
    .zip(colors)
    .map(|(&height, color)| {
      let level = LARGE.partition_point(|&v| v * 32768.0 <= height) as u8 + 2;
      level | (color << 5)
    })
    .collect();
  let small = small
    .iter()
    .map(|&v| {
      if v == 0.0 {
        1
      } else {
        SMALL.partition_point(|&n| n <= v as i32) as u8 + 2
      }
    })
    .collect();
  (large, small, pwv3(pcm, rate))
}
