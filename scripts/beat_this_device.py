"""Device selection and memory readings from the active Beat This! runtime."""

import atexit
import ctypes
import sys
from functools import lru_cache
from typing import Any, Callable


def _is_directml_device(device: Any) -> bool:
    normalized = str(device or "").strip().lower()
    return normalized == "directml" or normalized.startswith("privateuseone")


def _resolve_directml_device(device: Any) -> str:
    normalized = str(device or "").strip()
    if not _is_directml_device(normalized):
        return normalized

    try:
        import torch_directml
    except Exception as error:
        raise RuntimeError(f"DirectML device requested but torch_directml is unavailable: {error}") from error

    if normalized.lower() == "directml":
        directml_device = torch_directml.device()
        if not directml_device:
            raise RuntimeError("DirectML device requested but no torch_directml device is available")
        return str(directml_device)
    return normalized


class _NvmlMemory(ctypes.Structure):
    _fields_ = [(name, ctypes.c_ulonglong) for name in ("total", "free", "used")]


@lru_cache(maxsize=1)
def _windows_gpu(ordinal: int) -> tuple[Any, ctypes.c_void_p]:
    # Match by PCI address: CUDA_VISIBLE_DEVICES can change the ordinal order.
    # Only load the driver DLLs installed in System32.
    load_library_search_system32 = 0x800
    cuda = ctypes.WinDLL("nvcuda.dll", winmode=load_library_search_system32)
    nvml = ctypes.WinDLL("nvml.dll", winmode=load_library_search_system32)
    device = ctypes.c_int()
    bus = ctypes.create_string_buffer(32)
    handle = ctypes.c_void_p()
    if cuda.cuDeviceGet(ctypes.byref(device), ordinal) != 0:
        raise RuntimeError("CUDA device unavailable")
    if cuda.cuDeviceGetPCIBusId(bus, len(bus), device) != 0:
        raise RuntimeError("CUDA device PCI address unavailable")
    if nvml.nvmlInit_v2() != 0:
        raise RuntimeError("NVML unavailable")
    try:
        if nvml.nvmlDeviceGetHandleByPciBusId_v2(bus, ctypes.byref(handle)) != 0:
            raise RuntimeError("NVML device unavailable")
    except Exception:
        nvml.nvmlShutdown()
        raise
    atexit.register(nvml.nvmlShutdown)
    return nvml, handle


def _windows_cuda_memory(ordinal: int) -> tuple[int, int]:
    # WDDM's CUDA process budget may ignore VRAM used by other applications.
    nvml, handle = _windows_gpu(ordinal)
    memory = _NvmlMemory()
    if nvml.nvmlDeviceGetMemoryInfo(handle, ctypes.byref(memory)) != 0:
        raise RuntimeError("NVML memory counters unavailable")
    return memory.free, memory.total


def read_device_memory(device: str, torch: Any) -> dict[str, Any]:
    """Never initialise an unrelated GPU or fail an analysis over a missing counter."""
    backend = "directml" if _is_directml_device(device) else device.split(":")[0].lower()
    sample = {"device": backend}
    try:
        if backend == "cuda" and sys.platform == "win32":
            index = int(device.split(":")[1]) if ":" in device else torch.cuda.current_device()
            free, total = _windows_cuda_memory(index)
        elif backend in ("cuda", "xpu"):
            # An unindexed "cuda" is valid for inference, but mem_get_info
            # expects the default device to be selected by omitting the argument.
            get_info = getattr(torch, backend).mem_get_info
            free, total = get_info(device) if ":" in device else get_info()
        elif backend == "mps":
            # Metal reports a recommended working set, shared with system RAM.
            total = torch.mps.recommended_max_memory()
            free = max(0, total - torch.mps.driver_allocated_memory())
        else:
            return sample
        return {**sample, "freeBytes": int(free), "totalBytes": int(total)}
    except Exception:
        return sample


def make_device_sampler(device: Any, torch: Any) -> Callable[[], dict[str, Any]]:
    """Keep the loaded model's identity but refresh memory on each reading."""
    active = str(device)
    name = ""
    if active.startswith(("cuda", "xpu")):
        try:
            backend = getattr(torch, active.split(":")[0])
            name = backend.get_device_name(device) if ":" in active else backend.get_device_name()
        except Exception:
            pass

    def sample() -> dict[str, Any]:
        result = read_device_memory(active, torch)
        if name:
            result["name"] = name
        return result

    return sample
