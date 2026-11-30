#[napi(object)]
pub struct WindowsUsbWriteDevice {
  pub eligible: bool,
  pub identity: String,
}

#[napi(object)]
pub struct WindowsRemovableVolume {
  pub drive_type: u32,
  pub is_usb: bool,
  pub volume_name: String,
  pub file_system: String,
  pub size: f64,
  pub free_space: f64,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct NativeRemovableVolume {
  drive_type: u32,
  is_usb: u32,
  total_bytes: u64,
  free_bytes: u64,
  volume_name: [u16; 256],
  file_system: [u16; 64],
}

#[cfg(any(target_os = "windows", test))]
fn valid_root(root: &str) -> bool {
  let bytes = root.as_bytes();
  bytes.len() == 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\'
}

#[cfg(target_os = "windows")]
extern "C" {
  fn frkb_windows_logical_drive_mask(error: *mut u32) -> u32;
  fn frkb_windows_probe_removable_volume(
    root: *const u16,
    volume: *mut NativeRemovableVolume,
    error: *mut u32,
  ) -> i32;
  fn frkb_windows_probe_usb_volume(
    root: *const u16,
    volume_name: *mut u16,
    name_capacity: u32,
    serial: *mut u32,
    error: *mut u32,
  ) -> i32;
  fn frkb_windows_process_running(name: *const u16, error: *mut u32) -> i32;
}

#[cfg(target_os = "windows")]
fn read_wide_string(buffer: &[u16]) -> String {
  let end = buffer
    .iter()
    .position(|value| *value == 0)
    .unwrap_or(buffer.len());
  String::from_utf16_lossy(&buffer[..end])
}

/// Enumerate assigned drive letters without querying the individual volumes.
#[napi]
pub fn list_windows_drive_roots() -> napi::Result<Vec<String>> {
  #[cfg(target_os = "windows")]
  {
    let mut error = 0;
    let mask = unsafe { frkb_windows_logical_drive_mask(&mut error) };
    if mask == 0 {
      return Err(napi::Error::from_reason(format!(
        "Windows drive enumeration failed: Windows error {error}"
      )));
    }
    Ok(
      (0..26)
        .filter(|index| mask & (1 << index) != 0)
        .map(|index| format!("{}:\\", char::from(b'A' + index as u8)))
        .collect(),
    )
  }
  #[cfg(not(target_os = "windows"))]
  Err(napi::Error::from_reason(
    "Windows drive enumeration is unavailable on this platform",
  ))
}

/// Query one assigned volume independently of other drive letters, without write access.
#[napi]
pub async fn probe_windows_removable_volume(
  root: String,
) -> napi::Result<Option<WindowsRemovableVolume>> {
  #[cfg(target_os = "windows")]
  {
    if !valid_root(&root) {
      return Err(napi::Error::from_reason(
        "Volume probe requires a drive root",
      ));
    }
    napi::tokio::task::spawn_blocking(move || {
      let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
      let mut volume = NativeRemovableVolume {
        drive_type: 0,
        is_usb: 0,
        total_bytes: 0,
        free_bytes: 0,
        volume_name: [0; 256],
        file_system: [0; 64],
      };
      let mut error = 0;
      // The drive root is NUL terminated and the two output buffers live through the call.
      let status =
        unsafe { frkb_windows_probe_removable_volume(wide.as_ptr(), &mut volume, &mut error) };
      match status {
        1 => Ok(Some(WindowsRemovableVolume {
          drive_type: volume.drive_type,
          is_usb: volume.is_usb == 1,
          volume_name: read_wide_string(&volume.volume_name),
          file_system: read_wide_string(&volume.file_system),
          size: volume.total_bytes as f64,
          free_space: volume.free_bytes as f64,
        })),
        0 => Ok(None),
        _ => Err(napi::Error::from_reason(format!(
          "Removable volume query failed: Windows error {error}"
        ))),
      }
    })
    .await
    .map_err(|error| napi::Error::from_reason(format!("Volume probe task failed: {error}")))?
  }
  #[cfg(not(target_os = "windows"))]
  {
    let _ = root;
    Err(napi::Error::from_reason(
      "Windows volume probe is unavailable on this platform",
    ))
  }
}

#[cfg(target_os = "windows")]
fn probe(root: String) -> napi::Result<WindowsUsbWriteDevice> {
  if !valid_root(&root) {
    return Err(napi::Error::from_reason(
      "USB write probe requires a drive root",
    ));
  }
  let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
  let mut volume = [0u16; 64];
  let mut serial = 0u32;
  let mut error = 0u32;
  // Every pointer refers to a live, correctly sized buffer; the wrapper only reads the volume.
  let status = unsafe {
    frkb_windows_probe_usb_volume(
      wide.as_ptr(),
      volume.as_mut_ptr(),
      volume.len() as u32,
      &mut serial,
      &mut error,
    )
  };
  if status < 0 {
    return Err(napi::Error::from_reason(format!(
      "USB volume query failed: Windows error {error}"
    )));
  }
  Ok(WindowsUsbWriteDevice {
    eligible: status == 1,
    identity: if status == 1 {
      format!("{}:{serial:08x}", read_wide_string(&volume).to_lowercase())
    } else {
      String::new()
    },
  })
}

/// Fresh Win32 drive/bus and volume identity query; no subprocess and no cached device state.
#[napi]
pub async fn probe_windows_usb_write_root(root: String) -> napi::Result<WindowsUsbWriteDevice> {
  #[cfg(target_os = "windows")]
  {
    napi::tokio::task::spawn_blocking(move || probe(root))
      .await
      .map_err(|error| napi::Error::from_reason(format!("USB probe task failed: {error}")))?
  }
  #[cfg(not(target_os = "windows"))]
  {
    let _ = root;
    Err(napi::Error::from_reason(
      "Windows USB probe is unavailable on this platform",
    ))
  }
}

#[napi]
pub async fn is_windows_process_running(name: String) -> napi::Result<bool> {
  if name.is_empty() || name.contains(['\0', '/', '\\']) {
    return Err(napi::Error::from_reason(
      "Process query requires an executable name",
    ));
  }
  #[cfg(target_os = "windows")]
  {
    napi::tokio::task::spawn_blocking(move || {
      let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
      let mut error = 0u32;
      // UTF-16 input is NUL terminated and remains live for the complete snapshot iteration.
      let status = unsafe { frkb_windows_process_running(wide.as_ptr(), &mut error) };
      if status < 0 {
        Err(napi::Error::from_reason(format!(
          "Process query failed: Windows error {error}"
        )))
      } else {
        Ok(status == 1)
      }
    })
    .await
    .map_err(|error| napi::Error::from_reason(format!("Process probe task failed: {error}")))?
  }
  #[cfg(not(target_os = "windows"))]
  {
    Err(napi::Error::from_reason(
      "Windows process probe is unavailable on this platform",
    ))
  }
}

#[cfg(test)]
mod tests {
  use super::valid_root;

  #[test]
  fn requires_a_complete_local_drive_root() {
    for root in ["D:\\", "z:\\"] {
      assert!(valid_root(root));
    }
    for root in [
      "D:",
      "D:/",
      "D:\\Contents",
      "\\\\server\\share\\",
      "D:\\\0",
      "1:\\",
    ] {
      assert!(!valid_root(root));
    }
  }
}
