use super::{engine, horizontal_browse_transport_audio, HorizontalBrowseTransportEngine};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use crossbeam_channel::{bounded, Sender};
use std::sync::OnceLock;
use std::thread;
use std::time::Duration;

static OUTPUT_THREAD: OnceLock<thread::Thread> = OnceLock::new();

fn needs_reopen(kind: cpal::ErrorKind) -> bool {
  !matches!(
    kind,
    cpal::ErrorKind::DeviceChanged | cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied
  )
}

// A separate notification channel for each stream keeps late callbacks from retiring
// its replacement. CPAL stream destruction and device discovery stay off the mixer lock.
fn supervise_output<S>(
  mut open: impl FnMut(Sender<cpal::ErrorKind>) -> Result<S, String>,
  mut retry: impl FnMut(String) -> bool,
) {
  loop {
    let (notify, errors) = bounded(1);
    let failure = match open(notify) {
      Ok(stream) => {
        let failure = errors.recv().map_or_else(
          |_| "output stream closed".to_string(),
          |kind| kind.to_string(),
        );
        drop(stream);
        failure
      }
      Err(error) => error,
    };
    if !retry(failure) {
      return;
    }
  }
}

fn run_output() {
  let mut delay = Duration::from_millis(250);
  supervise_output(HorizontalBrowseTransportEngine::open_output, |failure| {
    {
      let mut transport = engine().lock();
      if !transport.output_interrupted {
        eprintln!("[horizontal-browse-transport] output interrupted: {failure}");
        transport.set_output_interrupted(true);
        delay = Duration::from_millis(250);
      }
    }
    thread::sleep(delay);
    delay = (delay * 2).min(Duration::from_secs(3));
    loop {
      {
        let transport = engine().lock();
        if transport
          .top
          .file_path
          .as_deref()
          .is_some_and(|p| !p.is_empty())
          || transport
            .bottom
            .file_path
            .as_deref()
            .is_some_and(|p| !p.is_empty())
          || transport.recording.snapshot().state != "idle"
        {
          break;
        }
      }
      thread::park();
    }
    true
  });
}

impl HorizontalBrowseTransportEngine {
  pub(super) fn ensure_output_stream(&mut self) -> napi::Result<()> {
    // All callers already hold the engine mutex. A failed thread creation leaves
    // the slot empty so a later transport command can start the worker.
    if let Some(worker) = OUTPUT_THREAD.get() {
      if self.output_interrupted {
        worker.unpark();
      }
      return Ok(());
    }
    let handle = thread::Builder::new()
      .name("dual-deck-output".into())
      .spawn(run_output)
      .map_err(|error| napi::Error::from_reason(format!("start output worker: {error}")))?;
    let _ = OUTPUT_THREAD.set(handle.thread().clone());
    Ok(())
  }

  pub(super) fn set_output_interrupted(&mut self, interrupted: bool) {
    if self.output_interrupted == interrupted {
      return;
    }
    self.output_interrupted = interrupted;
    self.top.output_clock_active = true;
    self.bottom.output_clock_active = true;
    self.mark_state_changed();
  }

  fn open_output(notify: Sender<cpal::ErrorKind>) -> Result<cpal::Stream, String> {
    let device = cpal::default_host()
      .default_output_device()
      .ok_or_else(|| "no default output device".to_string())?;
    let supported = Self::default_output_config_with_retry(&device)
      .map_err(|err| format!("default output config failed: {err}"))?;
    let config: cpal::StreamConfig = supported.into();
    let stream = match supported.sample_format() {
      cpal::SampleFormat::F32 => Self::build_output_stream::<f32>(&device, config, notify),
      cpal::SampleFormat::F64 => Self::build_output_stream::<f64>(&device, config, notify),
      cpal::SampleFormat::I32 => Self::build_output_stream::<i32>(&device, config, notify),
      cpal::SampleFormat::I24 => Self::build_output_stream::<cpal::I24>(&device, config, notify),
      cpal::SampleFormat::I16 => Self::build_output_stream::<i16>(&device, config, notify),
      cpal::SampleFormat::U16 => Self::build_output_stream::<u16>(&device, config, notify),
      other => return Err(format!("unsupported sample format: {other:?}")),
    }
    .map_err(|err| format!("build output stream failed: {err}"))?;
    stream
      .play()
      .map_err(|err| format!("play output stream failed: {err}"))?;
    Ok(stream)
  }

  fn apply_output_format(&mut self, sample_rate: u32, channels: u16) {
    self.output_channels = channels;
    if self.output_sample_rate != sample_rate {
      self.output_sample_rate = sample_rate;
      for deck in [&mut self.top, &mut self.bottom] {
        horizontal_browse_transport_audio::reset_master_tempo_state(deck);
        horizontal_browse_transport_audio::reset_band_filter_state(deck);
      }
    }
  }

  fn build_output_stream<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    notify: Sender<cpal::ErrorKind>,
  ) -> Result<cpal::Stream, cpal::Error>
  where
    T: cpal::SizedSample + cpal::FromSample<f32>,
  {
    let channels = config.channels;
    let sample_rate = config.sample_rate;
    device.build_output_stream(
      config,
      move |data: &mut [T], _| {
        let mut transport = engine().lock();
        transport.apply_output_format(sample_rate, channels);
        transport.render_output_buffer(data, channels as usize);
      },
      move |err| {
        if needs_reopen(err.kind()) {
          let _ = notify.try_send(err.kind());
        }
      },
      None,
    )
  }

  fn default_output_config_with_retry(
    device: &cpal::Device,
  ) -> std::result::Result<cpal::SupportedStreamConfig, cpal::Error> {
    const MAX_BUSY_RETRIES: usize = 10;
    let mut busy_retries = 0;
    loop {
      match device.default_output_config() {
        Ok(config) => return Ok(config),
        Err(err)
          if err.kind() == cpal::ErrorKind::DeviceBusy && busy_retries < MAX_BUSY_RETRIES =>
        {
          busy_retries += 1;
          thread::sleep(Duration::from_millis(100));
        }
        Err(err) => return Err(err),
      }
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use cpal::ErrorKind;
  use std::cell::Cell;

  #[test]
  fn device_loss_and_failed_initialization_can_recover_in_the_same_worker() {
    let attempts = Cell::new(0);
    let mut retired = None;
    let mut failures = Vec::new();
    supervise_output(
      |notify| {
        attempts.set(attempts.get() + 1);
        match attempts.get() {
          1 => Err("unavailable".into()),
          2 => {
            notify.try_send(ErrorKind::DeviceNotAvailable).unwrap();
            retired = Some(notify.clone());
            Ok(notify)
          }
          3 => {
            assert!(retired
              .take()
              .unwrap()
              .try_send(ErrorKind::BackendError)
              .is_err());
            notify.try_send(ErrorKind::StreamInvalidated).unwrap();
            Ok(notify)
          }
          _ => unreachable!(),
        }
      },
      |failure| {
        failures.push(failure);
        attempts.get() < 3
      },
    );
    assert_eq!(failures.len(), 3);
    for kind in [
      ErrorKind::Xrun,
      ErrorKind::DeviceChanged,
      ErrorKind::RealtimeDenied,
    ] {
      assert!(!needs_reopen(kind));
    }
    assert!(needs_reopen(ErrorKind::DeviceNotAvailable));
    assert!(needs_reopen(ErrorKind::StreamInvalidated));
  }
}
