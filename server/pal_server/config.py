"""Настройки сервера. Хранятся в server/data/config.json, создаются при первом запуске."""
from __future__ import annotations

import json
import platform
import secrets
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = SERVER_DIR / "data"
AUDIO_DIR = DATA_DIR / "audio"
INBOX_DIR = DATA_DIR / "inbox"  # кинь сюда аудиофайл — он станет записью «с ноута»
DB_PATH = DATA_DIR / "pal.db"
LOG_PATH = DATA_DIR / "pal.log"
CONFIG_PATH = DATA_DIR / "config.json"

for d in (DATA_DIR, AUDIO_DIR, INBOX_DIR):
    d.mkdir(parents=True, exist_ok=True)


def _has_battery() -> bool:
    try:
        import psutil

        return psutil.sensors_battery() is not None
    except Exception:  # noqa: BLE001
        return False


def _default_name() -> str:
    """«Ноут», если есть батарея, иначе «Комп» (переименовать — окно pal → настройки)."""
    return "Ноут" if _has_battery() else ("Комп" if platform.system() == "Windows" else platform.node() or "ПК")


@dataclass
class Config:
    port: int = 8787
    pairing_token: str = field(default_factory=lambda: secrets.token_urlsafe(24))
    asr_model: str = "v4_rnnt"
    # Пусто = слушать только Tailscale (100.x). Для отладки можно указать, например, "127.0.0.1".
    bind_override: str = ""
    # глобальная горячая клавиша бара записи (меняется в окне pal → настройки)
    hotkey: str = "ctrl+shift+space"
    # запись митинга: микрофон + звук компа (кнопка рядом с микрофоном и своя горячая клавиша)
    meeting_rec: bool = True
    hotkey_meeting: str = "ctrl+alt+m"
    # локальный ИИ (Ollama) для заголовка, саммари и цитат; пусто — выключен
    llm_model: str = "qwen3:8b"
    # это устройство (для нескольких ПК: кто какую запись обрабатывает)
    device_id: str = field(default_factory=lambda: secrets.token_hex(8))
    device_name: str = field(default_factory=lambda: _default_name())
    # --- выключатели (окно pal → настройки) ---
    lan_access: bool = True  # телефон может подключаться напрямую: домашний Wi-Fi и раздача с телефона
    # ноут: на зарядке не засыпать (и с закрытой крышкой), на батарее — как обычно.
    # Комп (без батареи) по умолчанию засыпает как обычно — иначе он не спал бы никогда.
    stay_awake_on_power: bool = field(default_factory=_has_battery)
    improve_phone: bool = True  # записи, распознанные телефоном, распознать заново на ПК (GigaAM точнее)
    auto_update: bool = True  # обновления с GitHub: при запуске — сразу, во время работы — предложить
    bar_ready: bool = True  # бар записи держится готовым в фоне (≈100 МБ памяти) — появляется мгновенно
    skip_short: bool = True  # запись короче 5 секунд не сохраняется (случайное нажатие)
    lid_ac_prev: int | None = None  # что делала крышка на зарядке до pal — вернём, если выключить
    # другие ПК с pal: [{id, name, urls: [...], token}] — синхронизируются между собой
    peers: list = field(default_factory=list)


def load_config() -> Config:
    if CONFIG_PATH.exists():
        raw = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        cfg = Config(**{k: v for k, v in raw.items() if k in Config.__dataclass_fields__})
        if cfg.asr_model == "v3_e2e_rnnt":  # вышла GigaAM v4 — переходим (старые файлы уберёт worker.py)
            cfg.asr_model = Config.asr_model
    else:
        cfg = Config()
    save_config(cfg)
    return cfg


def save_config(cfg: Config) -> None:
    CONFIG_PATH.write_text(json.dumps(asdict(cfg), ensure_ascii=False, indent=2), encoding="utf-8")


def python_gui_exe() -> str:
    """pythonw.exe рядом с текущим python.exe — для автозапуска без чёрного окна."""
    exe = Path(sys.executable)
    w = exe.with_name("pythonw.exe")
    return str(w if w.exists() else exe)
