//! Sine evaluation for the positive filter phases (including phase + pi/2).
//! The reduction and polynomial use separate products and sums throughout.
fn sine(angle: f64) -> f64 {
  let turns = (angle * std::f64::consts::FRAC_1_PI).round_ties_even();
  let mut x = angle;
  for part in [
    3.141592502593994,
    1.5099578831723193e-7,
    1.078060505991553e-14,
    6.564007085747001e-22,
  ] {
    x -= turns * part;
  }
  let x = if turns as u32 & 1 != 0 { -x } else { x };
  let square = x * x;
  let mut series = -7.373344533110665e-13;
  for coefficient in [
    1.6048095404959637e-10,
    -2.505188027386288e-8,
    2.7557316600552628e-6,
    -0.00019841269825056256,
    0.008333333333285542,
    -0.16666666666666186,
  ] {
    series = series * square + coefficient;
  }
  x + square * series * x
}

pub fn sin_cos(phase: f64) -> (f64, f64) {
  (sine(phase), sine(phase + std::f64::consts::FRAC_PI_2))
}
