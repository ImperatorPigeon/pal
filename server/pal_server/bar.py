"""Бар быстрой записи (макет Figma «bar»): pythonw run.py --bar

Открывается по глобальной горячей клавише (см. hotkey.py), запись начинается сразу.
Маленькое прозрачное окно поверх всех, по центру экрана, в 256 px от верха. Фокус не забирает —
можно говорить и дальше работать в своём окне. Повторное нажатие горячей клавиши — сохранить.
"""
from __future__ import annotations

import ctypes
import logging
import os
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path

from .hotkey import BAR_EVENT

log = logging.getLogger("pal.bar")

ZOOM = 1 / 1.5  # бар в 1,5 раза меньше макета (тот же zoom в web/bar.css)
BAR_W, BAR_H = round(409 * ZOOM), round(90 * ZOOM)  # макет 409×90
TOP = 256  # от верха экрана


def _action(fn):
    """Python-функция → делегат .NET, чтобы выполнить её в потоке окна (Form.Invoke)."""
    from System import Action  # pythonnet, уже загружен pywebview

    return Action(fn)


def main() -> None:
    if sys.stdout is None:
        sys.stdout = sys.stderr = open(os.devnull, "w", encoding="utf-8")
    k32 = ctypes.windll.kernel32
    k32.CreateEventW.restype = wintypes.HANDLE
    ev = k32.CreateEventW(None, False, False, BAR_EVENT)  # auto-reset
    if k32.GetLastError() == 183:  # бар уже открыт — просим его сохранить запись
        k32.SetEvent(ev)
        return

    from .config import LOG_PATH, load_config
    from .icon import apply_to_window, set_app_id
    from .window import Recorder, ensure_server

    set_app_id()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[logging.FileHandler(LOG_PATH, encoding="utf-8")],
    )

    class BarApi(Recorder):
        """То же, что запись в окне pal, плюс время старта и закрытие бара."""

        started_at = 0
        start_error: str | None = None

        def info(self):
            return {"startedAt": self.started_at, "error": self.start_error}

        def close(self):
            self.win_close()

    cfg = load_config()
    base = f"http://127.0.0.1:{cfg.port}"
    rec = BarApi(base)
    res = rec.start()  # сразу, ещё до окна — чтобы не потерять первые слова
    rec.started_at = int(time.time() * 1000)
    rec.start_error = res.get("error")
    if rec.start_error:
        log.error("бар: %s", rec.start_error)
    if not ensure_server(base):
        log.error("бар: сервер не запустился")

    # Бару видеокарта не нужна: программная отрисовка надёжнее обрезается по форме окна.
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = "--disable-gpu --disable-gpu-compositing"
    import webview

    sw = webview.screens[0].width if webview.screens else 1920
    win = webview.create_window(
        "pal — запись",
        f"{base}/app/bar.html",
        js_api=rec,
        width=BAR_W,
        height=BAR_H,
        x=int((sw - BAR_W) / 2),
        y=TOP,
        frameless=True,
        easy_drag=False,
        hidden=True,
        min_size=(40, 20),  # по умолчанию 200×100 — иначе Windows не даст сделать окно меньше
        on_top=True,
        focus=False,
        shadow=False,
        background_color="#000000",
    )
    rec._win = win

    def shape() -> None:
        # окно создано скрытым. WinForms при показе возвращает свой размер, поэтому сначала показываем
        # (полностью прозрачным), потом обрезаем по форме и делаем видимым
        try:
            for _ in range(200):
                if getattr(win, "native", None) is not None:
                    break
                time.sleep(0.02)
            form = win.native
            form.Invoke(_action(lambda: setattr(form, "Opacity", 0.0)))
            win.show()
            time.sleep(0.05)
            _shape()
            apply_to_window(win)
            form.Invoke(_action(lambda: setattr(form, "Opacity", 1.0)))
        except Exception:  # noqa: BLE001
            log.exception("бар: форма окна")
            win.show()

    def _shape() -> None:
        # Точный размер (без рамки WinForms ужимает окно на высоту заголовка), центр экрана и форма таблетки.
        from System.Drawing import Color, Point, Rectangle, Region, Size  # pythonnet
        from System.Drawing.Drawing2D import GraphicsPath

        form = win.native
        u32 = ctypes.windll.user32
        scale = u32.GetDpiForWindow(int(form.Handle.ToInt64())) / 96 or 1
        pw, ph = round(BAR_W * scale), round(BAR_H * scale)
        sx = u32.GetSystemMetrics(0)  # ширина основного экрана, физические пиксели

        def apply():
            form.MinimumSize = Size(1, 1)
            form.Size = Size(pw, ph)
            form.Location = Point((sx - pw) // 2, round(TOP * scale))
            # Прозрачность WebView2 в pywebview на Windows не работает — само окно обрезаем по форме таблетки.
            form.BackColor = Color.Black
            path = GraphicsPath()
            path.AddArc(Rectangle(0, 0, ph, ph), 90, 180)
            path.AddArc(Rectangle(pw - ph, 0, ph, ph), 270, 180)
            path.CloseFigure()
            form.Region = Region(path)

        form.Invoke(_action(apply))

        # pywebview в тёмной теме включает окну подложку Mica — это она серая (#202020) под всем окном.
        # Выключаем её, а заодно системные рамку и скругление Windows 11.
        hwnd = wintypes.HWND(int(form.Handle.ToInt64()))
        dwm = ctypes.windll.dwmapi
        for attr, val in ((38, 1), (33, 1), (34, 0xFFFFFFFE)):  # BACKDROP=NONE, DONOTROUND, BORDER_COLOR=NONE
            v = ctypes.c_uint(val)
            dwm.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(v), ctypes.sizeof(v))
        log.info("бар: scale=%.2f %dx%d → %dx%d", scale, pw, ph, form.Width, form.Height)


    def wait_toggle() -> None:
        while k32.WaitForSingleObject(ev, 0xFFFFFFFF) == 0:
            try:
                win.evaluate_js("window.palToggle && window.palToggle()")
            except Exception:  # noqa: BLE001
                log.exception("бар: сигнал сохранить")

    threading.Thread(target=wait_toggle, name="pal-bar-toggle", daemon=True).start()
    webview.start(shape, private_mode=False, storage_path=str(Path(LOG_PATH).parent / "webview-bar"))
