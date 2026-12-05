"""Настройки сервера. Хранятся в server/data/config.json, создаются при первом запуске."""
from __future__ import annotations

import json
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


@dataclass
class Config:
    port: int = 8787
    pairing_token: str = field(default_factory=lambda: secrets.token_urlsafe(24))
    asr_model: str = "v3_e2e_rnnt"
    # Пусто = слушать только Tailscale (100.x). Для отладки можно указать, например, "127.0.0.1".
    bind_override: str = ""
    # глобальная горячая клавиша бара записи (меняется в окне pal → настройки)
    hotkey: str = "ctrl+shift+space"
    # локальный ИИ (Ollama) для заголовка, саммари и цитат; пусто — выключен
    llm_model: str = "qwen3:8b"


def load_config() -> Config:
    if CONFIG_PATH.exists():
        raw = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        cfg = Config(**{k: v for k, v in raw.items() if k in Config.__dataclass_fields__})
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
