//! Three-band preview, per-song gains and detail envelope.
use std::f64::consts::PI;

fn bounds(n: usize, count: usize, col: usize) -> (usize, usize) {
  let end = ((col + 1) * n).div_ceil(count);
  ((col * n).div_ceil(count).min(end - 1), end)
}

fn balanced(avg: &[[f64; 3]]) -> [f64; 3] {
  let mut sums = [0.0; 3];
  // Preserve the ten-column accumulation order before quantizing PWVC to integer
  // percentages. One ULP at a percentage boundary affects the entire detail band.
  for chunk in avg.chunks_exact(10) {
    for (k, sum) in sums.iter_mut().enumerate() {
      *sum = (*sum + chunk[0][k] + chunk[1][k] + chunk[2][k] + (chunk[4][k] + chunk[3][k]))
        + ((chunk[6][k] + chunk[5][k] + chunk[7][k]) + (chunk[9][k] + chunk[8][k]));
    }
  }
  let [l, m, h] = sums;
  let mut gains = if l > 0.0 && m > 0.0 && h > 0.0 {
    let pairs = [h * m, h * l, m * l];
    let factor = 1.0 / pairs.into_iter().fold(f64::INFINITY, f64::min);
    pairs.map(|v| v * factor)
  } else if l > 0.0 && m > 0.0 {
    [m / l.min(m), l / l.min(m), 1.0]
  } else if l > 0.0 && h > 0.0 {
    let factor = 1.0 / l.min(h);
    [h * factor, 1.0, l * factor]
  } else if m > 0.0 && h > 0.0 {
    [1.0, h / h.min(m), m / h.min(m)]
  } else {
    [1.0; 3]
  };
  let peak = avg
    .iter()
    .map(|v| v[0] * gains[0] + v[1] * gains[1] + v[2] * gains[2])
    .fold(0.0, f64::max);
  if peak > 0.0 {
    gains = gains.map(|v| v * (32768.0 / peak));
  }
  gains
}

fn high(level: f64) -> f64 {
  0.5 - 0.5 * (level / 32768.0 * PI).cos()
}

pub fn three_waves(rows: &[[i16; 14]], count: usize) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
  let secs = rows.len() / 1000;
  let mut avg = vec![[0.0; 3]; 1200];
  let mut maximum = [0.0f64; 3];
  for (band, width) in [secs, secs * 2 / 3, secs / 3].into_iter().enumerate() {
    let mut sum = vec![0u64; rows.len() + 1];
    for (i, row) in rows.iter().enumerate() {
      let level = row[11 + band];
      maximum[band] = maximum[band].max(level as f64);
      sum[i + 1] = sum[i] + level as u64;
    }
    for (i, levels) in avg.iter_mut().enumerate() {
      let (from, to) = bounds(rows.len(), 1200, i);
      levels[band] =
        (sum[to] - sum[from.saturating_sub(width)]) as f64 / (to + width - from) as f64;
    }
  }
  maximum[2] = 32768.0 * high(maximum[2]);
  let mut gains = balanced(&avg);
  let mut percentages = Vec::with_capacity(6);
  let mut detail = vec![0; count * 3];
  for (band, (width, decay, limit)) in [(300, 0.99, 3.0), (200, 0.98, 3.0), (100, 0.97, 5.0)]
    .into_iter()
    .enumerate()
  {
    let capped = gains[band].min(32768.0 / maximum[band]).clamp(0.8, limit);
    let percent = (capped * 100.0) as u16;
    percentages.extend(percent.to_be_bytes());
    gains[band] = gains[band].clamp(0.8, limit);
    let gain = percent as f32 * 0.01;
    for i in 0..count {
      let (from, to) = bounds(rows.len(), count, i);
      let mut level = 0.0;
      for row in &rows[from.saturating_sub(width)..to] {
        let value = row[11 + band] as f64;
        level = if level > value {
          decay * level + (1.0 - decay) * value
        } else {
          value
        };
      }
      let sample = level as f32;
      detail[i * 3 + band] = if band < 2 {
        (sample * gain / 256.0) as i32 as u8
      } else {
        (high(sample as f64) * gain as f64 * 128.0) as i32 as u8
      };
    }
  }
  let preview = avg
    .into_iter()
    .flat_map(|levels| [0, 1, 2].map(|k| (levels[k] * gains[k] / 256.0) as i32 as u8))
    .collect();
  (preview, detail, percentages)
}
