#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "fma")]
unsafe fn fused_x64(a: f64, b: f64, c: f64) -> f64 {
  a.mul_add(b, c)
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "fma")]
unsafe fn fused_x32(a: f32, b: f32, c: f32) -> f32 {
  a.mul_add(b, c)
}

#[inline]
pub fn fused_double(a: f64, b: f64, c: f64) -> f64 {
  #[cfg(target_arch = "x86_64")]
  if std::arch::is_x86_feature_detected!("fma") {
    return unsafe { fused_x64(a, b, c) };
  }
  a.mul_add(b, c)
}

#[inline]
pub fn fused_single(a: f32, b: f32, c: f32) -> f32 {
  #[cfg(target_arch = "x86_64")]
  if std::arch::is_x86_feature_detected!("fma") {
    return unsafe { fused_x32(a, b, c) };
  }
  a.mul_add(b, c)
}

pub fn mix_channels(stereo: &[i16]) -> Result<Vec<f64>, String> {
  if stereo.len() % 2 != 0 {
    return Err("Incomplete stereo frame".into());
  }
  Ok(
    stereo
      .chunks_exact(2)
      .map(|frame| {
        fused_double(
          frame[1] as f64 / 32768.0,
          0.01,
          (frame[0] as f64 / 32768.0) * 0.99,
        )
      })
      .collect(),
  )
}

#[derive(Clone, Copy)]
struct Biquad {
  feed: [f64; 3],
  feedback: [f64; 2],
  delay: [f64; 2],
}

impl Biquad {
  fn new(values: &[f64]) -> Self {
    Self {
      feed: [values[0], values[1], values[2]],
      feedback: [values[3], values[4]],
      delay: [0.0; 2],
    }
  }

  fn step(&mut self, input: f64) -> Result<f64, String> {
    let value = self.feed[0] * input + self.delay[0];
    let next = [
      (self.feed[1] * input - self.feedback[0] * value) + self.delay[1],
      self.feed[2] * input - self.feedback[1] * value,
    ];
    if !value.is_finite() || !next.iter().all(|s| s.is_finite()) {
      return Err("Unstable analysis filter state".into());
    }
    self.delay = next;
    Ok(value)
  }
}

pub fn decimate(input: &[f64], cascade: &mut [f64], stride: usize) -> Result<Vec<f64>, String> {
  if cascade.len() != 28 || stride < 2 || !cascade.iter().all(|v| v.is_finite()) {
    return Err("Expected four biquads and a decimation stride of at least two".into());
  }
  let mut filters: [Biquad; 4] = std::array::from_fn(|index| {
    let state = &cascade[index * 7..][..7];
    let mut filter = Biquad::new(state);
    filter.delay.copy_from_slice(&state[5..]);
    filter
  });
  let mut result = Vec::with_capacity(input.len() / stride);
  for (index, &sample) in input.iter().enumerate() {
    let mut value = sample;
    for filter in &mut filters {
      value = filter.step(value)?;
    }
    if (index + 1) % stride == 0 {
      result.push(value);
    }
  }
  for (state, filter) in cascade.chunks_exact_mut(7).zip(filters) {
    state[5..].copy_from_slice(&filter.delay);
  }
  Ok(result)
}

pub fn onset_derivative(input: &[f64], coefficients: &[f64]) -> Result<Vec<f64>, String> {
  if input.is_empty() || coefficients.len() != 22 {
    return Err("Expected samples and 22 onset filter coefficients".into());
  }
  let mut filters: [Biquad; 4] = std::array::from_fn(|i| Biquad::new(&coefficients[i * 5..]));
  let mut result = Vec::with_capacity(input.len());
  let mut memory = 0.0;
  let mut previous = 0.0;
  for (index, &sample) in input.iter().enumerate() {
    let mut value = sample;
    for filter in &mut filters {
      value = filter.step(value)?;
    }
    let drive = coefficients[20] * value.abs();
    let envelope = drive + memory;
    memory = drive - coefficients[21] * envelope;
    if !envelope.is_finite() || !memory.is_finite() {
      return Err("Unstable onset envelope".into());
    }
    result.push(if index == 0 { 0.0 } else { envelope - previous });
    previous = envelope;
  }
  Ok(result)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn multiply_add_rounds_once() {
    let next = 1.0 + f64::EPSILON;
    assert_eq!(
      fused_double(next, next, -(1.0 + 2.0 * f64::EPSILON)),
      f64::EPSILON.powi(2)
    );
  }
}
