use rayon::prelude::*;

use crate::song_structure_filters::fused_double;

fn reduce_lanes(values: [f64; 8]) -> f64 {
  let pairs: [f64; 4] = std::array::from_fn(|i| values[i + 4] + values[i]);
  (pairs[2] + pairs[3]) + (pairs[0] + pairs[1])
}

fn mean(row: &[f64]) -> f64 {
  let groups = row.chunks_exact(8);
  let tail = groups.remainder();
  let mut sums = [0.0; 8];
  for group in groups {
    for (acc, value) in sums.iter_mut().zip(group) {
      *acc += value;
    }
  }
  tail
    .iter()
    .fold(reduce_lanes(sums), |sum, value| sum + value)
    / row.len() as f64
}

fn similarity(left: &[f64], right: &[f64], left_mean: f64, right_mean: f64) -> f64 {
  let squared_distance = |i: usize, acc| {
    let delta = ((left[i] - right[i]) - left_mean) + right_mean;
    fused_double(delta, delta, acc)
  };
  let mut lanes = [0.0; 8];
  let aligned = left.len() / 8 * 8;
  for base in (0..aligned).step_by(8) {
    for (index, sum) in lanes.iter_mut().enumerate() {
      *sum = squared_distance(base + index, *sum);
    }
  }
  let distance = (aligned..left.len()).fold(reduce_lanes(lanes), |acc, i| squared_distance(i, acc));
  if distance == 0.0 {
    65535.0
  } else {
    distance.recip()
  }
}

pub fn compare_rows(matrix: &[f64], width: usize, pairs: &[u32]) -> Result<Vec<f64>, String> {
  if width == 0 || matrix.is_empty() || matrix.len() % width != 0 || pairs.len() % 2 != 0 {
    return Err("Invalid feature matrix dimensions or incomplete row pair".into());
  }
  if matrix.iter().any(|v| !v.is_finite())
    || pairs.iter().any(|&i| i as usize >= matrix.len() / width)
  {
    return Err("Invalid feature value or row index".into());
  }
  let means: Vec<_> = matrix.chunks_exact(width).map(mean).collect();
  let row = |index: usize| &matrix[index * width..][..width];
  Ok(
    pairs
      .par_chunks_exact(2)
      .map(|pair| {
        let left = pair[0] as usize;
        let right = pair[1] as usize;
        similarity(row(left), row(right), means[left], means[right])
      })
      .collect(),
  )
}
