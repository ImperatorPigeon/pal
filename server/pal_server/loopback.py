"""Звук самого компа (то, что слышно в колонках или наушниках) — для записи митингов.

Windows умеет это сам: WASAPI loopback. Обращаемся напрямую через ctypes, без лишних библиотек.
- Пишем с устройства вывода «по умолчанию» и с устройства «для связи» (звонки иногда идут туда).
- Воткнули наушники посреди звонка — устройство сменилось, подхватываем новое на лету.
- Когда комп молчит, Windows не присылает ничего — считаем это тишиной.
Главные часы — микрофон: на каждый его кусок pull(n) отдаёт ровно столько же звука компа.
"""
from __future__ import annotations

import ctypes
import logging
import threading
import time
from ctypes import POINTER, byref, c_longlong, c_ubyte, c_uint32, c_uint64, c_ulong, c_void_p, c_wchar_p

import numpy as np

log = logging.getLogger("pal.loopback")

CLSCTX_ALL = 23
E_RENDER = 0
ROLES = (0, 2)  # eConsole — «по умолчанию», eCommunications — «для связи»
FLAG_LOOPBACK = 0x00020000
FLAG_AUTOCONVERT = 0x80000000  # Windows сама переведёт звук в наш формат
FLAG_SRC_QUALITY = 0x08000000
BUF_SILENT = 0x2
TARGET = 0.12  # запас звука (с), чтобы не было щелчков
MAX_LAG = 1.0  # отстали больше — догоняем


class GUID(ctypes.Structure):
    _fields_ = [("a", c_uint32), ("b", ctypes.c_uint16), ("c", ctypes.c_uint16), ("d", c_ubyte * 8)]

    def __init__(self, s: str):
        super().__init__()
        ctypes.oledll.ole32.CLSIDFromString(c_wchar_p(s), byref(self))


class WAVEFORMATEX(ctypes.Structure):
    _pack_ = 1
    _fields_ = [
        ("wFormatTag", ctypes.c_uint16), ("nChannels", ctypes.c_uint16), ("nSamplesPerSec", c_uint32),
        ("nAvgBytesPerSec", c_uint32), ("nBlockAlign", ctypes.c_uint16), ("wBitsPerSample", ctypes.c_uint16),
        ("cbSize", ctypes.c_uint16),
    ]


def _call(obj: c_void_p, index: int, *args, types=()) -> None:
    """Вызвать метод COM-объекта по номеру в таблице. Ошибка Windows → OSError."""
    vtbl = ctypes.cast(obj, POINTER(POINTER(c_void_p))).contents
    proto = ctypes.WINFUNCTYPE(ctypes.HRESULT, c_void_p, *types)
    proto(vtbl[index])(obj, *args)


def _release(obj: c_void_p | None) -> None:
    if obj:
        vtbl = ctypes.cast(obj, POINTER(POINTER(c_void_p))).contents
        ctypes.WINFUNCTYPE(c_ulong, c_void_p)(vtbl[2])(obj)


class _Capture:
    """Одно устройство вывода: поток Windows + накопленный звук."""

    def __init__(self, device: c_void_p, rate: int):
        self.rate = rate
        self.buf = np.zeros(0, dtype=np.float32)
        self.pos = 0.0
        self.filling = True  # копим запас, прежде чем отдавать
        self.client = c_void_p()
        self.cap = c_void_p()
        fmt = WAVEFORMATEX(1, 1, rate, rate * 2, 2, 16, 0)
        try:
            _call(device, 3, byref(GUID("{1CB9AD4C-DBFA-4c32-B178-C2F568A703B2}")), CLSCTX_ALL, None, byref(self.client),
                  types=(c_void_p, c_uint32, c_void_p, c_void_p))  # IMMDevice::Activate(IAudioClient)
            _call(self.client, 3, 0, FLAG_LOOPBACK | FLAG_AUTOCONVERT | FLAG_SRC_QUALITY, 5_000_000, 0, byref(fmt), None,
                  types=(c_uint32, c_uint32, c_longlong, c_longlong, c_void_p, c_void_p))  # Initialize, буфер 0,5 с
            _call(self.client, 14, byref(GUID("{C8ADBD64-E71E-48a0-A4DE-185C395CD317}")), byref(self.cap),
                  types=(c_void_p, c_void_p))  # GetService(IAudioCaptureClient)
            _call(self.client, 10)  # Start
        except OSError:
            self.close()
            raise

    def read(self) -> np.ndarray | None:
        """Забрать у Windows всё, что накопилось."""
        parts = []
        while True:
            n = c_uint32()
            _call(self.cap, 5, byref(n), types=(c_void_p,))  # GetNextPacketSize
            if not n.value:
                break
            data, frames, flags = c_void_p(), c_uint32(), c_uint32()
            _call(self.cap, 3, byref(data), byref(frames), byref(flags), None, None,
                  types=(c_void_p, c_void_p, c_void_p, POINTER(c_uint64), POINTER(c_uint64)))  # GetBuffer
            if flags.value & BUF_SILENT:
                parts.append(np.zeros(frames.value, dtype=np.float32))
            else:
                raw = ctypes.string_at(data, frames.value * 2)
                parts.append(np.frombuffer(raw, dtype=np.int16).astype(np.float32))
            _call(self.cap, 4, frames.value, types=(c_uint32,))  # ReleaseBuffer
        return np.concatenate(parts) if parts else None

    def push(self, x: np.ndarray) -> None:
        self.buf = np.concatenate((self.buf, x))
        cut = len(self.buf) - int(2 * MAX_LAG * self.rate)  # на паузе звук никто не забирает — не копим
        if cut > 0:
            self.buf, self.pos = self.buf[cut:], max(0.0, self.pos - cut)

    def pull(self, n: int) -> np.ndarray:
        """Ровно n отсчётов. Часы микрофона и колонок чуть расходятся — подгоняем скорость на доли процента."""
        have = len(self.buf) - self.pos
        target = TARGET * self.rate
        if have > MAX_LAG * self.rate:
            self.pos = len(self.buf) - target
            have = target
        if self.filling and have < target:
            return np.zeros(n, dtype=np.float32)
        self.filling = False
        step = 1.0 + max(-0.003, min(0.003, (have - target) / self.rate * 0.02))
        idx = self.pos + np.arange(n) * step
        out = np.interp(idx, np.arange(len(self.buf)), self.buf, right=0.0).astype(np.float32)
        self.pos += n * step
        if self.pos >= len(self.buf) - 1:  # звук кончился (комп замолчал)
            self.buf, self.pos, self.filling = np.zeros(0, dtype=np.float32), 0.0, True
        else:
            cut = int(self.pos)
            self.buf, self.pos = self.buf[cut:], self.pos - cut
        return out

    def close(self) -> None:
        if self.client:
            try:
                _call(self.client, 11)  # Stop
            except OSError:
                pass
        _release(self.cap)
        _release(self.client)
        self.cap = self.client = None


class Loopback:
    """start() → pull(n) на каждый кусок микрофона → stop()."""

    def __init__(self, rate: int):
        self.rate = rate
        self.error: str | None = None
        self._caps: dict[str, _Capture] = {}
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._ready = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        """Бросает OSError, если звук компа не поймать: молча записать митинг без собеседников хуже."""
        self._thread = threading.Thread(target=self._run, name="pal-loopback", daemon=True)
        self._thread.start()
        if not self._ready.wait(5):
            self._stop.set()
            raise OSError("Windows не отвечает")
        if self.error:
            raise OSError(self.error)

    def pull(self, n: int) -> np.ndarray:
        with self._lock:
            out = np.zeros(n, dtype=np.float32)
            for c in self._caps.values():
                out += c.pull(n)
            return out

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(2)

    # --- поток захвата ---
    def _run(self) -> None:
        ole = ctypes.windll.ole32
        ole.CoInitializeEx(None, 0)
        enum = c_void_p()
        try:
            ctypes.oledll.ole32.CoCreateInstance(
                byref(GUID("{BCDE0395-E52F-467C-8E3D-C4579291692E}")), None, CLSCTX_ALL,
                byref(GUID("{A95664D2-9614-4F35-A746-DE8DB63617E6}")), byref(enum))  # IMMDeviceEnumerator
            self._sync(enum)
            if not self._caps:
                self.error = self.error or "нет устройства вывода звука"
                return
            self.error = None
            self._ready.set()
            last = time.monotonic()
            while not self._stop.wait(0.01):
                for key, cap in list(self._caps.items()):
                    try:
                        x = cap.read()
                    except OSError as e:  # устройство отключили или у него сменился формат
                        log.info("звук компа: устройство пропало (%s)", e)
                        self._drop(key)
                        last = 0
                        continue
                    if x is not None:
                        with self._lock:
                            cap.push(x)
                if time.monotonic() - last > 1:
                    last = time.monotonic()
                    self._sync(enum)
        except OSError as e:
            log.exception("звук компа")
            self.error = str(e)
        finally:
            for key in list(self._caps):
                self._drop(key)
            _release(enum)
            ole.CoUninitialize()
            self._ready.set()

    def _drop(self, key: str) -> None:
        with self._lock:
            cap = self._caps.pop(key)
        cap.close()

    def _sync(self, enum: c_void_p) -> None:
        """Слушаем ровно те устройства, которые сейчас выбраны в Windows."""
        want: set[str] = set()
        for role in ROLES:
            dev, sid = c_void_p(), c_void_p()
            try:
                _call(enum, 4, E_RENDER, role, byref(dev), types=(c_uint32, c_uint32, c_void_p))  # GetDefaultAudioEndpoint
                _call(dev, 5, byref(sid), types=(c_void_p,))  # GetId
                key = ctypes.wstring_at(sid)
                ctypes.windll.ole32.CoTaskMemFree(sid)
                want.add(key)
                if key not in self._caps:
                    cap = _Capture(dev, self.rate)
                    with self._lock:
                        self._caps[key] = cap
                    log.info("звук компа: слушаю устройство %s", key[-13:-1])
            except OSError as e:
                self.error = str(e)
            finally:
                _release(dev)
        for key in set(self._caps) - want:
            if want:
                self._drop(key)
