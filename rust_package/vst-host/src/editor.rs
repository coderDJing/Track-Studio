//! Isolated native editor. All IPlugView and controller calls stay on the UI thread.
use super::{header, Plugin, Request, Result};
use serde_json::json;
use std::{
  collections::HashSet,
  io::{self, BufRead, Write},
};
use vst3_host::{ParameterEditKind, WindowHandle};
use winit::{
  application::ApplicationHandler,
  dpi::{LogicalSize, PhysicalSize, Size},
  event::WindowEvent,
  event_loop::{ActiveEventLoop, EventLoop},
  raw_window_handle::{HasWindowHandle, RawWindowHandle},
  window::{Window, WindowId},
};

pub enum Command {
  Sync(Vec<(u32, f64)>, bool, bool),
  Quit,
}
// Each helper owns just one editor, with its event loop on this thread.
thread_local! {
  static RECORD_KEY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
pub fn event_loop() -> Result<EventLoop<Command>> {
  let mut builder = EventLoop::<Command>::with_user_event();
  #[cfg(target_os = "windows")]
  {
    use windows_sys::Win32::UI::{
      Input::KeyboardAndMouse::{
        GetKeyState, VK_CONTROL, VK_F9, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
      },
      WindowsAndMessaging::{MSG, WM_KEYDOWN},
    };
    use winit::platform::windows::EventLoopBuilderExtWindows;
    // Child HWNDs handle keyboard input themselves. Inspect only this helper's
    // own dispatch queue, before the plug-in receives the message.
    builder.with_msg_hook(|ptr| {
      // SAFETY: winit provides a valid MSG for the duration of this callback.
      let msg = unsafe { &*ptr.cast::<MSG>() };
      if msg.message != WM_KEYDOWN
        || msg.wParam != VK_F9 as usize
        || [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN]
          .iter()
          .any(|&key| unsafe { GetKeyState(key as i32) } < 0)
      {
        return false;
      }
      if msg.lParam & (1 << 30) == 0 {
        RECORD_KEY.set(true);
      }
      true
    });
  }
  Ok(builder.build()?)
}

struct Editor {
  plugin: Plugin,
  #[cfg(target_os = "windows")]
  owner: Option<isize>,
  window: Option<Window>,
  writable: HashSet<u32>,
  dragging: HashSet<u32>,
  closed: bool,
  recording: bool,
  dirty: bool,
  error: Option<String>,
}

fn client_size((w, h): (i32, i32)) -> Size {
  let (w, h) = (w.clamp(1, 16384) as u32, h.clamp(1, 16384) as u32);
  if cfg!(target_os = "macos") {
    LogicalSize::new(w, h).into()
  } else {
    PhysicalSize::new(w, h).into()
  }
}
impl Editor {
  fn title(&self) -> String {
    let status = if self.recording { "● REC · " } else { "" };
    format!("{}{} · Track Studio · F9", status, self.plugin.info().name)
  }

  fn open(&mut self, events: &ActiveEventLoop) -> Result<()> {
    let size = self.plugin.get_editor_size()?;
    let attrs = Window::default_attributes()
      .with_title(self.title())
      .with_inner_size(client_size(size))
      .with_resizable(false)
      .with_visible(false);
    #[cfg(target_os = "windows")]
    let attrs = if let Some(owner) = self.owner {
      use winit::platform::windows::WindowAttributesExtWindows;
      attrs.with_owner_window(owner)
    } else {
      attrs
    };
    let window = events.create_window(attrs)?;
    // SAFETY: the owned window is retained until close_editor has detached the view.
    let parent = match window.window_handle()?.as_raw() {
      #[cfg(target_os = "windows")]
      RawWindowHandle::Win32(handle) => unsafe {
        WindowHandle::from_hwnd(handle.hwnd.get() as *mut _)
      },
      #[cfg(target_os = "macos")]
      RawWindowHandle::AppKit(handle) => unsafe {
        WindowHandle::from_nsview(handle.ns_view.as_ptr())
      },
      _ => return Err("unsupported native window".into()),
    };
    self.window = Some(window);
    self.plugin.open_editor(parent)?;
    let window = self.window.as_ref().unwrap();
    #[cfg(target_os = "windows")]
    let _ = self
      .plugin
      .set_editor_scale_factor(window.scale_factor() as f32);
    if let Some(actual) = self.plugin.attached_editor_size()? {
      let _ = window.request_inner_size(client_size(actual));
    }
    window.set_resizable(self.plugin.attached_editor_can_resize() == Some(true));
    window.set_visible(true);
    window.focus_window();
    header(json!({"open":true}))
  }

  fn detach(&mut self) {
    if self.plugin.is_editor_open() {
      let _ = self.plugin.close_editor();
    }
    self.window.take();
  }

  fn sync(&mut self, values: Vec<(u32, f64)>, recording: bool, capture: bool) -> Result<()> {
    if recording != self.recording {
      self.recording = recording;
      if let Some(window) = &self.window {
        window.set_title(&self.title());
      }
    }
    let flags = self.plugin.service_host_requests()?;
    let notified = self
      .plugin
      .control_link()
      .is_some_and(|link| link.take_dirty());
    let notifications = self.plugin.take_host_notifications();
    self.dirty |= capture
      || notified
      || flags.param_values_changed()
      || notifications
        .iter()
        .any(|n| matches!(n, vst3_host::HostNotification::DirtyChanged(true)));
    let mut changed = HashSet::new();
    let edits = self
      .plugin
      .take_parameter_edits()
      .into_iter()
      .filter(|e| self.writable.contains(&e.id))
      .collect::<Vec<_>>();
    for edit in &edits {
      changed.insert(edit.id);
      match edit.kind {
        ParameterEditKind::BeginGesture => {
          self.dragging.insert(edit.id);
        }
        ParameterEditKind::EndGesture => {
          self.dragging.remove(&edit.id);
        }
        ParameterEditKind::ValueChange => {}
      }
    }
    if !self.closed {
      for (id, value) in values {
        if self.writable.contains(&id) && !changed.contains(&id) && !self.dragging.contains(&id) {
          self.plugin.set_parameter(id, value)?;
        }
      }
      if let (Some(window), Some(size)) = (&self.window, self.plugin.take_editor_resize_request()) {
        let _ = window.request_inner_size(client_size(size));
      }
    }
    let mut response =
      json!({"edits":edits,"closed":self.closed,"record": RECORD_KEY.replace(false)});
    // Save only at gesture boundaries, never per automation frame. A plug-in
    // that cannot supply state must still be usable through public parameters.
    if self.dirty && (self.closed || self.dragging.is_empty()) {
      self.dirty = false;
      match self.plugin.save_state() {
        Ok(state) if !state.is_empty() && state.len() <= super::MAX_STATE => {
          response["stateBytes"] = json!(state.len());
          response["parameters"] = json!(super::parameters(&self.plugin)?);
          header(response)?;
          let mut out = io::stdout().lock();
          out.write_all(&state)?;
          out.flush()?;
          return Ok(());
        }
        _ => response["stateFailed"] = json!(true),
      }
    }
    header(response)
  }
}

impl ApplicationHandler<Command> for Editor {
  fn resumed(&mut self, events: &ActiveEventLoop) {
    if self.window.is_none() && !self.closed {
      if let Err(e) = self.open(events) {
        self.error = Some(e.to_string());
        events.exit();
      }
    }
  }
  fn window_event(&mut self, _events: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
    let Some(window) = self.window.as_ref() else {
      return;
    };
    match event {
      #[cfg(target_os = "macos")]
      WindowEvent::KeyboardInput { event, .. }
        if event.state.is_pressed()
          && !event.repeat
          && event.logical_key == winit::keyboard::Key::Named(winit::keyboard::NamedKey::F9) =>
      {
        RECORD_KEY.set(true);
      }
      WindowEvent::CloseRequested => {
        self.closed = true;
        window.set_visible(false);
      }
      WindowEvent::Resized(size)
        if size.width > 0
          && size.height > 0
          && self.plugin.attached_editor_can_resize() == Some(true) =>
      {
        let size = if cfg!(target_os = "macos") {
          size
            .to_logical::<f64>(window.scale_factor())
            .to_physical::<u32>(1.)
        } else {
          size
        };
        let requested = (size.width as i32, size.height as i32);
        if self.plugin.attached_editor_size().ok().flatten() != Some(requested) {
          if let Ok(actual) = self.plugin.resize_editor(requested.0, requested.1) {
            if actual != requested {
              let _ = window.request_inner_size(client_size(actual));
            }
          }
        }
      }
      #[cfg(target_os = "windows")]
      WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
        let _ = self.plugin.set_editor_scale_factor(scale_factor as f32);
      }
      _ => {}
    }
  }
  fn user_event(&mut self, events: &ActiveEventLoop, cmd: Command) {
    match cmd {
      Command::Sync(values, recording, capture) => {
        if let Err(e) = self.sync(values, recording, capture) {
          self.error = Some(e.to_string());
          events.exit();
        }
        if self.closed {
          events.exit();
        }
      }
      Command::Quit => events.exit(),
    }
  }
  fn exiting(&mut self, _: &ActiveEventLoop) {
    self.detach();
  }
}
impl Drop for Editor {
  fn drop(&mut self) {
    self.detach();
  }
}

pub fn run(events: EventLoop<Command>, mut plugin: Plugin, request: Request) -> Result<()> {
  if !plugin.has_editor() {
    return Err("VST3 has no native editor".into());
  }
  let writable: HashSet<_> = plugin
    .get_parameters()?
    .into_iter()
    .filter(|p| !p.is_bypass && !p.is_read_only)
    .map(|p| p.id)
    .collect();
  for lane in request.lanes {
    if writable.contains(&lane.id) {
      if let Some(point) = lane.points.first() {
        plugin.set_parameter(lane.id, point[1])?;
      }
    }
  }
  // Initial restore and host writes are not user edits.
  plugin.service_host_requests()?;
  plugin.take_host_notifications();
  if let Some(link) = plugin.control_link() {
    link.take_dirty();
  }
  let mut editor = Editor {
    plugin,
    #[cfg(target_os = "windows")]
    owner: request.owner,
    window: None,
    writable,
    dragging: HashSet::new(),
    closed: false,
    recording: false,
    dirty: false,
    error: None,
  };
  let proxy = events.create_proxy();
  std::thread::spawn(move || {
    for line in io::stdin()
      .lock()
      .lines()
      .map_while(std::result::Result::ok)
    {
      let Ok((values, recording, capture)) =
        serde_json::from_str::<(Vec<(u32, f64)>, bool, bool)>(&line)
      else {
        break;
      };
      if values.len() > 512
        || proxy
          .send_event(Command::Sync(values, recording, capture))
          .is_err()
      {
        break;
      }
    }
    let _ = proxy.send_event(Command::Quit);
  });
  events.run_app(&mut editor)?;
  if let Some(err) = editor.error.take() {
    return Err(err.into());
  }
  Ok(())
}
