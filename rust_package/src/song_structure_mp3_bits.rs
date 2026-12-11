use crate::song_structure_mp3_frames::Header;
use crate::song_structure_mp3_tables::Tables;

pub(super) struct Bits<'a> {
  data: &'a [u8],
  pub position: usize,
  pub end: usize,
}
impl<'a> Bits<'a> {
  pub fn new(data: &'a [u8], start: usize, length: usize) -> Result<Self, &'static str> {
    let end = start
      .checked_add(length)
      .ok_or("MPEG bit extent overflow")?;
    if end > data.len() * 8 {
      return Err("Truncated MPEG bitstream");
    }
    Ok(Self {
      data,
      position: start,
      end,
    })
  }
  pub fn read(&mut self, mut width: usize) -> Result<usize, &'static str> {
    if self.position + width > self.end {
      return Err("Truncated MPEG codeword");
    }
    let mut v = 0;
    while width > 0 {
      let free = 8 - (self.position % 8);
      let n = width.min(free);
      let byte = usize::from(self.data[self.position / 8]);
      v = (v << n) | ((byte >> (free - n)) & ((1 << n) - 1));
      self.position += n;
      width -= n;
    }
    Ok(v)
  }
  pub fn symbol(&mut self, tree: &[i32]) -> Result<usize, &'static str> {
    let mut node = 0;
    loop {
      let branch = *tree.get(node).ok_or("Invalid MPEG Huffman tree")?;
      if branch >= 0 {
        return Ok(branch as usize);
      }
      node += 1 + self.read(1)? * branch.unsigned_abs() as usize;
    }
  }
}

#[derive(Default, Clone, Copy)]
pub(super) struct Granule {
  pub length: usize,
  pub big: usize,
  pub gain: usize,
  pub compress: usize,
  pub block: usize,
  pub mixed: bool,
  pub books: [usize; 3],
  pub regions: [usize; 2],
  pub sub_gain: [usize; 3],
  pub emphasize: usize,
  pub shift: usize,
  pub quad: usize,
  reuse: usize,
}
pub(super) struct SideInfo {
  pub preceding: usize,
  pub granules: Vec<[Granule; 2]>,
  pub payload_offset: usize,
}

impl SideInfo {
  pub fn parse(frame: &[u8], h: Header) -> Result<Self, &'static str> {
    let payload_offset = h.payload_prefix + h.side_bytes;
    let mut bits = Bits::new(frame, h.payload_prefix * 8, h.side_bytes * 8)?;
    let preceding = bits.read(if h.low_rate { 8 } else { 9 })?;
    bits.read(if h.low_rate {
      h.channels
    } else if h.channels == 1 {
      5
    } else {
      3
    })?;
    let mut reuse = [0; 2];
    if !h.low_rate {
      for mask in &mut reuse[..h.channels] {
        *mask = bits.read(4)?;
      }
    }
    let mut granules = Vec::with_capacity(2);
    for g in 0..if h.low_rate { 1 } else { 2 } {
      let mut pair = [Granule::default(); 2];
      for (ch, row) in pair[..h.channels].iter_mut().enumerate() {
        row.reuse = if g > 0 { reuse[ch] } else { 0 };
        row.length = bits.read(12)?;
        row.big = bits.read(9)?.min(288);
        row.gain = bits.read(8)?;
        row.compress = bits.read(if h.low_rate { 9 } else { 4 })?;
        if bits.read(1)? != 0 {
          row.block = bits.read(2)?;
          row.mixed = bits.read(1)? != 0;
          if row.block == 0 || (row.mixed && row.block != 2) {
            return Err("Invalid MPEG switched block");
          }
          for book in &mut row.books[..2] {
            *book = bits.read(5)?;
          }
          for gain in &mut row.sub_gain {
            *gain = bits.read(3)?;
          }
        } else {
          for book in &mut row.books {
            *book = bits.read(5)?;
          }
          row.regions = [bits.read(4)?, bits.read(3)?];
        }
        if !h.low_rate {
          row.emphasize = bits.read(1)?;
        }
        row.shift = 1 + bits.read(1)?;
        row.quad = bits.read(1)?;
      }
      granules.push(pair);
    }
    Ok(Self {
      preceding,
      granules,
      payload_offset,
    })
  }
}

const SCALE_GROUPS: [[[usize; 4]; 6]; 3] = [
  [
    [6, 5, 5, 5],
    [6, 5, 7, 3],
    [11, 10, 0, 0],
    [7, 7, 7, 0],
    [6, 6, 6, 3],
    [8, 8, 5, 0],
  ],
  [
    [9, 9, 9, 9],
    [9, 9, 12, 6],
    [18, 18, 0, 0],
    [12, 12, 12, 0],
    [12, 9, 9, 6],
    [15, 12, 9, 0],
  ],
  [
    [6, 9, 9, 9],
    [6, 9, 12, 6],
    [15, 18, 0, 0],
    [6, 15, 12, 0],
    [6, 12, 9, 6],
    [6, 18, 9, 0],
  ],
];
impl Granule {
  pub fn scales(
    &mut self,
    bits: &mut Bits,
    previous: [usize; 39],
    tables: &Tables,
    low_rate: bool,
    intensity: bool,
  ) -> Result<[usize; 39], &'static str> {
    let mut out = [0; 39];
    let mut offset = 0;
    if low_rate {
      let word = if intensity {
        tables.intensity_scales[self.compress / 2]
      } else {
        tables.scales[self.compress]
      };
      let shape = if self.block == 2 {
        1 + usize::from(self.mixed)
      } else {
        0
      };
      self.emphasize = (word >> 15) & 1;
      for (group, &count) in SCALE_GROUPS[shape][(word >> 12) & 7].iter().enumerate() {
        for value in &mut out[offset..offset + count] {
          *value = bits.read((word >> (3 * group)) & 7)?;
        }
        offset += count;
      }
    } else {
      const WIDTHS: [(usize, usize); 16] = [
        (0, 0),
        (0, 1),
        (0, 2),
        (0, 3),
        (3, 0),
        (1, 1),
        (1, 2),
        (1, 3),
        (2, 1),
        (2, 2),
        (2, 3),
        (3, 1),
        (3, 2),
        (3, 3),
        (4, 2),
        (4, 3),
      ];
      let (low, high) = WIDTHS[self.compress];
      let groups = if self.block == 2 {
        [
          (18 - usize::from(self.mixed), low),
          (18, high),
          (0, 0),
          (0, 0),
        ]
      } else {
        [(6, low), (5, low), (5, high), (5, high)]
      };
      if self.block != 2 {
        out = previous;
        out[21] = 0;
      }
      for (i, (count, width)) in groups.into_iter().enumerate() {
        if self.block == 2 || self.reuse & (8 >> i) == 0 {
          for v in &mut out[offset..offset + count] {
            *v = bits.read(width)?;
          }
        }
        offset += count;
      }
    }
    Ok(out)
  }
}
