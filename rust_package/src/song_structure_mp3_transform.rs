//! Factorized cosine transforms for the Layer III hybrid filter bank.

const COS_30: f32 = 0.866025404;
const ROTATE_18: [f32; 9] = [
  5.7368565,
  1.9318516,
  1.1831008,
  0.8717234,
  std::f32::consts::FRAC_1_SQRT_2,
  0.610387266,
  0.551688969,
  0.5176381,
  0.5019099,
];

/// Nine-point even/odd transforms retain their respective butterfly association.
fn cosine_nine(v: [f32; 9], odd: bool) -> [f32; 9] {
  let half = v[6] * 0.5;
  let center = v[0] + half;
  let spread = (v[0] - half) - half;
  let mid = ((v[4] + v[8]) - v[2]) * 0.5;
  let tilt = ((v[5] + v[7]) - v[1]) * COS_30;
  let cos20 = (v[4] + v[2]) * 0.939692621;
  let sin10 = (v[4] - v[8]) * -0.173648178;
  let cos40 = (v[8] + v[2]) * -0.766044443;
  let sin20 = (v[5] - v[7]) * -0.342020143;
  let cos10 = (v[5] + v[1]) * 0.984807753;
  let cos50 = (v[7] + v[1]) * -0.642787610;
  let diagonal = v[3] * COS_30;
  let outer = if odd {
    cos20 + (center + sin10)
  } else {
    (cos20 + center) + sin10
  };
  let wing = (sin20 + cos10) + diagonal;
  let inner = (center - cos20) - cos40;
  let flank = if odd {
    sin20 - (diagonal + cos50)
  } else {
    (sin20 - diagonal) - cos50
  };
  let low = if odd {
    center + (cos40 - sin10)
  } else {
    (center - sin10) + cos40
  };
  let high = if odd {
    cos10 + (cos50 - diagonal)
  } else {
    cos50 + (cos10 - diagonal)
  };
  [
    outer - wing,
    (spread - mid) + tilt,
    inner - flank,
    low - high,
    (spread + mid) + mid,
    low + high,
    inner + flank,
    (spread - mid) - tilt,
    outer + wing,
  ]
}

pub(super) fn long_block(input: &[f32], history: &mut [f32], window: &[f32]) -> [f32; 18] {
  let mut cumulative = [0.0_f32; 18];
  cumulative[0] = input[0];
  for i in 1..18 {
    cumulative[i] = input[i] + input[i - 1];
  }
  for i in (3..18).step_by(2).rev() {
    cumulative[i] += cumulative[i - 2];
  }
  let even = cosine_nine(std::array::from_fn(|i| cumulative[2 * i]), false);
  let odd = cosine_nine(std::array::from_fn(|i| cumulative[2 * i + 1]), true);
  std::array::from_fn(|time| {
    let pair = time.min(17 - time);
    let rotation = odd[pair] * ROTATE_18[pair];
    let value = history[time] + (even[pair] - rotation) * window[time];
    history[time] = (even[pair] + rotation) * window[18 + time];
    value
  })
}

fn cosine_three(dc: f32, side: f32, back: f32) -> [f32; 3] {
  let center = dc + 0.5 * back;
  let wing = COS_30 * side;
  [center - wing, dc - back, center + wing]
}

pub(super) fn short_block(input: &[f32], history: &mut [f32], window: &[f32]) -> [f32; 18] {
  let mut overlap = [0.0; 36];
  overlap[..18].copy_from_slice(history);
  for part in 0..3 {
    let [a, b, c, d, e, f]: [f32; 6] = std::array::from_fn(|i| input[3 * i + part]);
    let even = cosine_three(a, b + c, d + e);
    let odd = cosine_three(a + b, (a + b) + (c + d), (e + f) + (c + d));
    for i in 0..6 {
      let k = i.min(5 - i);
      let twist = odd[k] * ROTATE_18[1 + 3 * k];
      let start = 6 + 6 * part + i;
      overlap[start] += (even[k] - twist) * window[i];
      let delayed = (even[k] + twist) * window[6 + i];
      if part == 0 {
        overlap[start + 6] += delayed;
      } else {
        overlap[start + 6] = delayed;
      }
    }
  }
  history.copy_from_slice(&overlap[18..]);
  overlap[..18].try_into().unwrap()
}
