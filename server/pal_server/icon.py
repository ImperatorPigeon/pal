"""Иконка pal на ПК: окно и панель задач (свой значок, а не Python) и значок у часов."""
from __future__ import annotations

import ctypes
import logging
import os

from .config import SERVER_DIR

log = logging.getLogger("pal.icon")
ICO = SERVER_DIR / "assets" / "pal.ico"
PNG = SERVER_DIR / "assets" / "pal.png"
APP_ID = "pal.voice"


def set_app_id() -> None:
    """До создания окон: панель задач считает окна pal отдельным приложением и берёт их иконку,
    а не группирует под Python."""
    if os.name == "nt":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
        except Exception:  # noqa: BLE001
            log.exception("AppUserModelID")


def apply_to_window(win) -> None:
    """Иконка окна pywebview (WinForms): большая — для панели задач и Alt+Tab, маленькая — для заголовка."""
    if os.name != "nt" or not ICO.exists():
        return
    try:
        u32 = ctypes.windll.user32
        u32.LoadImageW.restype = ctypes.c_void_p
        u32.SendMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_void_p]
        hwnd = int(win.native.Handle.ToInt64())
        dpi = u32.GetDpiForWindow(ctypes.c_void_p(hwnd)) or 96
        for kind, px in ((1, 32), (0, 16)):  # ICON_BIG, ICON_SMALL
            size = round(px * dpi / 96)
            h = u32.LoadImageW(None, str(ICO), 1, size, size, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
            if h:
                u32.SendMessageW(hwnd, 0x80, kind, h)  # WM_SETICON
    except Exception:  # noqa: BLE001
        log.exception("иконка окна")


def ensure_start_menu_shortcut(target: str, script: str) -> None:
    """Ярлык «pal» в меню Пуск с нашей иконкой — его можно закрепить на панели задач."""
    if os.name != "nt" or not ICO.exists():
        return
    lnk = os.path.join(os.environ.get("APPDATA", ""), r"Microsoft\Windows\Start Menu\Programs\pal.lnk")
    if os.path.exists(lnk):
        return
    import subprocess

    def q(s: str) -> str:
        return "'" + s.replace("'", "''") + "'"

    ps = (
        f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut({q(lnk)});"
        f"$s.TargetPath={q(target)};$s.Arguments={q(chr(34) + script + chr(34) + ' --window')};"
        f"$s.WorkingDirectory={q(os.path.dirname(script))};$s.IconLocation={q(str(ICO))};"
        "$s.Description='pal — голосовые заметки';$s.Save()"
    )
    try:
        subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], timeout=20,
                       capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:  # noqa: BLE001
        log.exception("ярлык в меню Пуск")


def tray_image(busy: bool):
    """Значок у часов: иконка pal; пока идёт обработка — с белой точкой в углу."""
    from PIL import Image, ImageDraw

    img = Image.open(PNG).convert("RGBA").resize((64, 64), Image.LANCZOS)
    if busy:
        d = ImageDraw.Draw(img)
        d.ellipse((38, 38, 63, 63), fill=(0, 0, 0, 255))
        d.ellipse((42, 42, 59, 59), fill=(255, 255, 255, 255))
    return img
