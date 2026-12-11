use std::{array, sync::OnceLock};

/// One run of coefficient pairs sharing a scale factor.
#[derive(Clone, Copy)]
pub(super) struct BandRun {
  pub pairs: usize,
  pub line: usize,
  pub window: usize,
  pub band: usize,
}

pub(super) struct ScaleBands {
  pub long_start: [usize; 23],
  pub long_width: [usize; 22],
  pub short_start: [usize; 14],
  pub short_width: [usize; 13],
}
pub(super) struct Tables {
  pub gain: Vec<f32>,
  pub magnitude: Vec<f32>,
  pub alias: [f32; 16],
  pub overlap: [f32; 288],
  pub synthesis: [f32; 544],
  pub emphasis: [[usize; 22]; 2],
  pub long: [[BandRun; 22]; 9],
  pub short: [[BandRun; 39]; 9],
  pub mixed: [[BandRun; 38]; 9],
  pub long_limit: [[usize; 23]; 9],
  pub short_limit: [[usize; 13]; 9],
  pub bands: [ScaleBands; 9],
  pub stereo: [[[[f32; 16]; 2]; 3]; 2],
  pub scales: [usize; 512],
  pub intensity_scales: [usize; 256],
  pub escape: [usize; 32],
  pub pairs: [Vec<i32>; 32],
  pub quads: [Vec<i32>; 2],
}
struct Reader<'a>(&'a [u8]);
impl Reader<'_> {
  fn next<const N: usize>(&mut self) -> [u8; N] {
    let (head, tail) = self.0.split_at(N);
    self.0 = tail;
    head.try_into().unwrap()
  }
  fn index(&mut self) -> usize {
    u32::from_le_bytes(self.next()) as usize
  }
  fn indices<const N: usize>(&mut self) -> [usize; N] {
    array::from_fn(|_| self.index())
  }
  fn float(&mut self) -> f32 {
    f32::from_le_bytes(self.next())
  }
  fn floats<const N: usize>(&mut self) -> [f32; N] {
    array::from_fn(|_| self.float())
  }
  fn run(&mut self) -> BandRun {
    let [pairs, line, window, band] = self.indices();
    BandRun {
      pairs,
      line,
      window,
      band,
    }
  }
  fn trees<const N: usize>(&mut self) -> [Vec<i32>; N] {
    let offsets: Vec<_> = (0..=N).map(|_| self.index()).collect();
    let len = self.index();
    let packed: Vec<_> = (0..len).map(|_| i32::from_le_bytes(self.next())).collect();
    array::from_fn(|i| packed[offsets[i]..offsets[i + 1]].to_vec())
  }
}

pub(super) fn tables() -> &'static Tables {
  static TABLES: OnceLock<Tables> = OnceLock::new();
  TABLES.get_or_init(|| {
    let bytes = include_bytes!("song_structure_mp3_tables.bin");
    let mut r = Reader(&bytes[8..]);
    let gain = (0..452).map(|_| r.float()).collect();
    let magnitude = (0..8207).map(|_| r.float()).collect();
    let alias = r.floats();
    let overlap = r.floats();
    let synthesis = r.floats();
    let emphasis = array::from_fn(|_| r.indices());
    let long = array::from_fn(|_| {
      let mut start = 0;
      array::from_fn(|_| {
        let [pairs, band] = r.indices();
        let line = start;
        start += pairs * 2;
        BandRun {
          pairs,
          line,
          band,
          window: 3,
        }
      })
    });
    let short = array::from_fn(|_| array::from_fn(|_| r.run()));
    let mixed = array::from_fn(|_| array::from_fn(|_| r.run()));
    let long_limit = array::from_fn(|_| r.indices());
    let short_limit = array::from_fn(|_| r.indices());
    let bands = array::from_fn(|_| ScaleBands {
      long_start: array::from_fn(|_| u16::from_le_bytes(r.next()) as usize),
      long_width: r.next::<22>().map(usize::from),
      short_start: array::from_fn(|_| u16::from_le_bytes(r.next()) as usize),
      short_width: r.next::<13>().map(usize::from),
    });
    let mut stereo = [[[[0.0; 16]; 2]; 3]; 2];
    for matrix in &mut stereo {
      for channel in &mut matrix[0] {
        *channel = r.floats();
      }
    }
    for matrix in &mut stereo {
      for ch in 0..2 {
        for curve in &mut matrix[1..] {
          curve[ch] = r.floats();
        }
      }
    }
    let scales = r.indices();
    let intensity_scales = r.indices();
    let escape = r.indices();
    let pairs = r.trees();
    let quads = r.trees();
    assert!(r.0.is_empty());
    Tables {
      gain,
      magnitude,
      alias,
      overlap,
      synthesis,
      emphasis,
      long,
      short,
      mixed,
      long_limit,
      short_limit,
      bands,
      stereo,
      scales,
      intensity_scales,
      escape,
      pairs,
      quads,
    }
  })
}
