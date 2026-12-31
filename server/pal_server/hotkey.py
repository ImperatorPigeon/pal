"""Глобальная горячая клавиша записи (по умолчанию Ctrl+Shift+Space) — работает из любого окна.

Живёт в процессе сервера (трей), который запущен всегда. По нажатию:
- бар записи ещё не открыт → запускаем его (pythonw run.py --bar), запись начинается сразу;
- бар уже открыт → посылаем ему сигнал «сохранить» (именованное событие Windows).
"""
from __future__ import annotations

import ctypes
import logging
import subprocess
import threading
from ctypes import wintypes
from pathlib import Path

log = logging.getLogger("pal.hotkey")

RUN_SCRIPT = Path(__file__).resolve().parent.parent / "run.py"
BAR_EVENT = "pal-bar-toggle"
MEETING_EVENT = "pal-bar-meeting"  # то же, но запись митинга: микрофон + звук компа
DEFAULT = "ctrl+shift+space"

WM_HOTKEY = 0x0312
WM_APP_REBIND = 0x8000 + 1
MOD = {"alt": 0x1, "ctrl": 0x2, "control": 0x2, "shift": 0x4, "win": 0x8}
MOD_NOREPEAT = 0x4000

KEYS: dict[str, int] = {
    "space": 0x20, "enter": 0x0D, "tab": 0x09, "backspace": 0x08, "insert": 0x2D, "delete": 0x2E,
    "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22, "pause": 0x13,
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
    "`": 0xC0, "-": 0xBD, "=": 0xBB, "[": 0xDB, "]": 0xDD, ";": 0xBA, "'": 0xDE, ",": 0xBC, ".": 0xBE,
    "/": 0xBF, "\\": 0xDC,
}
KEYS.update({chr(c): c for c in range(ord("0"), ord("9") + 1)})
KEYS.update({chr(c).lower(): c for c in range(ord("A"), ord("Z") + 1)})
KEYS.update({f"f{i}": 0x6F + i for i in range(1, 25)})

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
kernel32.OpenEventW.restype = wintypes.HANDLE
kernel32.OpenEventW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]


def parse(combo: str) -> tuple[int, int]:
    """«ctrl+shift+space» → (модификаторы, код клавиши). Бросает ValueError с понятным текстом."""
    parts = [p for p in combo.lower().replace(" ", "").split("+") if p]
    if not parts:
        raise ValueError("пустое сочетание")
    *mods, key = parts
    m = 0
    for x in mods:
        if x not in MOD:
            raise ValueError(f"непонятная клавиша-модификатор: {x}")
        m |= MOD[x]
    if key not in KEYS:
        raise ValueError(f"эту клавишу нельзя назначить: {key}")
    if not m and not key.startswith("f"):
        raise ValueError("нужен Ctrl, Alt, Shift или Win (без них — только F1–F24)")
    return m, KEYS[key]


def spawn_bar(warm: bool = False, meeting: bool = False) -> None:
    """Запустить процесс бара. warm — заранее, без записи: окно готово и спрятано, горячая клавиша
    только показывает его (мгновенно). Бар сам закроется, когда закроется этот процесс (сервер)."""
    import os

    from .config import python_gui_exe

    args = [python_gui_exe(), str(RUN_SCRIPT), "--bar", "--parent-pid", str(os.getpid())]
    if warm:
        args.append("--warm")
    if meeting:
        args.append("--meeting")
    subprocess.Popen(args, cwd=str(RUN_SCRIPT.parent), creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def trigger_bar(meeting: bool = False) -> None:
    # бар уже запущен (готов в фоне или пишет) — он сам решит: начать запись или сохранить
    h = kernel32.OpenEventW(0x0002, False, MEETING_EVENT if meeting else BAR_EVENT)  # EVENT_MODIFY_STATE
    if h:
        kernel32.SetEvent(h)
        kernel32.CloseHandle(h)
        return
    spawn_bar(meeting=meeting)


class HotkeyManager:
    """RegisterHotKey работает в потоке, который её зарегистрировал, — поэтому свой поток с очередью сообщений."""

    def __init__(self, combo: str, on_press=trigger_bar, enabled: bool = True):
        self.combo = combo or DEFAULT
        self.enabled = enabled
        self.on_press = on_press
        self.error: str | None = None
        self._tid = 0
        self._pending = ""
        self._result: str | None = None
        self._done = threading.Event()
        self._ready = threading.Event()

    def start(self) -> None:
        threading.Thread(target=self._run, name="pal-hotkey", daemon=True).start()
        self._ready.wait(3)

    def _register(self, combo: str) -> str | None:
        try:
            mods, vk = parse(combo)
        except ValueError as e:
            return str(e)
        if not user32.RegisterHotKey(None, 1, mods | MOD_NOREPEAT, vk):
            return "это сочетание уже занято другой программой"
        return None

    def _run(self) -> None:
        self._tid = kernel32.GetCurrentThreadId()
        self.error = self._register(self.combo) if self.enabled else None
        if not self.enabled:
            pass
        elif self.error:
            log.warning("горячая клавиша %s: %s", self.combo, self.error)
        else:
            log.info("горячая клавиша записи: %s", self.combo)
        self._ready.set()
        msg = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            if msg.message == WM_HOTKEY:
                try:
                    self.on_press()
                except Exception:  # noqa: BLE001
                    log.exception("бар записи")
            elif msg.message == WM_APP_REBIND:
                user32.UnregisterHotKey(None, 1)
                err = self._register(self._pending) if self.enabled else None
                if not self.enabled:
                    self.combo, self.error = self._pending, None
                elif err and self._pending == self.combo:
                    self.error = err
                elif err:  # не вышло — возвращаем старое сочетание
                    self._register(self.combo)
                else:
                    self.combo, self.error = self._pending, None
                self._result = err
                self._done.set()

    def enable(self, on: bool) -> str | None:
        """Включить или отпустить клавишу (выключатель в настройках)."""
        self.enabled = on
        return self.set(self.combo)

    def set(self, combo: str) -> str | None:
        """Сменить сочетание. Возвращает текст ошибки или None."""
        try:
            parse(combo)
        except ValueError as e:
            return str(e)
        if not self._tid:
            return "горячие клавиши не запущены"
        self._pending = combo.lower().replace(" ", "")
        self._done.clear()
        user32.PostThreadMessageW(self._tid, WM_APP_REBIND, 0, 0)
        if not self._done.wait(3):
            return "не получилось — попробуй ещё раз"
        return self._result
