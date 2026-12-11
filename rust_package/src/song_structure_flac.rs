use std::fs::File;
use std::io::ErrorKind;
use std::path::Path;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::errors::Error;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::probe::Hint;
use symphonia::default::{get_codecs, get_probe};

use crate::song_structure_decode::{AudioFrames, StructureAudio};

pub fn decode(path: &Path) -> Result<StructureAudio, String> {
  let file = File::open(path).map_err(|e| e.to_string())?;
  let stream = MediaSourceStream::new(Box::new(file), Default::default());
  let mut hint = Hint::new();
  hint.with_extension("flac");
  let mut reader = get_probe()
    .format(&hint, stream, &Default::default(), &Default::default())
    .map_err(|e| e.to_string())?
    .format;
  let track = reader.default_track().ok_or("Missing FLAC stream")?;
  let params = &track.codec_params;
  let bits = params.bits_per_sample.ok_or("Missing FLAC bit depth")? as u16;
  if !matches!(bits, 16 | 24) {
    return Err("Unsupported FLAC bit depth".into());
  }
  let rate = params.sample_rate.ok_or("Missing FLAC sample rate")?;
  let channels = params
    .channels
    .ok_or("Missing FLAC channel layout")?
    .count();
  let declared = params.n_frames.filter(|&n| n != 0).map(|n| n as usize);
  let mut samples = AudioFrames::new(rate, channels as u16, bits)?;
  let mut decoder = get_codecs()
    .make(params, &Default::default())
    .map_err(|e| e.to_string())?;
  let id = track.id;
  loop {
    let packet = match reader.next_packet() {
      Ok(packet) => packet,
      Err(Error::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => break,
      Err(Error::ResetRequired) => break,
      Err(e) => return Err(e.to_string()),
    };
    if packet.track_id() != id {
      continue;
    }
    let block = match decoder.decode(&packet) {
      Ok(block) => block,
      Err(Error::DecodeError(_) | Error::IoError(_)) => break,
      Err(e) => return Err(e.to_string()),
    };
    if block.spec().channels.count() != channels {
      return Err("FLAC channel count changed".into());
    }
    // 16- and 24-bit signed mantissas are both exactly representable as f32.
    let mut interleaved = SampleBuffer::<f32>::new(block.capacity() as u64, *block.spec());
    interleaved.copy_interleaved_ref(block);
    samples.append(
      interleaved
        .samples()
        .chunks_exact(channels)
        .map(|s| [s[0], s[channels - 1]]),
    )?;
  }
  // The declared timeline includes any undecodable partial tail frame.
  samples.finish(declared)
}
