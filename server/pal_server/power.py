"""«Не спать на зарядке»: пока ПК на зарядке, Windows не уходит в сон (и при закрытой крышке),
экран при этом гаснет как обычно. На батарее — всё как настроено в Windows.
Пока идёт распознавание или ИИ, ПК не засыпает и на батарее (только до конца работы).

Выключается в окне pal → настройки; тогда действие крышки возвращается к прежнему.
"""
from __future__ import annotations

import ctypes
import logging
import re
import subprocess
import threading
import time
from ctypes import wintypes

from .config import Config, save_config

log = logging.getLogger("pal.power")

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class SYSTEM_POWER_STATUS(ctypes.Structure):
    _fields_ = [
        ("ACLineStatus", wintypes.BYTE),
        ("BatteryFlag", wintypes.BYTE),
        ("BatteryLifePercent", wintypes.BYTE),
        ("SystemStatusFlag", wintypes.BYTE),
        ("BatteryLifeTime", wintypes.DWORD),
        ("BatteryFullLifeTime", wintypes.DWORD),
    ]


def on_ac() -> bool:
    st = SYSTEM_POWER_STATUS()
    if not ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(st)):
        return True
    return st.ACLineStatus == 1 or st.BatteryFlag == -128  # -128 (0x80) — батареи нет (обычный комп)


def _powercfg(*args: str) -> str:
    return subprocess.run(["powercfg", *args], capture_output=True, text=True, timeout=10,
                          creationflags=NO_WINDOW).stdout


def lid_ac() -> int | None:
    """Что делает закрытая крышка на зарядке: 0 — ничего, 1 — сон, 2 — гибернация, 3 — выключение."""
    vals = re.findall(r":\s*0x([0-9a-fA-F]+)\s*$", _powercfg("/q", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION"), re.M)
    return int(vals[-2], 16) if len(vals) >= 2 else None  # последние две строки — «от сети», «от батареи»


def set_lid_ac(value: int) -> None:
    _powercfg("/setacvalueindex", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION", str(value))
    _powercfg("/setactive", "SCHEME_CURRENT")


class PowerKeeper:
    def __init__(self, cfg: Config, busy: callable):  # type: ignore[valid-type]
        self.cfg = cfg
        self.busy = busy  # есть ли сейчас работа (распознавание / ИИ)
        self.state = ""
        self._wake = threading.Event()

    def start(self) -> None:
        self.apply_lid()
        threading.Thread(target=self._loop, name="pal-power", daemon=True).start()

    def apply(self) -> None:
        """Выключатель поменяли — применить сразу."""
        self.apply_lid()
        self._wake.set()

    def apply_lid(self) -> None:
        try:
            cur = lid_ac()
            if self.cfg.stay_awake_on_power:
                if cur not in (None, 0):
                    self.cfg.lid_ac_prev = cur
                    save_config(self.cfg)
                    set_lid_ac(0)
                    log.info("на зарядке закрытая крышка больше не усыпляет (было %s)", cur)
            elif self.cfg.lid_ac_prev is not None:
                set_lid_ac(self.cfg.lid_ac_prev)
                log.info("действие крышки на зарядке возвращено: %s", self.cfg.lid_ac_prev)
                self.cfg.lid_ac_prev = None
                save_config(self.cfg)
        except Exception:  # noqa: BLE001
            log.exception("не получилось настроить крышку")

    def _loop(self) -> None:
        k32 = ctypes.windll.kernel32
        held = None
        while True:
            ac = on_ac()
            keep = (self.cfg.stay_awake_on_power and ac) or bool(self.busy())
            if keep != held:
                # флаг действует, пока жив этот поток: ES_CONTINUOUS | SYSTEM_REQUIRED — «не засыпать по таймеру»
                k32.SetThreadExecutionState(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if keep else 0))
                held = keep
            if self.cfg.stay_awake_on_power and ac:
                self.state = "на зарядке — не засыпает"
            elif keep:
                self.state = "идёт обработка — не засыпает до конца"
            else:
                self.state = "на батарее — засыпает как обычно" if not ac else "засыпает как обычно"
            self._wake.wait(timeout=20)
            self._wake.clear()
