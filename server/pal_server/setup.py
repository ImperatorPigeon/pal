"""Поставить pal на другой ПК одной командой.

В окне pal → настройки → «Другие ПК» → «поставить на другой ПК» появляется команда вида
    irm http://192.168.1.5:8787/setup/123456 | iex
Её вводят в PowerShell на новом ПК. Код — 6 цифр, живёт 30 минут, после 10 неверных попыток сгорает.
По коду новый ПК получает скрипт установки (server/install.ps1) и код pal (этот же server/ без данных),
а в конце сам связывается с этим ПК («Другие ПК»).
"""
from __future__ import annotations

import io
import logging
import secrets
import time
import zipfile

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import PlainTextResponse, Response

from .config import SERVER_DIR, Config

log = logging.getLogger("pal.setup")
SKIP_DIRS = {".venv", "data", "__pycache__", ".pytest_cache", "test_audio"}
SKIP_FILES = {"phase0_gigaam.py"}
TTL = 30 * 60


class SetupCodes:
    def __init__(self) -> None:
        self.code: str | None = None
        self.expires = 0.0
        self.fails = 0

    def new(self) -> str:
        self.code = f"{secrets.randbelow(1_000_000):06d}"
        self.expires = time.time() + TTL
        self.fails = 0
        return self.code

    def check(self, code: str) -> None:
        ok = self.code and time.time() < self.expires and secrets.compare_digest(code, self.code)
        if ok:
            return
        self.fails += 1
        if self.fails >= 10:
            self.code = None  # перебор — код сгорает, нужно получить новый
        raise HTTPException(404)


def code_zip() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(SERVER_DIR.rglob("*")):
            rel = f.relative_to(SERVER_DIR)
            if not f.is_file() or SKIP_DIRS & set(rel.parts[:-1]) or rel.name in SKIP_FILES or f.suffix == ".pyc":
                continue
            z.write(f, rel.as_posix())
    return buf.getvalue()


def register_setup(app: FastAPI, cfg: Config, urls: callable) -> SetupCodes:  # type: ignore[valid-type]
    codes = SetupCodes()

    @app.get("/setup/{code}")
    def script(code: str, request: Request):
        codes.check(code)
        from .peers import this_code

        log.info("установка: %s забрал скрипт", request.client.host if request.client else "?")
        base = str(request.base_url).rstrip("/")  # тот адрес, по которому новый ПК нас нашёл
        text = (SERVER_DIR / "install.ps1").read_text(encoding="utf-8")
        text = text.replace("__BASE__", base).replace("__CODE__", code).replace("__PEER__", this_code(cfg, urls()))
        return PlainTextResponse(text, media_type="text/plain; charset=utf-8")

    @app.get("/setup/{code}/pal.zip")
    def code_archive(code: str, request: Request):
        codes.check(code)
        log.info("установка: %s забрал pal.zip", request.client.host if request.client else "?")
        return Response(code_zip(), media_type="application/zip",
                        headers={"Content-Disposition": 'attachment; filename="pal.zip"'})

    return codes


def install_command(codes: SetupCodes, urls: list[str]) -> dict:
    """Команда для нового ПК: по адресу домашней сети (Tailscale на новом ПК может ещё не быть)."""
    code = codes.new()
    direct = [u for u in urls if "//100." not in u and "//192.168.137." not in u]
    url = (direct or urls or [None])[0]
    if not url:
        return {"error": "этот ПК сейчас не в сети — подключи Wi-Fi или Tailscale"}
    return {"command": f"irm {url}/setup/{code} | iex", "code": code, "minutes": TTL // 60,
            "other": [f"irm {u}/setup/{code} | iex" for u in urls if u != url]}
