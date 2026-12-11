use crate::song_structure_decode::{AudioFrames, StructureAudio};

#[derive(Clone, Copy, PartialEq)]
enum Endian {
  Little,
  Big,
}

impl Endian {
  fn word(self, bytes: &[u8]) -> u16 {
    let pair = [bytes[0], bytes[1]];
    match self {
      Self::Little => u16::from_le_bytes(pair),
      Self::Big => u16::from_be_bytes(pair),
    }
  }
  fn integer(self, bytes: &[u8]) -> u32 {
    let word = [bytes[0], bytes[1], bytes[2], bytes[3]];
    match self {
      Self::Little => u32::from_le_bytes(word),
      Self::Big => u32::from_be_bytes(word),
    }
  }
}

struct Format {
  rate: u32,
  channels: u16,
  bits: u16,
  order: Endian,
  frames: Option<usize>,
}

impl Format {
  fn wave(chunk: &[u8]) -> Result<Self, String> {
    let order = Endian::Little;
    if chunk.len() < 16 {
      return Err("Short WAVE format description".into());
    }
    let channels = order.word(&chunk[2..]);
    let bits = order.word(&chunk[14..]);
    let mut codec = order.word(chunk);
    if codec == 65534 {
      let signature = [0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113];
      if chunk.len() < 40 || chunk[26..40] != signature {
        return Err("Unknown extensible WAVE format".into());
      }
      let valid = order.word(&chunk[18..]);
      if valid != 0 && valid != bits {
        return Err("Unsupported WAVE sample precision".into());
      }
      codec = order.word(&chunk[24..]);
    }
    if !matches!((codec, bits), (1, 16 | 24) | (3, 32))
      || !(1..=2).contains(&channels)
      || order.word(&chunk[12..]) != channels * (bits / 8)
    {
      return Err("Invalid WAVE sample layout".into());
    }
    Ok(Self {
      rate: order.integer(&chunk[4..]),
      channels,
      bits,
      order,
      frames: None,
    })
  }

  fn aiff(chunk: &[u8], compressed: bool) -> Result<Self, String> {
    if chunk.len() < 18 {
      return Err("Short AIFF format description".into());
    }
    let big = Endian::Big;
    let channels = big.word(chunk);
    let bits = big.word(&chunk[6..]);
    let exponent = big.word(&chunk[8..]);
    if exponent >= 32767 || !(1..=2).contains(&channels) || !matches!(bits, 16 | 24) {
      return Err("Invalid AIFF sample layout".into());
    }
    let shift = i32::from(exponent) - 16414;
    let rate = f64::from(big.integer(&chunk[10..])) * 2f64.powi(shift)
      + f64::from(big.integer(&chunk[14..])) * 2f64.powi(shift - 32);
    let order = if compressed && chunk.len() >= 22 {
      match &chunk[18..22] {
        b"sowt" => Endian::Little,
        b"in24" if bits == 24 => big,
        b"twos" | b"NONE" => big,
        _ => return Err("Unsupported AIFC compression".into()),
      }
    } else {
      big
    };
    Ok(Self {
      rate: rate as u32,
      bits,
      channels,
      order,
      frames: Some(big.integer(&chunk[2..]) as usize),
    })
  }

  fn sample(&self, data: &[u8]) -> f32 {
    match self.bits {
      16 => (self.order.word(data) as i16) as f32 / 32768.0,
      24 => {
        let [lo, mid, hi] = match self.order {
          Endian::Little => [data[0], data[1], data[2]],
          Endian::Big => [data[2], data[1], data[0]],
        };
        (i32::from_le_bytes([0, lo, mid, hi]) >> 8) as f32 / 8388608.0
      }
      _ => f32::from_bits(self.order.integer(data)),
    }
  }

  fn read_frames(&self, data: &[u8]) -> Result<StructureAudio, String> {
    let width = (self.bits / 8) as usize;
    let stride = width * self.channels as usize;
    if self.frames.is_none() && data.len() % stride != 0 {
      return Err("Partial WAVE frame".into());
    }
    let available = data.len() / stride;
    let count = self
      .frames
      .filter(|&n| n != 0 && n <= available)
      .unwrap_or(available);
    if count == 0 {
      return Err("Empty audio data".into());
    }
    let mut frames = AudioFrames::new(self.rate, self.channels, self.bits)?;
    let right = (self.channels as usize - 1) * width;
    frames.append(
      data
        .chunks_exact(stride)
        .take(count)
        .map(|frame| [self.sample(frame), self.sample(&frame[right..])]),
    )?;
    frames.finish(None)
  }
}

pub fn decode(bytes: &[u8]) -> Result<StructureAudio, String> {
  if bytes.len() < 12 {
    return Err("Short audio file header".into());
  }
  let order = match (&bytes[..4], &bytes[8..12]) {
    (b"RIFF", b"WAVE") => Endian::Little,
    (b"FORM", b"AIFF" | b"AIFC") => Endian::Big,
    _ => return Err("Unknown chunked audio format".into()),
  };
  let declared = order.integer(&bytes[4..]) as usize + 8;
  if order == Endian::Big && declared > bytes.len() {
    return Err("Truncated AIFF container".into());
  }
  let limit = if order == Endian::Little {
    declared.min(bytes.len())
  } else {
    bytes.len()
  };
  let mut at = 12;
  let mut format: Option<Format> = None;
  while at + 8 <= limit {
    if order == Endian::Big && bytes[at] == 0 {
      at += 1;
      continue;
    }
    let tag = &bytes[at..at + 4];
    let size = order.integer(&bytes[at + 4..]) as usize;
    at += 8;
    let chunk = bytes.get(at..at + size).ok_or("Truncated audio chunk")?;
    match (order, tag) {
      (Endian::Little, b"fmt ") => {
        if format.is_some() {
          return Err("Duplicate WAVE format".into());
        }
        format = Some(Format::wave(chunk)?);
      }
      (Endian::Big, b"COMM") => format = Some(Format::aiff(chunk, &bytes[8..12] == b"AIFC")?),
      (Endian::Little, b"data") => return format.ok_or("Missing WAVE format")?.read_frames(chunk),
      (Endian::Big, b"SSND") if format.is_some() => {
        if size < 8 {
          return Err("Short AIFF sound header".into());
        }
        let data = chunk
          .get(8 + order.integer(chunk) as usize..)
          .ok_or("Invalid AIFF sound offset")?;
        return format.ok_or("Missing AIFF format")?.read_frames(data);
      }
      _ => {}
    }
    at += size + if order == Endian::Little { size % 2 } else { 0 };
  }
  Err("Missing audio data chunk".into())
}
