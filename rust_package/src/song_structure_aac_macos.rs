use std::ffi::c_void;
use std::mem::size_of;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;
use std::ptr;

use crate::song_structure_aac::AudioTrack;
use crate::song_structure_decode::{AudioFrames, StructureAudio};

#[repr(C)]
struct StreamDescription {
  rate: f64,
  format: u32,
  flags: u32,
  bytes_per_packet: u32,
  frames_per_packet: u32,
  bytes_per_frame: u32,
  channels: u32,
  bit_depth: u32,
  reserved: u32,
}

#[repr(C)]
struct AudioBuffer {
  channels: u32,
  bytes: u32,
  data: *mut c_void,
}

#[repr(C)]
struct BufferList {
  count: u32,
  interleaved: AudioBuffer,
}

extern "C" {
  fn CFURLCreateFromFileSystemRepresentation(
    allocator: *const c_void,
    path: *const u8,
    length: isize,
    is_directory: u8,
  ) -> *const c_void;
  fn CFRelease(object: *const c_void);
  fn ExtAudioFileOpenURL(url: *const c_void, file: *mut *mut c_void) -> i32;
  fn ExtAudioFileSetProperty(
    file: *mut c_void,
    property: u32,
    size: u32,
    value: *const c_void,
  ) -> i32;
  fn ExtAudioFileRead(file: *mut c_void, count: *mut u32, buffers: *mut BufferList) -> i32;
  fn ExtAudioFileDispose(file: *mut c_void) -> i32;
}

fn check(operation: &str, status: i32) -> Result<(), String> {
  if status == 0 {
    Ok(())
  } else {
    Err(format!("{operation} failed with audio status {status}"))
  }
}

struct AudioFile(*mut c_void);

impl Drop for AudioFile {
  fn drop(&mut self) {
    unsafe {
      ExtAudioFileDispose(self.0);
    }
  }
}

pub fn decode(path: &Path, track: &AudioTrack) -> Result<StructureAudio, String> {
  let bytes = path.as_os_str().as_bytes();
  let mut raw = ptr::null_mut();
  // The URL owns its path bytes. The file reference remains valid after OpenURL.
  unsafe {
    let url =
      CFURLCreateFromFileSystemRepresentation(ptr::null(), bytes.as_ptr(), bytes.len() as isize, 0);
    if url.is_null() {
      return Err("Invalid AAC file URL".into());
    }
    let status = ExtAudioFileOpenURL(url, &mut raw);
    CFRelease(url);
    check("Opening AAC file", status)?;
  }
  let file = AudioFile(raw);
  let stride = u32::from(track.channels) * 2;
  let format = StreamDescription {
    rate: f64::from(track.rate),
    format: u32::from_be_bytes(*b"lpcm"),
    flags: (1 << 2) | (1 << 3), // Signed packed native-endian samples.
    bytes_per_packet: stride,
    frames_per_packet: 1,
    bytes_per_frame: stride,
    channels: u32::from(track.channels),
    bit_depth: 16,
    reserved: 0,
  };
  unsafe {
    check(
      "Setting AAC client PCM format",
      ExtAudioFileSetProperty(
        file.0,
        u32::from_be_bytes(*b"cfmt"),
        size_of::<StreamDescription>() as u32,
        (&format as *const StreamDescription).cast(),
      ),
    )?;
  }
  let mut frames = AudioFrames::new(track.rate, track.channels, track.bits)?;
  let channels = track.channels as usize;
  let mut block = vec![0i16; 4096 * channels];
  let mut remaining = track.frames;
  while remaining > 0 {
    let mut count = remaining.min(4096) as u32;
    let mut list = BufferList {
      count: 1,
      interleaved: AudioBuffer {
        channels: channels as u32,
        bytes: count * stride,
        data: block.as_mut_ptr().cast(),
      },
    };
    unsafe {
      check(
        "Reading AAC frames",
        ExtAudioFileRead(file.0, &mut count, &mut list),
      )?;
    }
    if count == 0 {
      break;
    }
    frames.append(
      block
        .chunks_exact(channels)
        .take(count as usize)
        .map(|samples| {
          [
            samples[0] as f32 / 32768.0,
            samples[channels - 1] as f32 / 32768.0,
          ]
        }),
    )?;
    remaining -= count as usize;
  }
  frames.finish(Some(track.frames))
}
