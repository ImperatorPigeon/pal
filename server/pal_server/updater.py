"""Обновления pal на ПК с GitHub (github.com/ImperatorPigeon/pal, публичный).

- При запуске: если на GitHub есть новая версия server/ — сразу ставим и перезапускаемся (работа ещё не начата).
- Пока pal работает: раз в 30 минут проверяем и только предлагаем обновить (окно pal и значок у часов),
  чтобы не прервать запись или обработку. Обновляет нажатие «обновить».
- Записи, настройки и окружение Python (data/, .venv/) не трогаются. Если поменялся requirements.txt —
  доставляем библиотеки.
- ПК, где pal лежит в git (ноут, на котором его пишут), не обновляется сам — там код меняется через git.
Выключатель: окно pal → настройки → «Обновления» (auto_update).
"""
from __future__ import annotations

import io
import json
import logging
import os
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

import httpx

from .config import DATA_DIR, SERVER_DIR, Config, python_gui_exe

log = logging.getLogger("pal.update")
REPO = "ImperatorPigeon/pal"
VERSION_PATH = DATA_DIR / "version.json"
SKIP = ("data/", ".venv/", "test_audio/")
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
EVERY = 30 * 60


def is_dev() -> bool:
    return (SERVER_DIR.parent / ".git").exists()


def current() -> dict:
    try:
        return json.loads(VERSION_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def latest() -> dict | None:
    """Последний коммит на GitHub, который менял server/."""
    r = httpx.get(f"https://api.github.com/repos/{REPO}/commits",
                  params={"path": "server", "sha": "main", "per_page": 1},
                  headers={"Accept": "application/vnd.github+json"}, timeout=10, follow_redirects=True)
    r.raise_for_status()
    items = r.json()
    if not items:
        return None
    c = items[0]
    return {"sha": c["sha"], "message": (c["commit"]["message"] or "").splitlines()[0][:120],
            "date": c["commit"]["committer"]["date"]}


def apply(new: dict) -> None:
    """Скачать версию new['sha'] и разложить server/ поверх текущего (без data/ и .venv/)."""
    sha = new["sha"]
    r = httpx.get(f"https://codeload.github.com/{REPO}/zip/{sha}", timeout=300, follow_redirects=True)
    r.raise_for_status()
    old_req = (SERVER_DIR / "requirements.txt").read_bytes() if (SERVER_DIR / "requirements.txt").exists() else b""
    with zipfile.ZipFile(io.BytesIO(r.content)) as z:
        prefix = next(n for n in z.namelist() if n.endswith("/server/"))
        for name in z.namelist():
            if not name.startswith(prefix) or name.endswith("/"):
                continue
            rel = name[len(prefix):]
            if not rel or rel.startswith(SKIP) or "__pycache__" in rel:
                continue
            dest = SERVER_DIR / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name(dest.name + ".new")
            tmp.write_bytes(z.read(name))
            tmp.replace(dest)
    if (SERVER_DIR / "requirements.txt").read_bytes() != old_req:
        py = Path(sys.executable).with_name("python.exe")
        log.info("обновление: доставляю библиотеки")
        subprocess.run([str(py), "-m", "pip", "install", "-q", "--disable-pip-version-check", "-r",
                        str(SERVER_DIR / "requirements.txt")], timeout=1800, creationflags=NO_WINDOW)
    VERSION_PATH.write_text(json.dumps({**new, "installedAt": int(time.time() * 1000)}, ensure_ascii=False),
                            encoding="utf-8")
    log.info("обновлено до %s: %s", sha[:7], new.get("message"))


def restart() -> None:
    """Запустить pal заново (новый процесс подождёт, пока этот закроется) и выйти."""
    run = SERVER_DIR / "run.py"
    subprocess.Popen([python_gui_exe(), str(run), "--wait-pid", str(os.getpid())], cwd=str(SERVER_DIR),
                     creationflags=NO_WINDOW)
    os._exit(0)


def update_on_start(cfg: Config) -> bool:
    """При запуске: есть новее — ставим. True — поставили, нужен перезапуск."""
    if not cfg.auto_update or is_dev():
        return False
    try:
        new = latest()
        if new and new["sha"] != current().get("sha"):
            log.info("при запуске нашлось обновление %s — ставлю", new["sha"][:7])
            apply(new)
            return True
    except Exception as e:  # noqa: BLE001
        log.warning("проверка обновлений при запуске: %s", e)
    return False


class Updater:
    def __init__(self, cfg: Config, on_found=None):
        self.cfg = cfg
        self.available: dict | None = None
        self.state = ""
        self.checked = 0
        self.busy = False
        self.on_found = on_found  # уведомить у часов
        self._wake = threading.Event()

    def info(self) -> dict:
        return {
            "enabled": self.cfg.auto_update,
            "dev": is_dev(),
            "current": current(),
            "available": self.available,
            "state": self.state,
            "checked": self.checked,
            "busy": self.busy,
        }

    def start(self) -> None:
        threading.Thread(target=self._loop, name="pal-update", daemon=True).start()

    def check_now(self) -> None:
        self._wake.set()

    def _loop(self) -> None:
        while True:
            self._wake.wait(timeout=EVERY)
            self._wake.clear()
            self.check()

    def check(self) -> None:
        if is_dev():
            self.state = "этот ПК обновляется через git"
            return
        if not self.cfg.auto_update:
            self.state = "выключено"
            return
        try:
            new = latest()
            self.checked = int(time.time() * 1000)
            if new and new["sha"] != current().get("sha"):
                first = not self.available or self.available["sha"] != new["sha"]
                self.available = new
                self.state = "есть обновление"
                if first and self.on_found:
                    self.on_found(new)
            else:
                self.available = None
                self.state = "последняя версия"
        except Exception as e:  # noqa: BLE001
            self.state = "не получилось проверить (нет интернета?)"
            log.warning("проверка обновлений: %s", e)

    def install(self) -> None:
        """По кнопке «обновить»: ставим и перезапускаемся."""
        if not self.available or self.busy:
            return
        self.busy = True
        self.state = "обновляю…"

        def go():
            try:
                apply(self.available)
                restart()
            except Exception as e:  # noqa: BLE001
                log.exception("обновление")
                self.state = f"не получилось обновить: {e}"[:160]
                self.busy = False

        threading.Thread(target=go, name="pal-update-install", daemon=True).start()
