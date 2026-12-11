use napi::bindgen_prelude::{Error, Float32Array, Float64Array, Int16Array, Result, Uint32Array};

use crate::song_structure_similarity::compare_rows;
use crate::song_structure_spectrum::frame_spectra;
use crate::{song_structure_filters as filters, song_structure_resample as resample};

#[napi(object)]
pub struct StructureAudioPcm {
  pub samples: Int16Array,
  pub rate: u32,
  pub source_rate: u32,
  pub channels: u32,
  pub bits: u32,
  pub source_frames: u32,
}

#[napi]
pub fn decode_structure_audio(path: String) -> Result<StructureAudioPcm> {
  let audio = crate::song_structure_decode::decode(std::path::Path::new(&path))
    .map_err(Error::from_reason)?;
  Ok(StructureAudioPcm {
    samples: Int16Array::new(audio.samples),
    rate: audio.rate,
    source_rate: audio.source_rate,
    channels: u32::from(audio.channels),
    bits: u32::from(audio.bits),
    source_frames: u32::try_from(audio.source_frames)
      .map_err(|_| Error::from_reason("Audio sample count overflow"))?,
  })
}

#[napi(object)]
pub struct StructureFilterResult {
  pub signal: Float64Array,
  pub cascade: Float64Array,
}

#[napi]
pub fn structure_fused_multiply_add(a: f64, b: f64, c: f64) -> f64 {
  filters::fused_double(a, b, c)
}

#[napi]
pub fn structure_resample(samples: Float32Array, source_rate: u32) -> Result<Int16Array> {
  resample::analysis_pcm(samples.as_ref(), source_rate)
    .map(Int16Array::new)
    .map_err(Error::from_reason)
}

#[napi]
pub fn structure_mix(stereo: Int16Array) -> Result<Float64Array> {
  filters::mix_channels(stereo.as_ref())
    .map(Float64Array::new)
    .map_err(Error::from_reason)
}

#[napi]
pub fn structure_decimate(
  input: Float64Array,
  cascade: Float64Array,
  stride: u32,
) -> Result<StructureFilterResult> {
  let mut state = cascade.to_vec();
  let output =
    filters::decimate(input.as_ref(), &mut state, stride as usize).map_err(Error::from_reason)?;
  Ok(StructureFilterResult {
    signal: Float64Array::new(output),
    cascade: Float64Array::new(state),
  })
}

#[napi]
pub fn structure_onset_derivative(
  input: Float64Array,
  coefficients: Float64Array,
) -> Result<Float64Array> {
  filters::onset_derivative(input.as_ref(), coefficients.as_ref())
    .map(Float64Array::new)
    .map_err(Error::from_reason)
}

#[napi]
pub fn structure_spectra(windows: Float64Array) -> Result<Float64Array> {
  frame_spectra(windows.as_ref())
    .map(Float64Array::new)
    .map_err(Error::from_reason)
}

#[napi]
pub fn structure_compare_spectra(
  features: Float64Array,
  width: u32,
  pairs: Uint32Array,
) -> Result<Float64Array> {
  compare_rows(features.as_ref(), width as usize, pairs.as_ref())
    .map(Float64Array::new)
    .map_err(Error::from_reason)
}
