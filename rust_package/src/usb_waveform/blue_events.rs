//! BLUE preview band analysis, at 75 hops per second.
use super::{angles, blue::Hop};

#[derive(Default, Clone, Copy)]
struct Section {
  b: [f64; 3],
  a: [f64; 2],
  input: [f64; 2],
  output: [f64; 2],
}

impl Section {
  fn new(rate: usize, freq: f64, q: f32, mode: i32) -> Self {
    let angle = (freq * (std::f64::consts::TAU - 7.0 * f64::EPSILON * 4.0)) / rate as f64;
    let (s, c) = angles::sin_cos(angle);
    let k = 0.5 / q as f64;
    let alpha = k * s;
    let (den, neg) = if mode == 0 {
      (1.0 + alpha, 1.0 - alpha)
    } else {
      (k.mul_add(s, 1.0), (-k).mul_add(s, 1.0))
    };
    let inv = 1.0 / den;
    let b = match mode {
      0 => [alpha / den, 0.0, -alpha * inv],
      1 => [
        0.5 * (1.0 - c) * inv,
        (1.0 - c) * inv,
        0.5 * (1.0 - c) * inv,
      ],
      _ => [
        0.5 * (1.0 + c) / den,
        (-1.0 - c) * inv,
        0.5 * (1.0 + c) * inv,
      ],
    };
    let a = if mode == 1 {
      [-2.0 * c / den, neg / den]
    } else {
      [-2.0 * c * inv, neg * inv]
    };
    Self {
      b,
      a,
      ..Self::default()
    }
  }

  #[inline(always)]
  fn apply(&mut self, x: f64, reverse: bool) -> f64 {
    let [u, v] = self.input;
    let [p, q] = self.output;
    let y = if reverse {
      self.b[0].mul_add(x, self.b[1] * u)
    } else {
      self.b[1].mul_add(u, self.b[0] * x)
    };
    let y = self.b[2].mul_add(v, y);
    let y = (-self.a[0]).mul_add(p, y);
    let y = (-self.a[1]).mul_add(q, y);
    self.input = [x, u];
    self.output = [y, p];
    y
  }
}

struct Detector {
  age: usize,
  count: usize,
  levels: Vec<f32>,
  done: bool,
  step: usize,
  threshold: f64,
  ratio: f32,
}

impl Detector {
  fn new(k: usize) -> Self {
    Self {
      age: 0,
      count: 0,
      levels: vec![0.01],
      done: false,
      step: if k < 3 { 1 } else { 4 },
      threshold: if k < 3 { 0.01 } else { 327.68f32 as f64 },
      ratio: if k == 2 { 0.66 } else { 0.75 },
    }
  }

  fn consume(&mut self, samples: &[f32], rate: usize, last: bool) -> bool {
    let mut onset = false;
    let mut peak = self.levels[self.count];
    let mut level: f32 = 0.0;
    let mut decay_clock = 0;
    let decay_interval = (rate as f64 * (512.0 / 44100.0)) as usize;
    let held = rate as f64 * 1.714;
    let refractory = rate as f64 * 0.32;
    for (index, &sample) in samples.iter().enumerate() {
      self.age += 1;
      let at_end = last && index + 1 == samples.len();
      level = level.max(sample);
      if self.age % self.step != 0 && !(at_end && samples.len() < rate / 75) {
        continue;
      }
      if self.levels[0] == 0.01 {
        if level as f64 > self.threshold {
          self.levels[0] = level;
          self.count = 1;
          self.levels.push(0.0);
          peak = level;
          onset = true;
          self.age = 0;
        }
      } else {
        let significant = if peak as f64 > self.threshold {
          level >= self.ratio * peak
        } else {
          level as f64 >= self.threshold
        };
        if significant {
          if (self.age as f64) < refractory {
            peak = peak.max(level);
          } else {
            let position = self.count - usize::from(self.step == 1);
            self.levels[position] = peak;
            self.count += 1;
            self.levels.push(0.0);
            self.age = 0;
            decay_clock = 0;
            onset = true;
            peak = level;
          }
        } else if self.age as f64 > held {
          decay_clock += self.step;
          if decay_clock >= decay_interval {
            peak = (peak * 0.9938303).max(self.threshold as f32);
            decay_clock = 0;
          }
        } else {
          decay_clock = 0;
        }
      }
      if at_end {
        self.levels[self.count] = peak;
        self.count += 1;
        self.levels.push(0.0);
        self.done = true;
      }
      level = 0.0;
    }
    self.levels[self.count] = peak;
    onset
  }
}

#[inline(always)]
pub fn events(pcm: &[[i16; 2]], rate: usize, mut tick: impl FnMut(Hop<'_>)) {
  let hop = rate / 75;
  let boundary = 7900.0;
  let low = Section::new(rate, 150.0, 0.9, 0);
  let hp = Section::new(rate, 283.0, std::f32::consts::FRAC_1_SQRT_2, -1);
  let lp = Section::new(rate, boundary, std::f32::consts::FRAC_1_SQRT_2, 1);
  let hi = Section::new(rate, boundary, std::f32::consts::FRAC_1_SQRT_2, -1);
  let mut bank = [low, low, hp, lp, hp, lp, hi, hi];
  let mut bands: [Vec<f32>; 3] = std::array::from_fn(|_| vec![0.0; hop]);
  let mut detectors: [Detector; 5] = std::array::from_fn(Detector::new);
  for (n, block) in pcm.chunks(hop).enumerate() {
    for (i, pair) in block.iter().enumerate() {
      let x = (pair[0] as f64 + pair[1] as f64) / 65536.0;
      let reverse = i == 1 || (i >= 2 && i % 4 == 0 && i + 1 < block.len());
      for (b, span) in [0..2, 2..6, 6..8].into_iter().enumerate() {
        let mut y = x;
        for section in &mut bank[span] {
          y = section.apply(y, reverse);
        }
        bands[b][i] = (y.abs() as f32) * 32768.0;
      }
    }
    let last = n * hop + block.len() == pcm.len();
    let mut onset = false;
    for (k, d) in detectors.iter_mut().enumerate() {
      let trigger = d.consume(&bands[k % 3][..block.len()], rate, last);
      if k == 0 {
        onset = trigger;
      }
    }
    tick(Hop {
      counts: std::array::from_fn(|k| detectors[k].count),
      done: std::array::from_fn(|k| detectors[k].done),
      values: std::array::from_fn(|k| detectors[k].levels.as_slice()),
      onset,
    });
  }
}
