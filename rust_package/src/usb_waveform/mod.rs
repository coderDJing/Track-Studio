use napi::bindgen_prelude::{Buffer, Error, Int16Array, Result};
mod angles;
mod blue;
mod blue_events;
mod rgb;
mod three;

#[napi(object, object_from_js = false)]
pub struct UsbWaveforms {
  pub pwav: Buffer,
  pub pwv2: Buffer,
  pub pwv3: Buffer,
  pub pwv4: Buffer,
  pub pwv5: Buffer,
  pub pwv6: Buffer,
  pub pwv7: Buffer,
  pub pwvc: Buffer,
}

#[inline(always)]
fn waveforms(pcm: &[[i16; 2]], rate: usize) -> UsbWaveforms {
  let count = ((pcm.len() as f64 / rate as f64) * 150.0).ceil() as usize;
  let (pwv4, pwv5, rows) = rgb::color_waves(pcm, rate, count);
  let (pwv6, pwv7, pwvc) = three::three_waves(&rows, count);
  let (pwav, pwv2, pwv3) = blue::blue_waves(&pcm[..pcm.len() - 1], rate);
  UsbWaveforms {
    pwav: pwav.into(),
    pwv2: pwv2.into(),
    pwv3: pwv3.into(),
    pwv4: pwv4.into(),
    pwv5: pwv5.into(),
    pwv6: pwv6.into(),
    pwv7: pwv7.into(),
    pwvc: pwvc.into(),
  }
}

// Dispatch at the outermost level so the per-sample filter loop uses hardware fused
// multiply-add when available, without imposing CPU features on a packaged build.
#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "fma")]
unsafe fn fast_waveforms(pcm: &[[i16; 2]], rate: usize) -> UsbWaveforms {
  waveforms(pcm, rate)
}

#[napi]
pub fn compute_usb_waveforms(samples: Int16Array, rate: u32) -> Result<UsbWaveforms> {
  let rate = rate as usize;
  if !matches!(rate, 44100 | 48000)
    || !(1025..=rate * 3600).contains(&(samples.len() / 2))
    || samples.len() % 2 != 0
  {
    return Err(Error::from_reason(
      "Unsupported PCM format or duration for USB waveforms",
    ));
  }
  let pcm = bytemuck::cast_slice(samples.as_ref());
  #[cfg(target_arch = "x86_64")]
  if std::arch::is_x86_feature_detected!("fma") {
    // SAFETY: the current CPU supports FMA.
    return Ok(unsafe { fast_waveforms(pcm, rate) });
  }
  Ok(waveforms(pcm, rate))
}
