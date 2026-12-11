use crate::song_structure_mp3_bits::{Bits, Granule};
use crate::song_structure_mp3_frames::Header;
use crate::song_structure_mp3_tables::{BandRun, Tables};

#[derive(Default)]
pub(super) struct BandExtent {
  pub subbands: usize,
  pub used: [usize; 4],
}

struct PairWriter<'a> {
  runs: &'a [BandRun],
  scales: &'a [usize; 39],
  row: &'a Granule,
  tables: &'a Tables,
  spectrum: &'a mut [f32; 576],
  base_gain: usize,
  group: usize,
  run: BandRun,
  remaining: usize,
  cursor: usize,
  stride: usize,
  factor: f32,
  used: [usize; 4],
}
impl PairWriter<'_> {
  fn begin_pair(&mut self) -> Result<(), &'static str> {
    if self.remaining == 0 {
      self.run = *self
        .runs
        .get(self.group)
        .ok_or("MPEG spectral band overflow")?;
      self.remaining = self.run.pairs;
      if self.remaining == 0 {
        return Err("Empty MPEG spectral band");
      }
      self.cursor = self.run.line;
      self.stride = if self.run.window == 3 { 1 } else { 3 };
      let emphasis = if self.row.block != 2 {
        self.tables.emphasis[self.row.emphasize][self.group]
      } else {
        0
      };
      let gain = if self.run.window < 3 {
        8 * self.row.sub_gain[self.run.window]
      } else {
        0
      };
      let scale = self.base_gain + gain + ((self.scales[self.group] + emphasis) << self.row.shift);
      self.factor = *self
        .tables
        .gain
        .get(scale)
        .ok_or("MPEG scale factor out of range")?;
      self.group += 1;
    }
    self.remaining -= 1;
    Ok(())
  }
  fn mark(&mut self) {
    self.used[self.run.window] = self.run.band + 1;
  }
  fn write(&mut self, value: f32) {
    self.spectrum[self.cursor] = value * self.factor;
    self.cursor += self.stride;
  }
}

pub(super) fn unpack(
  bits: &mut Bits,
  row: &Granule,
  scale: &[usize; 39],
  h: Header,
  tables: &Tables,
  out: &mut [f32; 576],
) -> Result<BandExtent, &'static str> {
  let rate = h.rate_index + 3 * usize::from(h.low_rate);
  let short = row.block == 2;
  let runs: &[BandRun] = if !short {
    &tables.long[rate]
  } else if row.mixed {
    &tables.mixed[rate]
  } else {
    &tables.short[rate]
  };
  let boundaries = if row.block == 0 {
    let count = row.regions[0] + 1;
    let first = runs[..count].iter().map(|r| r.pairs).sum::<usize>();
    let end = (count + row.regions[1] + 1).min(runs.len());
    [
      first,
      first + runs[count..end].iter().map(|r| r.pairs).sum::<usize>(),
    ]
  } else {
    [if h.low_rate && !short { 27 } else { 18 }, 288]
  };
  let mut writer = PairWriter {
    runs,
    scales: scale,
    row,
    tables,
    spectrum: out,
    base_gain: 255 - row.gain + 2 * usize::from(h.mid_side),
    group: 0,
    run: runs[0],
    remaining: 0,
    cursor: 0,
    stride: 1,
    factor: 0.0,
    used: if row.mixed { [3, 3, 3, 0] } else { [0; 4] },
  };
  for pair in 0..row.big {
    let region = usize::from(pair >= boundaries[0]) + usize::from(pair >= boundaries[1]);
    let book = row.books[region];
    let code = bits.symbol(&tables.pairs[book])?;
    writer.begin_pair()?;
    for mut index in [code >> 4, code & 15] {
      if index == 15 {
        index += bits.read(tables.escape[book])?;
      }
      let mut value = tables.magnitude[index];
      if index != 0 {
        writer.mark();
        if bits.read(1)? != 0 {
          value = -value;
        }
      }
      writer.write(value);
    }
  }
  'quads: for _ in 0..(288 - row.big) / 2 {
    if bits.position >= bits.end {
      break;
    }
    let code = match bits.symbol(&tables.quads[row.quad]) {
      Ok(v) if bits.position < bits.end => v,
      Ok(_) | Err("Truncated MPEG codeword") => break,
      Err(e) => return Err(e),
    };
    for i in 0..4 {
      if i % 2 == 0 {
        writer.begin_pair()?;
      }
      let value = if code & (8 >> i) == 0 {
        0.0
      } else {
        if short {
          writer.mark();
        }
        if bits.position == bits.end {
          break 'quads;
        }
        writer.mark();
        if bits.read(1)? == 0 {
          1.0
        } else {
          -1.0
        }
      };
      writer.write(value);
    }
  }
  let used = writer.used;
  let limit = used[..3].iter().max().copied().unwrap_or(0);
  Ok(BandExtent {
    used,
    subbands: if limit == 0 {
      tables.long_limit[rate][used[3]]
    } else {
      tables.short_limit[rate][limit - 1]
    },
  })
}

pub(super) fn joint_stereo(
  channels: &mut [[f32; 576]; 2],
  extent: &BandExtent,
  limit: usize,
  row: &Granule,
  scale: &[usize; 39],
  h: Header,
  tables: &Tables,
) {
  let [left, right] = channels;
  if h.mid_side {
    for (l, r) in left[..limit * 18].iter_mut().zip(right.iter_mut()) {
      let mid = *l;
      let side = *r;
      *l = mid + side;
      *r = mid - side;
    }
  }
  if !h.intensity {
    return;
  }
  let curve = if h.low_rate {
    1 + (row.compress & 1)
  } else {
    0
  };
  let gains = &tables.stereo[usize::from(h.mid_side)][curve];
  let shape = &tables.bands[h.rate_index + 3 * usize::from(h.low_rate)];
  let mut pan = |start: usize, stride: usize, len: usize, value: usize| {
    if value == 7 || value >= 16 {
      return;
    }
    for i in 0..len {
      let line = start + i * stride;
      let mono = left[line];
      left[line] = mono * gains[0][value];
      right[line] = mono * gains[1][value];
    }
  };
  let long_end = if row.block != 2 {
    22
  } else {
    for window in 0..3 {
      let apply = |band: usize, pan: &mut dyn FnMut(usize, usize, usize, usize)| {
        let index = band.min(11) * 3 + window - usize::from(row.mixed);
        pan(
          shape.short_start[band] + window,
          3,
          shape.short_width[band],
          scale[index],
        );
      };
      for band in extent.used[window]..12 {
        apply(band, &mut pan);
      }
      apply(12, &mut pan);
    }
    if row.mixed && extent.used[..3].iter().all(|v| *v <= 3) {
      8
    } else {
      0
    }
  };
  for band in extent.used[3]..long_end {
    pan(
      shape.long_start[band],
      1,
      shape.long_width[band],
      scale[band.min(20)],
    );
  }
}
