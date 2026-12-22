use napi::bindgen_prelude::{Error, Float32Array, Float64Array, Int16Array, Result, Uint32Array};

use crate::audio_array::AudioArray;
use crate::song_structure_similarity::compare_rows;
use crate::song_structure_spectrum::frame_spectra;
use crate::{song_structure_filters as filters, song_structure_resample as resample};

#[napi(object, object_from_js = false)]
pub struct StructureAudioPcm {
  #[napi(ts_type = "Int16Array")]
  pub samples: AudioArray<i16>,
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
    samples: AudioArray(audio.samples),
    rate: audio.rate,
    source_rate: audio.source_rate,
    channels: u32::from(audio.channels),
    bits: u32::from(audio.bits),
    source_frames: u32::try_from(audio.source_frames)
      .map_err(|_| Error::from_reason("Audio sample count overflow"))?,
  })
}

#[napi(object, object_from_js = false)]
pub struct StructureFilterResult {
  #[napi(ts_type = "Float64Array")]
  pub signal: AudioArray<f64>,
  #[napi(ts_type = "Float64Array")]
  pub cascade: AudioArray<f64>,
}

#[napi]
pub fn structure_fused_multiply_add(a: f64, b: f64, c: f64) -> f64 {
  filters::fused_double(a, b, c)
}

#[napi(ts_return_type = "Int16Array")]
pub fn structure_resample(samples: Float32Array, source_rate: u32) -> Result<AudioArray<i16>> {
  resample::analysis_pcm(samples.as_ref(), source_rate)
    .map(AudioArray)
    .map_err(Error::from_reason)
}

#[napi(ts_return_type = "Float64Array")]
pub fn structure_mix(stereo: Int16Array) -> Result<AudioArray<f64>> {
  filters::mix_channels(stereo.as_ref())
    .map(AudioArray)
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
    signal: AudioArray(output),
    cascade: AudioArray(state),
  })
}

#[napi(ts_return_type = "Float64Array")]
pub fn structure_onset_derivative(
  input: Float64Array,
  coefficients: Float64Array,
) -> Result<AudioArray<f64>> {
  filters::onset_derivative(input.as_ref(), coefficients.as_ref())
    .map(AudioArray)
    .map_err(Error::from_reason)
}

#[napi(ts_return_type = "Float64Array")]
pub fn structure_spectra(windows: Float64Array) -> Result<AudioArray<f64>> {
  frame_spectra(windows.as_ref())
    .map(AudioArray)
    .map_err(Error::from_reason)
}

#[napi(ts_return_type = "Float64Array")]
pub fn structure_compare_spectra(
  features: Float64Array,
  width: u32,
  pairs: Uint32Array,
) -> Result<AudioArray<f64>> {
  compare_rows(features.as_ref(), width as usize, pairs.as_ref())
    .map(AudioArray)
    .map_err(Error::from_reason)
}
