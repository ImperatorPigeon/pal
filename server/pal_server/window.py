"""Окно pal на ноуте: pythonw run.py --window

Отдельный процесс с окном (pywebview → встроенный в Windows движок Edge WebView2).
Показывает веб-интерфейс локального сервера (http://127.0.0.1:8787/app/) и записывает звук
с микрофона ноута через sounddevice — так не нужно разрешение браузера на микрофон.
Если сервер ещё не запущен — запускает его (в трее) и ждёт.
"""
from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

import httpx

from .config import INBOX_DIR, LOG_PATH, load_config, python_gui_exe
from .worker import ensure_ffmpeg

log = logging.getLogger("pal.window")
RUN_SCRIPT = Path(__file__).resolve().parent.parent / "run.py"
RATE = 48000
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class Recorder:
    """Запись с микрофона. Методы вызываются из JS: window.pywebview.api.<метод>()."""

    def __init__(self, base_url: str):
        self.base = base_url
        self._stream = None
        self._chunks: list[bytes] = []
        self._paused = False
        self._level = 0.0
        self._lock = threading.Lock()
        self._win = None  # окно pywebview (с подчёркиванием — чтобы не уходило в JS)

    # --- вызывается из JS ---
    def start(self):
        try:
            import numpy as np
            import sounddevice as sd

            self._chunks = []
            self._paused = False

            def cb(indata, frames, t, status):  # noqa: ARG001
                if self._paused:
                    return
                with self._lock:
                    self._chunks.append(bytes(indata))
                x = np.frombuffer(indata, dtype=np.int16).astype(np.float32) / 32768.0
                rms = float(np.sqrt(np.mean(x * x)) + 1e-9)
                db = 20 * np.log10(rms)
                self._level = ((max(-55.0, min(0.0, db)) + 55) / 55) ** 1.6

            self._stream = sd.RawInputStream(samplerate=RATE, channels=1, dtype="int16", callback=cb, blocksize=2048)
            self._stream.start()
            return {"ok": True}
        except Exception as e:  # noqa: BLE001
            log.exception("микрофон")
            return {"error": f"микрофон: {e}"}

    def pause(self):
        self._paused = True
        self._level = 0.0
        return True

    def resume(self):
        self._paused = False
        return True

    def level(self):
        return 0.0 if self._paused else round(self._level, 3)

    # окно без рамки — свои кнопки в углу
    def win_minimize(self):
        if self._win is not None:
            self._win.minimize()

    def win_close(self):
        if self._stream is not None:
            self.stop(False)
        if self._win is not None:
            self._win.destroy()

    def stop(self, save: bool, meta: dict | None = None):
        try:
            if self._stream is not None:
                self._stream.stop()
                self._stream.close()
                self._stream = None
            with self._lock:
                pcm = b"".join(self._chunks)
                self._chunks = []
            if not save:
                return None
            if not pcm:
                return {"error": "пустая запись"}
            try:
                return self._upload(pcm, meta or {})
            except Exception:  # noqa: BLE001
                # сервер не принял — не теряем звук: кладём WAV в inbox, сервер подхватит его сам
                log.exception("отправка записи, сохраняю в inbox")
                dst = INBOX_DIR / f"pal-{time.strftime('%Y-%m-%d_%H-%M-%S')}.wav"
                with wave.open(str(dst), "wb") as w:
                    w.setnchannels(1)
                    w.setsampwidth(2)
                    w.setframerate(RATE)
                    w.writeframes(pcm)
                return {"error": "сервер не ответил — запись сохранена в папку inbox, распознается позже"}
        except Exception as e:  # noqa: BLE001
            log.exception("сохранение записи")
            return {"error": str(e)}

    # --- внутреннее ---
    def _upload(self, pcm: bytes, meta: dict):
        tmp = Path(tempfile.mkdtemp(prefix="pal-"))
        wav_path, m4a_path = tmp / "rec.wav", tmp / "rec.m4a"
        with wave.open(str(wav_path), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(pcm)
        # m4a (AAC) — как на телефоне: в 10 раз меньше WAV и играет на iPhone
        ensure_ffmpeg()
        res = subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path), "-c:a", "aac", "-b:a", "96k", str(m4a_path)],
            capture_output=True, creationflags=NO_WINDOW,
        )
        path = m4a_path if res.returncode == 0 and m4a_path.exists() else wav_path
        meta = {**meta, "durationSec": len(pcm) / 2 / RATE}
        with path.open("rb") as f:
            r = httpx.post(
                f"{self.base}/local/api/record",
                data={"meta": json.dumps(meta)},
                files={"audio": (path.name, f, "audio/mp4" if path.suffix == ".m4a" else "audio/wav")},
                timeout=60,
            )
        for p in (wav_path, m4a_path):
            p.unlink(missing_ok=True)
        tmp.rmdir()
        r.raise_for_status()
        return r.json()


def server_alive(base: str) -> bool:
    try:
        return httpx.get(f"{base}/health", timeout=1.5).status_code == 200
    except Exception:
        return False


def ensure_server(base: str) -> bool:
    if server_alive(base):
        return True
    subprocess.Popen(
        [python_gui_exe(), str(RUN_SCRIPT)],
        cwd=str(RUN_SCRIPT.parent),
        creationflags=getattr(subprocess, "DETACHED_PROCESS", 0) | NO_WINDOW,
        close_fds=True,
    )
    for _ in range(60):  # до 30 секунд
        time.sleep(0.5)
        if server_alive(base):
            return True
    return False


def main() -> None:
    if sys.stdout is None:
        sys.stdout = sys.stderr = open(os.devnull, "w", encoding="utf-8")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[logging.FileHandler(LOG_PATH, encoding="utf-8")],
    )
    import webview

    if os.name == "nt":  # одно окно pal на ноуте
        import ctypes

        ctypes.windll.kernel32.CreateMutexW(None, False, "pal-window-singleton")
        if ctypes.windll.kernel32.GetLastError() == 183:
            return

    from .icon import apply_to_window, set_app_id

    set_app_id()
    cfg = load_config()
    base = f"http://127.0.0.1:{cfg.port}"
    if not ensure_server(base):
        webview.create_window("pal", html="<body style='background:#000;color:#fff;font:16px sans-serif;padding:24px'>"
                              "Сервер pal не запустился. Посмотри лог: server/data/pal.log</body>",
                              width=452, height=452)
        webview.start()
        return

    # размер из макета «pc»: 436×413, окно без рамки (тащить — за верхнюю полосу)
    rec = Recorder(base)
    rec._win = webview.create_window(
        "pal",
        f"{base}/app/",
        js_api=rec,
        width=436,
        height=613,  # макет 413 + 200 — по просьбе, чтобы больше записей было видно
        min_size=(360, 340),
        frameless=True,
        easy_drag=False,
        background_color="#000000",
        text_select=True,
    )
    rec._win.events.shown += lambda: apply_to_window(rec._win)
    webview.start(private_mode=False, storage_path=str(Path(LOG_PATH).parent / "webview"))


if __name__ == "__main__":
    main()
