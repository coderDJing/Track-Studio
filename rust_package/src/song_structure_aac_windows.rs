use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use windows::core::{GUID, HRESULT, PCWSTR};
use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

use crate::song_structure_aac::AudioTrack;
use crate::song_structure_decode::{AudioFrames, StructureAudio};

struct Apartment(HRESULT);
impl Drop for Apartment {
  fn drop(&mut self) {
    if self.0.is_ok() {
      unsafe { CoUninitialize() };
    }
  }
}
struct Foundation;
impl Drop for Foundation {
  fn drop(&mut self) {
    unsafe {
      let _ = MFShutdown();
    }
  }
}

struct Packet {
  data: Vec<u8>,
  timestamp: i64,
  end: bool,
}

unsafe fn packet(reader: &IMFSourceReader, stream: u32) -> windows::core::Result<Packet> {
  let (mut flags, mut timestamp, mut sample) = (0, 0, None);
  reader.ReadSample(
    stream,
    0,
    None,
    Some(&mut flags),
    Some(&mut timestamp),
    Some(&mut sample),
  )?;
  let mut data = Vec::new();
  if let Some(sample) = sample {
    let buffer = sample.ConvertToContiguousBuffer()?;
    let (mut ptr, mut length) = (std::ptr::null_mut(), 0);
    buffer.Lock(&mut ptr, None, Some(&mut length))?;
    if length > 0 && !ptr.is_null() {
      data.extend_from_slice(std::slice::from_raw_parts(ptr, length as usize));
    }
    buffer.Unlock()?;
  } else {
    if flags == 0 {
      return Err(windows::core::Error::from_hresult(
        windows::Win32::Foundation::E_UNEXPECTED,
      ));
    }
    timestamp = 0;
  }
  Ok(Packet {
    data,
    timestamp,
    end: flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0,
  })
}

unsafe fn seek(
  reader: &IMFSourceReader,
  stream: u32,
  sample: i64,
  rate: u32,
) -> windows::core::Result<()> {
  reader.Flush(stream)?;
  let hns = sample.max(0) * 10_000_000 / i64::from(rate);
  reader.SetCurrentPosition(&GUID::zeroed(), &PROPVARIANT::from(hns))
}

unsafe fn select_audio(
  reader: &IMFSourceReader,
  output: &IMFMediaType,
) -> windows::core::Result<u32> {
  reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)?;
  let mut count = 0;
  while reader.GetNativeMediaType(count, 0).is_ok() {
    count += 1;
  }
  for stream in (0..count).rev() {
    let format = reader.GetCurrentMediaType(stream)?;
    if format.GetGUID(&MF_MT_MAJOR_TYPE)? == MFMediaType_Audio
      && reader.SetCurrentMediaType(stream, None, output).is_ok()
    {
      reader.SetStreamSelection(stream, true)?;
      return Ok(stream);
    }
  }
  Err(windows::core::Error::from_hresult(MF_E_INVALIDSTREAMNUMBER))
}

unsafe fn position_at_start(
  reader: &IMFSourceReader,
  stream: u32,
  track: &AudioTrack,
) -> Result<(), String> {
  let err = |e: windows::core::Error| e.to_string();
  let stride = i64::from(track.channels) * 2;
  let mut consumed = 0;
  let mut origin = 0i64;
  seek(reader, stream, 0, track.rate).map_err(err)?;
  loop {
    let p = packet(reader, stream).map_err(err)?;
    let stamp = (p.timestamp as f64 * 1e-7 * track.rate as f64).ceil() as i64;
    let delta = stamp - consumed;
    origin = if consumed == 0 {
      stamp
    } else if origin >= 0 {
      origin.max(delta)
    } else {
      origin.min(delta)
    };
    if stamp != 0 || p.end {
      break;
    }
    consumed += p.data.len() as i64 / stride;
  }
  let empty_at = |frame| -> Result<bool, String> {
    seek(reader, stream, frame, track.rate).map_err(err)?;
    let p = packet(reader, stream).map_err(err)?;
    Ok(p.end && p.data.is_empty() && p.timestamp == 0)
  };
  if empty_at(origin)? && !empty_at(origin + 1)? {
    origin += 1;
  }
  seek(reader, stream, origin, track.rate).map_err(err)
}

pub fn decode(path: &Path, track: &AudioTrack) -> Result<StructureAudio, String> {
  let wide: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
  let err = |e: windows::core::Error| e.to_string();
  unsafe {
    let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
    if hr != RPC_E_CHANGED_MODE {
      hr.ok().map_err(err)?;
    }
    let _apartment = Apartment(hr);
    MFStartup(MF_VERSION, MFSTARTUP_FULL).map_err(err)?;
    let _foundation = Foundation;
    let reader = MFCreateSourceReaderFromURL(PCWSTR(wide.as_ptr()), None).map_err(err)?;
    let want = MFCreateMediaType().map_err(err)?;
    want
      .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)
      .map_err(err)?;
    want
      .SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM)
      .map_err(err)?;
    let stream = select_audio(&reader, &want).map_err(err)?;
    let format = reader.GetCurrentMediaType(stream).map_err(err)?;
    if format
      .GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND)
      .map_err(err)?
      != track.rate
      || format.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS).map_err(err)? != u32::from(track.channels)
      || format
        .GetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE)
        .map_err(err)?
        != 16
    {
      return Err("AAC output format differs from the selected track".into());
    }
    position_at_start(&reader, stream, track)?;
    let mut frames = AudioFrames::new(track.rate, track.channels, track.bits)?;
    let mut remaining = track.frames;
    let stride = track.channels as usize * 2;
    while remaining > 0 {
      let p = packet(&reader, stream).map_err(err)?;
      let count = remaining.min(p.data.len() / stride);
      frames.append(p.data.chunks_exact(stride).take(count).map(|frame| {
        let value = |i| i16::from_le_bytes([frame[i], frame[i + 1]]) as f32 / 32768.0;
        [value(0), value(stride - 2)]
      }))?;
      remaining -= count;
      if p.end {
        break;
      }
    }
    frames.finish(Some(track.frames))
  }
}
