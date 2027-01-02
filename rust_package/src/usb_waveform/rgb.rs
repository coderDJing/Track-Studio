//! Independent millisecond analysis and RGB reduction from stereo PCM.
//! Each pair of seconds has its own integer time base. Filter memory carries over.
use super::angles;

#[derive(Default, Clone, Copy)]
struct Filter {
  b0: f64,
  b1: f64,
  a1: f64,
  a2: f64,
  x1: f64,
  x2: f64,
  y1: f64,
  y2: f64,
}

impl Filter {
  fn new(rate: usize, hz: i32) -> Self {
    let phase = (std::f64::consts::TAU * hz.abs() as f64) / rate as f64;
    let (sin, cos) = angles::sin_cos(phase);
    let q = 1.0 / 2.0f64.sqrt();
    let den = sin.mul_add(q, 1.0);
    let inv = 1.0 / den;
    let b = if hz > 0 { 1.0 - cos } else { 1.0 + cos };
    Self {
      b0: b * 0.5 * inv,
      b1: if hz > 0 { b * inv } else { -b * inv },
      a1: (-2.0 * cos) / den,
      a2: (-sin).mul_add(q, 1.0) / den,
      ..Self::default()
    }
  }

  #[inline(always)]
  fn feed(&mut self, x: f64, reverse: bool) -> f64 {
    let mut y = if reverse {
      self.b0.mul_add(x, self.b1 * self.x1)
    } else {
      self.b1.mul_add(self.x1, self.b0 * x)
    };
    y = self.b0.mul_add(self.x2, y);
    y = (-self.a1).mul_add(self.y1, y);
    y = (-self.a2).mul_add(self.y2, y);
    self.x2 = self.x1;
    self.x1 = x;
    self.y2 = self.y1;
    self.y1 = y;
    y
  }
}

fn filters(rate: usize) -> [Filter; 18] {
  // A positive value denotes low pass, a negative value high pass.
  [
    400, 200, 200, -200, -200, 2000, 2000, -2000, -2000, 100, -300, 3000, -1500, 300, -250, 1200,
    -3000, 9000,
  ]
  .map(|hz| Filter::new(rate, hz))
}

#[inline]
fn short(x: f64) -> i16 {
  (x * 32768.0) as i16
}

#[inline(always)]
fn analyze(pcm: &[[i16; 2]], rate: usize, rows: &mut [[i16; 14]]) {
  let mut bank = filters(rate);
  let mut row_idx = 0;
  let scale = 1.0 / 32767.0;
  for block in pcm.chunks(rate * 2) {
    let mut begin = 0;
    for ms in 1..=(block.len() * 1000 / rate) {
      let end = (ms * rate).div_ceil(1000);
      let mut max = f64::NEG_INFINITY;
      let mut min = f64::INFINITY;
      let mut peaks = [0.0f64; 10];
      let mut wins = [0; 3];
      for (i, pair) in block.iter().enumerate().take(end).skip(begin) {
        let [l, r] = pair.map(|n| n as f64 * scale);
        let x = if (l.abs() - r.abs()).abs() < 0.001 {
          if l.abs() > r.abs() {
            l
          } else {
            r
          }
        } else {
          l * 0.5 + r * 0.5
        };
        max = max.max(x);
        min = min.min(x);
        // The four-sample kernel changes multiply/add order in its third lane.
        let reverse = i == 1 || (i >= 2 && i % 4 == 0 && i + 1 < block.len());
        let mut feed = |k: usize, sample| bank[k].feed(sample, reverse);
        let bass = feed(0, x);
        let lo = feed(1, x);
        let lo = feed(2, lo);
        let mid = feed(3, x);
        let mid = feed(4, mid);
        let mid = feed(5, mid);
        let mid = feed(6, mid);
        let hi = feed(7, x);
        let hi = feed(8, hi);
        let red = feed(9, x);
        let green = feed(10, x);
        let green = feed(11, green);
        let blue = feed(12, x);
        let l3 = feed(13, x);
        let m3 = feed(14, x);
        let m3 = feed(15, m3);
        let h3 = feed(16, x);
        let h3 = feed(17, h3);
        let winner = if lo >= mid && lo >= hi {
          0
        } else if hi >= mid {
          2
        } else {
          1
        };
        wins[winner] += 1;
        let samples = [bass, lo, mid, hi, red, green, blue, l3, m3, h3];
        for (peak, val) in peaks.iter_mut().zip(samples) {
          *peak = peak.max(val.abs());
        }
      }
      let row = &mut rows[row_idx];
      row[0] = short(max);
      row[1] = short(min);
      row[2] = short(peaks[0]);
      for j in 0..3 {
        let pk = peaks[j + 1];
        row[3 + j] = if pk >= 1.0 {
          32767
        } else {
          short(pk * wins[j] as f64 / (end - begin) as f64)
        };
      }
      row[6] = row[0];
      row[7] = row[1];
      for j in 4..10 {
        row[4 + j] = short(peaks[j]);
      }
      begin = end;
      row_idx += 1;
    }
  }
}

fn maxima(rows: &[[i16; 14]], i: usize, j: usize, k: usize, radius: usize) -> i16 {
  rows[i.saturating_sub(radius)..(j + radius).min(rows.len())]
    .iter()
    .map(|v| v[k])
    .max()
    .unwrap_or(0)
}

fn bounds(n: usize, count: usize, col: usize) -> (usize, usize) {
  let end = ((col + 1) * n).div_ceil(count);
  ((col * n).div_ceil(count).min(end - 1), end)
}

fn color(r: f32, g: f32, b: f32) -> u16 {
  let pk = r.max(g).max(b);
  if pk == 0.0 {
    return 511;
  }
  let scale = 1.0f32 / pk;
  let mut r = scale * r * 255.0;
  let mut g = scale * g * 255.0;
  let b = (scale * b * 255.0).min(255.0);
  if b < 64.0 {
    let adjust = (-b).mul_add(2.0424839e-5, 0.0013071897) * (g * r);
    r -= adjust;
    g -= adjust;
  }
  g = (r.max(b).min(128.0) * g).mul_add(-0.00234375, g);
  let values = [r, g, b * 1.3].map(|v| v as u8);
  let mut codes = values.map(|v| (v >> 5) as u16);
  if codes == [0; 3] {
    let highest = *values.iter().max().unwrap();
    codes = values.map(|v| u16::from(v == highest));
  }
  codes[0] | codes[1] << 3 | codes[2] << 6
}

fn reduce(rows: &[[i16; 14]], preview: &mut [[f32; 6]], detail: &mut [u16]) {
  for (c, item) in preview.iter_mut().enumerate() {
    let (i, j) = bounds(rows.len(), 1200, c);
    for (k, target) in item.iter_mut().enumerate() {
      let radius = match k {
        3 => 12,
        4 => 1,
        _ => 0,
      };
      *target = if k == 1 {
        rows[i..j].iter().map(|r| r[1]).min().unwrap_or(0)
      } else {
        maxima(rows, i, j, k, radius)
      } as f32;
    }
  }
  let n = detail.len();
  let mut peak = 0;
  let mut levels = vec![0; n];
  for (c, item) in detail.iter_mut().enumerate() {
    let (i, j) = bounds(rows.len(), n, c);
    let r = maxima(rows, i, j, 8, 12);
    let g = maxima(rows, i, j, 9, 1);
    let b = maxima(rows, i, j, 10, 0);
    *item = color(r as f32, g as f32, b as f32);
    for (d, row) in rows[i..j].iter().enumerate() {
      // The global reference level is read before each column update.
      if d != 0 {
        peak = peak.max(levels[c]);
      }
      levels[c] = levels[c]
        .max(row[6].saturating_abs())
        .max(row[7].saturating_abs());
    }
  }
  if peak > 0 {
    let inv = 1.0 / peak as f64;
    for (item, level) in detail.iter_mut().zip(levels) {
      let val = ((level as f64 * inv * 32767.0) as i32) as i16 as f64;
      let height = (val * val * 2.9327451233027466e-8) as u16;
      *item |= (height & 31) << 9;
    }
  }
}

#[inline(always)]
pub fn color_waves(
  pcm: &[[i16; 2]],
  rate: usize,
  count: usize,
) -> (Vec<u8>, Vec<u8>, Vec<[i16; 14]>) {
  let mut rows = vec![[0; 14]; (pcm.len() * 1000).div_ceil(rate)];
  let mut preview = vec![[0.0; 6]; 1200];
  let mut detail = vec![0; count];
  analyze(&pcm[..pcm.len() - 1], rate, &mut rows);
  reduce(&rows, &mut preview, &mut detail);
  let rgb = preview
    .into_iter()
    .flatten()
    .map(|v| (v / 256.0) as i32 as u8)
    .collect();
  let detail = detail
    .into_iter()
    .flat_map(|raw| {
      let word = ((raw & 7) << 13)
        | (((raw >> 3) & 7) << 10)
        | (((raw >> 6) & 7) << 7)
        | (((raw >> 9) & 31) << 2);
      word.to_be_bytes()
    })
    .collect();
  (rgb, detail, rows)
}
