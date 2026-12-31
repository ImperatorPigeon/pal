"""Бар быстрой записи (макет Figma «bar»): pythonw run.py --bar

Открывается по глобальной горячей клавише (см. hotkey.py), запись начинается сразу.
Маленькое прозрачное окно поверх всех, по центру экрана, в 256 px от верха. Фокус не забирает —
можно говорить и дальше работать в своём окне. Повторное нажатие горячей клавиши — сохранить.
"""
from __future__ import annotations

import ctypes
import json
import logging
import os
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path

from .hotkey import BAR_EVENT, MEETING_EVENT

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
    warm = "--warm" in sys.argv  # запуск заранее: окно готово и спрятано, запись — по горячей клавише
    meeting = "--meeting" in sys.argv  # запись митинга: микрофон + звук компа
    parent = int(sys.argv[sys.argv.index("--parent-pid") + 1]) if "--parent-pid" in sys.argv else 0
    k32 = ctypes.windll.kernel32
    k32.CreateEventW.restype = wintypes.HANDLE
    ev = k32.CreateEventW(None, False, False, BAR_EVENT)  # auto-reset
    already = k32.GetLastError() == 183
    ev_meeting = k32.CreateEventW(None, False, False, MEETING_EVENT)
    if already:  # бар уже запущен
        if not warm:  # горячая клавиша — пусть он начнёт запись или сохранит
            k32.SetEvent(ev_meeting if meeting else ev)
        return

    from .config import DATA_DIR, LOG_PATH, load_config

    BAR_POS = DATA_DIR / "bar.json"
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
        active = False  # идёт запись (бар на экране)
        kind = "mic"

        def info(self):
            return {"active": self.active, "startedAt": self.started_at, "error": self.start_error,
                    "kind": self.kind}

        def begin(self):
            if not self.active:
                self.started_at = int(time.time() * 1000)
            res = self.start(self.kind)
            self.start_error = res.get("error")
            self.active = True
            if self.start_error:
                log.error("бар: %s", self.start_error)

        def close(self):
            self.remember_place()
            self.active = False
            if self._stream is not None:
                self.stop(False)
            if load_config().bar_ready:
                self._win.hide()  # остаёмся готовыми к следующему нажатию
            else:
                self.win_close()

        def remember_place(self):
            """Бар перетащили — в следующий раз он появится там же (data/bar.json, физические пиксели)."""
            try:
                r = wintypes.RECT()
                hwnd = int(self._win.native.Handle.ToInt64())
                if ctypes.windll.user32.GetWindowRect(wintypes.HWND(hwnd), ctypes.byref(r)):
                    BAR_POS.write_text(json.dumps([r.left, r.top]), encoding="utf-8")
            except Exception:  # noqa: BLE001
                log.exception("бар: место")

    cfg = load_config()
    base = f"http://127.0.0.1:{cfg.port}"
    rec = BarApi(base)
    if not warm:
        rec.kind = "meeting" if meeting else "mic"
        rec.begin()  # сразу, ещё до окна — чтобы не потерять первые слова
    if not warm and not ensure_server(base):  # заранее бар запускает сам сервер — он уже работает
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
        for _ in range(200):
            if getattr(win, "native", None) is not None:
                break
            time.sleep(0.02)
        if rec.active:
            show_bar()
        else:  # заранее: один раз показать невидимым — первая отрисовка займёт время сейчас, а не по нажатию
            try:
                import numpy  # noqa: F401  — и библиотеки микрофона загрузить сейчас
                import sounddevice  # noqa: F401

                form = win.native
                form.Invoke(_action(lambda: setattr(form, "Opacity", 0.0)))
                win.show()
                time.sleep(0.8)
                if not rec.active:
                    win.hide()
            except Exception:  # noqa: BLE001
                log.exception("бар: подготовка")
        if parent:
            threading.Thread(target=watch_parent, name="pal-bar-parent", daemon=True).start()

    def show_bar() -> None:
        # окно скрыто. WinForms при показе возвращает свой размер, поэтому сначала показываем
        # (полностью прозрачным), потом обрезаем по форме и делаем видимым
        try:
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
        # Точный размер (без рамки WinForms ужимает окно на высоту заголовка) и место: где бар оставили
        # в прошлый раз, иначе по центру сверху.
        from System.Drawing import Color, Point, Size  # pythonnet

        form = win.native
        u32 = ctypes.windll.user32
        hwnd_i = int(form.Handle.ToInt64())
        scale = u32.GetDpiForWindow(hwnd_i) / 96 or 1
        pw, ph = round(BAR_W * scale), round(BAR_H * scale)
        sx = u32.GetSystemMetrics(0)  # ширина основного экрана, физические пиксели
        x, y = (sx - pw) // 2, round(TOP * scale)
        try:
            pos = json.loads(BAR_POS.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pos = None
        if pos:
            # тот экран на месте (монитор не отключили) — ставим туда, куда бар перетащили
            centre = wintypes.POINT(pos[0] + pw // 2, pos[1] + ph // 2)
            if u32.MonitorFromPoint(centre, 0):  # MONITOR_DEFAULTTONULL
                x, y = pos

        def apply():
            form.MinimumSize = Size(1, 1)
            form.Size = Size(pw, ph)
            form.Location = Point(x, y)
            # Края таблетки — без «лесенки»: окно — прозрачное стекло DWM (чёрный фон окна = прозрачно),
            # страница рисует таблетку сама, со сглаженными краями.
            form.BackColor = Color.Black
            wv = getattr(form, "webview", None)
            if wv is not None:
                wv.DefaultBackgroundColor = Color.Transparent

        form.Invoke(_action(apply))

        # pywebview в тёмной теме включает окну подложку Mica — это она серая (#202020) под всем окном.
        # Выключаем её, а заодно системные рамку и скругление Windows 11.
        hwnd = wintypes.HWND(hwnd_i)
        dwm = ctypes.windll.dwmapi
        for attr, val in ((38, 1), (33, 1), (34, 0xFFFFFFFE)):  # BACKDROP=NONE, DONOTROUND, BORDER_COLOR=NONE
            v = ctypes.c_uint(val)
            dwm.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(v), ctypes.sizeof(v))

        class MARGINS(ctypes.Structure):
            _fields_ = [("l", ctypes.c_int), ("r", ctypes.c_int), ("t", ctypes.c_int), ("b", ctypes.c_int)]

        dwm.DwmExtendFrameIntoClientArea(hwnd, ctypes.byref(MARGINS(-1, -1, -1, -1)))  # всё окно — «стекло»
        log.info("бар: scale=%.2f %dx%d в (%d, %d)", scale, pw, ph, x, y)


    def wait_toggle() -> None:
        events = (wintypes.HANDLE * 2)(ev, ev_meeting)
        while (which := k32.WaitForMultipleObjects(2, events, False, 0xFFFFFFFF)) in (0, 1):
            try:
                if rec.active:  # идёт запись — сохранить
                    win.evaluate_js("window.palToggle && window.palToggle()")
                else:  # бар ждал в фоне — показаться и одновременно включить микрофон
                    rec.kind = "meeting" if which == 1 else "mic"
                    rec.active, rec.started_at, rec.start_error = True, int(time.time() * 1000), None
                    win.evaluate_js(f"window.palBegin && window.palBegin({json.dumps(rec.info())})")
                    shown = threading.Thread(target=show_bar, daemon=True)
                    shown.start()
                    rec.begin()
                    if rec.start_error:  # микрофон не открылся — бар покажет ошибку и спрячется
                        shown.join()
                        win.evaluate_js(f"window.palBegin && window.palBegin({json.dumps(rec.info())})")
            except Exception:  # noqa: BLE001
                log.exception("бар: горячая клавиша")

    def watch_parent() -> None:
        # pal закрыли или он перезапустился после обновления — уходим и мы (но не посреди записи)
        import psutil

        while True:
            time.sleep(2)
            if not psutil.pid_exists(parent) and not rec.active:
                win.destroy()
                return

    threading.Thread(target=wait_toggle, name="pal-bar-toggle", daemon=True).start()
    webview.start(shape, private_mode=False, storage_path=str(Path(LOG_PATH).parent / "webview-bar"))
