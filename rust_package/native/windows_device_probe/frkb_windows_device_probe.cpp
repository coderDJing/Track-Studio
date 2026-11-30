#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <winioctl.h>
#include <tlhelp32.h>
#include <cstddef>
#include <cstdint>
#include <vector>

namespace {
struct ScopedHandle {
  HANDLE value;
  explicit ScopedHandle(HANDLE handle) : value(handle) {}
  ~ScopedHandle() {
    if (value != INVALID_HANDLE_VALUE && value != nullptr) CloseHandle(value);
  }
  ScopedHandle(const ScopedHandle&) = delete;
  ScopedHandle& operator=(const ScopedHandle&) = delete;
};

struct DriveQueryErrorMode {
  DWORD previous = 0;
  bool set;
  DriveQueryErrorMode()
      : set(SetThreadErrorMode(SEM_FAILCRITICALERRORS, &previous) != FALSE) {}
  ~DriveQueryErrorMode() {
    if (set) SetThreadErrorMode(previous, nullptr);
  }
};

int fail(uint32_t* error) {
  *error = GetLastError();
  return -1;
}

bool query_storage_bus(const wchar_t* root, STORAGE_BUS_TYPE* bus, uint32_t* error) {
  wchar_t device[] = L"\\\\.\\X:";
  device[4] = root[0];
  ScopedHandle handle(CreateFileW(device, 0,
    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
    nullptr, OPEN_EXISTING, 0, nullptr));
  if (handle.value == INVALID_HANDLE_VALUE) {
    *error = GetLastError();
    return false;
  }
  STORAGE_PROPERTY_QUERY query{};
  query.PropertyId = StorageDeviceProperty;
  query.QueryType = PropertyStandardQuery;
  STORAGE_DESCRIPTOR_HEADER header{};
  DWORD returned = 0;
  if (!DeviceIoControl(handle.value, IOCTL_STORAGE_QUERY_PROPERTY,
      &query, sizeof(query), &header, sizeof(header), &returned, nullptr)) {
    *error = GetLastError();
    return false;
  }
  if (returned < sizeof(header) || header.Size < sizeof(STORAGE_DEVICE_DESCRIPTOR)
      || header.Size > 1024 * 1024) {
    *error = ERROR_INVALID_DATA;
    return false;
  }
  std::vector<unsigned char> bytes(header.Size);
  if (!DeviceIoControl(handle.value, IOCTL_STORAGE_QUERY_PROPERTY,
      &query, sizeof(query), bytes.data(), header.Size, &returned, nullptr)) {
    *error = GetLastError();
    return false;
  }
  if (returned < offsetof(STORAGE_DEVICE_DESCRIPTOR, BusType) + sizeof(STORAGE_BUS_TYPE)) {
    *error = ERROR_INVALID_DATA;
    return false;
  }
  *bus = reinterpret_cast<const STORAGE_DEVICE_DESCRIPTOR*>(bytes.data())->BusType;
  return true;
}

bool volume_absent(uint32_t error) {
  return error == ERROR_NOT_READY || error == ERROR_NO_MEDIA_IN_DRIVE ||
    error == ERROR_INVALID_DRIVE || error == ERROR_PATH_NOT_FOUND ||
    error == ERROR_FILE_NOT_FOUND || error == ERROR_DEVICE_NOT_CONNECTED;
}
}

struct WindowsRemovableVolume {
  uint32_t drive_type;
  uint32_t is_usb;
  uint64_t total_bytes;
  uint64_t free_bytes;
  wchar_t volume_name[256];
  wchar_t file_system[64];
};

extern "C" uint32_t frkb_windows_logical_drive_mask(uint32_t* error) {
  const DWORD mask = GetLogicalDrives();
  if (mask == 0) *error = GetLastError();
  return mask;
}

// A fixed volume qualifies only when the storage stack identifies a USB bus.
extern "C" int frkb_windows_probe_removable_volume(
    const wchar_t* root, WindowsRemovableVolume* output, uint32_t* error) {
  const DriveQueryErrorMode error_mode;
  const UINT type = GetDriveTypeW(root);
  if (type != DRIVE_REMOVABLE && type != DRIVE_FIXED) return 0;

  STORAGE_BUS_TYPE bus = BusTypeUnknown;
  uint32_t bus_error = 0;
  if (!query_storage_bus(root, &bus, &bus_error) && type == DRIVE_FIXED) {
    if (volume_absent(bus_error)) return 0;
    *error = bus_error;
    return -1;
  }
  if (type == DRIVE_FIXED && bus != BusTypeUsb) return 0;

  if (!GetVolumeInformationW(root, output->volume_name, 256, nullptr, nullptr, nullptr,
      output->file_system, 64)) {
    const DWORD volume_error = GetLastError();
    if (volume_absent(volume_error)) return 0;
    *error = volume_error;
    return -1;
  }

  output->drive_type = type;
  output->is_usb = bus == BusTypeUsb ? 1 : 0;
  ULARGE_INTEGER total{}, free{};
  if (GetDiskFreeSpaceExW(root, nullptr, &total, &free)) {
    output->total_bytes = total.QuadPart;
    output->free_bytes = free.QuadPart;
  }
  return 1;
}

// Only queries the mounted volume and storage descriptor; never requests write access.
extern "C" int frkb_windows_probe_usb_volume(
    const wchar_t* root, wchar_t* volume_name, uint32_t name_capacity,
    uint32_t* serial, uint32_t* error) {
  const UINT type = GetDriveTypeW(root);
  if (type != DRIVE_REMOVABLE && type != DRIVE_FIXED) return 0;
  if (type == DRIVE_FIXED) {
    STORAGE_BUS_TYPE bus = BusTypeUnknown;
    if (!query_storage_bus(root, &bus, error)) return -1;
    if (bus != BusTypeUsb) return 0;
  }
  if (!GetVolumeNameForVolumeMountPointW(root, volume_name, name_capacity)) return fail(error);
  DWORD volume_serial = 0;
  if (!GetVolumeInformationW(root, nullptr, 0, &volume_serial, nullptr, nullptr, nullptr, 0))
    return fail(error);
  *serial = volume_serial;
  return 1;
}

extern "C" int frkb_windows_process_running(const wchar_t* name, uint32_t* error) {
  ScopedHandle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
  if (snapshot.value == INVALID_HANDLE_VALUE) return fail(error);
  PROCESSENTRY32W entry{};
  entry.dwSize = sizeof(entry);
  if (!Process32FirstW(snapshot.value, &entry)) {
    if (GetLastError() == ERROR_NO_MORE_FILES) return 0;
    return fail(error);
  }
  do {
    if (_wcsicmp(entry.szExeFile, name) == 0) return 1;
  } while (Process32NextW(snapshot.value, &entry));
  if (GetLastError() != ERROR_NO_MORE_FILES) return fail(error);
  return 0;
}
