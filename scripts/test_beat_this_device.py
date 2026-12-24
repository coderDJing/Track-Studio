"""Run with python -m unittest discover -s scripts -p test_beat_this_device.py."""

import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from beat_this_device import make_device_sampler, read_device_memory


class BeatThisDeviceTests(unittest.TestCase):
    @patch("beat_this_device.sys.platform", "win32")
    @patch("beat_this_device._windows_cuda_memory", side_effect=[(512, 2048), (256, 2048)])
    def test_model_identity_is_stable_but_memory_is_live(self, memory: Mock) -> None:
        name = Mock(return_value="NVIDIA GeForce RTX 3070")
        sample = make_device_sampler("cuda:1", SimpleNamespace(cuda=SimpleNamespace(get_device_name=name)))
        self.assertEqual(sample(), {
            "device": "cuda", "name": "NVIDIA GeForce RTX 3070", "freeBytes": 512, "totalBytes": 2048
        })
        self.assertEqual(sample()["freeBytes"], 256)
        name.assert_called_once_with("cuda:1")
        memory.assert_called_with(1)

    def test_cpu_does_not_query_gpu_name(self) -> None:
        name = Mock()
        sample = make_device_sampler("cpu", SimpleNamespace(cuda=SimpleNamespace(get_device_name=name)))
        self.assertEqual(sample(), {"device": "cpu"})
        name.assert_not_called()

    @patch("beat_this_device.sys.platform", "win32")
    @patch("beat_this_device._windows_cuda_memory", return_value=(512, 2048))
    def test_windows_uses_device_wide_counters_for_the_selected_gpu(self, memory: Mock) -> None:
        torch = SimpleNamespace(cuda=SimpleNamespace(current_device=lambda: 3))
        self.assertEqual(read_device_memory("cuda", torch)["freeBytes"], 512)
        memory.assert_called_once_with(3)
        read_device_memory("cuda:1", torch)
        memory.assert_called_with(1)
        memory.side_effect = OSError
        self.assertEqual(read_device_memory("cuda", torch), {"device": "cuda"})

    @patch("beat_this_device.sys.platform", "darwin")
    def test_default_and_indexed_device(self) -> None:
        for device in ("cuda", "cuda:1", "xpu", "xpu:2"):
            with self.subTest(device=device):
                backend = device.split(":")[0]
                info = Mock(return_value=(512, 2048))
                torch = SimpleNamespace(**{backend: SimpleNamespace(mem_get_info=info)})
                self.assertEqual(
                    read_device_memory(device, torch),
                    {"device": backend, "freeBytes": 512, "totalBytes": 2048},
                )
                if ":" in device:
                    info.assert_called_once_with(device)
                else:
                    info.assert_called_once_with()

    def test_unified_memory_uses_remaining_working_set(self) -> None:
        mps = SimpleNamespace(recommended_max_memory=lambda: 150, driver_allocated_memory=lambda: 200)
        self.assertEqual(
            read_device_memory("mps", SimpleNamespace(mps=mps)),
            {"device": "mps", "freeBytes": 0, "totalBytes": 150},
        )

    def test_missing_counters_do_not_break_analysis_or_probe_other_backends(self) -> None:
        torch = SimpleNamespace(cuda=SimpleNamespace(mem_get_info=Mock(side_effect=RuntimeError)))
        self.assertEqual(read_device_memory("cpu", torch), {"device": "cpu"})
        self.assertEqual(read_device_memory("privateuseone:1", torch), {"device": "directml"})
        self.assertEqual(read_device_memory("xpu", torch), {"device": "xpu"})
        torch.cuda.mem_get_info.assert_not_called()
        self.assertEqual(read_device_memory("cuda", torch), {"device": "cuda"})
