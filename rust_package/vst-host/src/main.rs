//! One VST3 module per process. Neither Electron process loads plugin binaries.
mod editor;
mod tempo;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
  env,
  error::Error,
  io::{self, BufRead, Read, Write},
  path::PathBuf,
};
use vst3_host::{list_plugin_classes, AudioBuffers, Plugin, Vst3Host};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
const BLOCK: usize = 256;
const MAX_STATE: usize = 16 * 1024 * 1024;

#[derive(Deserialize)]
struct Lane {
  id: u32,
  points: Vec<[f64; 2]>,
}

impl Lane {
  fn value(&self, sec: f64) -> f64 {
    let i = self.points.partition_point(|p| p[0] <= sec);
    let left = self.points[i.saturating_sub(1)];
    if i == 0 || i == self.points.len() {
      return left[1];
    }
    let right = self.points[i];
    left[1] + (right[1] - left[1]) * ((sec - left[0]) / (right[0] - left[0]))
  }
}

#[derive(Deserialize)]
struct Request {
  #[cfg(target_os = "windows")]
  owner: Option<isize>,
  rate: u32,
  bpm: f64,
  #[serde(default, rename = "stateBytes")]
  state_bytes: usize,
  lanes: Vec<Lane>,
  tempo: Option<tempo::Tempo>,
  offset: f64,
}

fn header(value: Value) -> Result<()> {
  println!("FRKB_VST3 {}", serde_json::to_string(&value)?);
  io::stdout().flush()?;
  Ok(())
}

fn process(mut plugin: Plugin, request: Request, mut input: impl Read) -> Result<()> {
  let rate = f64::from(request.rate);
  let clock = request.tempo.as_ref().map(tempo::Clock::new);
  let mut bpm = request.bpm;
  plugin.set_tempo(bpm)?;
  plugin.set_playing(true)?;
  let parameters = plugin.get_parameters()?;
  let mut state = Vec::new();
  for lane in &request.lanes {
    let parameter = parameters
      .iter()
      .find(|p| p.id == lane.id && !p.is_read_only)
      .ok_or("parameter not available")?;
    if lane.points.is_empty() || lane.points.windows(2).any(|p| p[0][0] >= p[1][0]) {
      return Err("invalid automation".into());
    }
    state.push((f64::NAN, f64::from(parameter.step_count)));
  }
  plugin.start_processing()?;
  header(json!({"latency":plugin.latency_samples()}))?;
  let mut out = io::stdout().lock();
  let mut controls = std::collections::BTreeMap::<u32, (f64, f64)>::new();
  let mut frames = 0u64;
  let mut audio = AudioBuffers::new(2, 2, BLOCK, rate);
  let mut raw = Vec::new();
  loop {
    let mut size = [0u8; 4];
    input.read_exact(&mut size)?;
    let len = u32::from_le_bytes(size) as usize;
    if len == 0 {
      break;
    }
    if len > 262144 || len % BLOCK != 0 {
      return Err("invalid frame count".into());
    }
    // Live packets carry the current parameter snapshot. On release, restore the
    // original plugin setting for any control no longer present in the snapshot.
    input.read_exact(&mut size)?;
    let count = u32::from_le_bytes(size);
    if count > 512 {
      return Err("too many parameter values".into());
    }
    let mut next = std::collections::BTreeMap::new();
    for _ in 0..count {
      input.read_exact(&mut size)?;
      let id = u32::from_le_bytes(size);
      let mut raw_value = [0u8; 8];
      input.read_exact(&mut raw_value)?;
      let value = f64::from_le_bytes(raw_value);
      if !(0.0..=1.0).contains(&value) {
        return Err("invalid live parameter".into());
      }
      let param = parameters
        .iter()
        .find(|p| p.id == id && !p.is_read_only && !p.is_bypass)
        .ok_or("parameter not available")?;
      let steps = f64::from(param.step_count);
      let normalized = if steps > 0.0 {
        (value * steps).round() / steps
      } else {
        value
      };
      if controls.get(&id).map(|p| p.0) != Some(normalized) {
        plugin.set_parameter(id, normalized)?;
      }
      next.insert(id, (normalized, param.value));
    }
    for (&id, &(_, initial)) in &controls {
      if !next.contains_key(&id) {
        plugin.set_parameter(id, initial)?;
      }
    }
    controls = next;
    raw.resize(len * 8, 0);
    input.read_exact(&mut raw)?;
    for bytes in raw.chunks_exact_mut(BLOCK * 8) {
      if let Some(c) = &clock {
        let (current, position) = c.transport(request.offset + frames as f64 / rate, rate);
        if current != bpm {
          plugin.set_tempo(current)?;
          bpm = current;
        }
        plugin.set_transport_position(position)?;
      }
      for (lane, (last, steps)) in request.lanes.iter().zip(&mut state) {
        let mut value = lane.value(request.offset + frames as f64 / rate);
        if *steps > 0.0 {
          value = (value * *steps).round() / *steps;
        }
        if *last != value {
          plugin.set_parameter(lane.id, value)?;
          *last = value;
        }
      }
      audio.clear();
      for (i, sample) in bytes.chunks_exact(4).enumerate() {
        audio.inputs[i % 2][i / 2] = f32::from_le_bytes(sample.try_into()?);
      }
      plugin.process_audio(&mut audio)?;
      for (i, sample) in bytes.chunks_exact_mut(4).enumerate() {
        let value = audio.outputs[i % 2][i / 2];
        if !value.is_finite() {
          return Err("non-finite plugin output".into());
        }
        sample.copy_from_slice(&value.to_le_bytes());
      }
      frames += BLOCK as u64;
    }
    out.write_all(&raw)?;
    out.flush()?;
  }
  plugin.stop_processing()?;
  Ok(())
}

fn parameters(plugin: &Plugin) -> Result<Vec<Value>> {
  let params: Vec<_> = plugin
    .get_parameters()?
    .into_iter()
    .filter(|p| !p.is_read_only && !p.is_bypass)
    .map(|p| {
      json!({"id":p.id,"name":p.name,"value":p.value,"default":p.default,
                "steps":p.step_count,"unit":p.unit,"automate":p.can_automate})
    })
    .collect();
  Ok(params)
}

fn main() -> Result<()> {
  let mut args = env::args_os().skip(1);
  let mode = args.next().ok_or("mode missing")?;
  let path = PathBuf::from(args.next().ok_or("path missing")?);
  if mode == "scan" {
    let all = list_plugin_classes(&path)?;
    let effects: Vec<_> = all.classes.iter()
            .filter(|c| c.category == "Audio Module Class" && !c.sub_categories.iter().any(|s| s == "Instrument"))
            .map(|c| json!({"uid": c.class_id, "name": c.name, "vendor": if c.vendor.is_empty() { &all.factory.vendor } else { &c.vendor }, "version": c.version}))
            .collect();
    return header(json!(effects));
  }
  let uid = args.next().ok_or("id missing")?;
  let mut input = io::stdin().lock();
  let mut first = String::new();
  input.read_line(&mut first)?;
  let request: Request = serde_json::from_str(&first)?;
  let events = if mode == "editor" {
    Some(editor::event_loop()?)
  } else {
    None
  };
  let mut host = Vst3Host::builder()
    .sample_rate(f64::from(request.rate))
    .block_size(BLOCK)
    .input_channels(2)
    .output_channels(2)
    .build()?;
  let mut plugin = host.load_plugin_class(path, uid.to_str().ok_or("invalid id")?)?;
  if request.state_bytes > MAX_STATE {
    return Err("oversized VST3 state".into());
  }
  if request.state_bytes > 0 {
    let mut bytes = vec![0; request.state_bytes];
    input.read_exact(&mut bytes)?;
    plugin.load_state(&bytes)?;
  }
  let buses = plugin.audio_bus_layout()?;
  if ![&buses.inputs, &buses.outputs]
    .iter()
    .all(|b| b.first().is_some_and(|bus| bus.channel_count == 2))
  {
    return Err("stereo I/O required".into());
  }
  if mode == "inspect" {
    let params = parameters(&plugin)?;
    return header(json!({"parameters":params,"editor":plugin.has_editor()}));
  }
  if let Some(events) = events {
    drop(input);
    return editor::run(events, plugin, request);
  }
  if mode != "render" {
    return Err("invalid mode".into());
  }
  process(plugin, request, input)
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn holds_endpoints_and_interpolates() {
    let lane = Lane {
      id: 0,
      points: vec![[0.2, 0.5], [0.8, 1.0]],
    };
    assert_eq!(lane.value(0.0), 0.5);
    assert_eq!(lane.value(0.5), 0.75);
    assert_eq!(lane.value(1.0), 1.0);
  }
}
