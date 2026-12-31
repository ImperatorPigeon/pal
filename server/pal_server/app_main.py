"""Запуск: сервер (на Tailscale-адресе + локально 127.0.0.1) и значок в трее."""
from __future__ import annotations

import logging
import os
import subprocess
import sys
import threading
import time
import webbrowser
from logging.handlers import RotatingFileHandler
from pathlib import Path

import uvicorn

from .api import create_app
from .config import DATA_DIR, INBOX_DIR, LOG_PATH, load_config
from .net import lan_ips, tailscale_ip
from .store import Store
from .worker import Worker

log = logging.getLogger("pal")
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_NAME = "pal"
RUN_SCRIPT = Path(__file__).resolve().parent.parent / "run.py"


def setup_logging() -> None:
    handler = RotatingFileHandler(LOG_PATH, maxBytes=1_000_000, backupCount=2, encoding="utf-8")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[handler, logging.StreamHandler(sys.stdout)] if sys.stdout else [handler],
    )


class Server:
    def __init__(self) -> None:
        self.cfg = load_config()
        self.store = Store()
        self.worker = Worker(self.store, self.cfg)
        self.ts_ip: str | None = None
        self.lan: dict[str, uvicorn.Server] = {}  # адрес в домашней сети / раздаче → сервер на нём
        self.app = create_app(self.store, self.worker, self.cfg, self.pairing_url, self.urls)
        self._servers: list[uvicorn.Server] = []
        self._lan_wake = threading.Event()

    def pairing_url(self) -> str | None:
        host = self.cfg.bind_override or self.ts_ip
        return f"http://{host}:{self.cfg.port}" if host else None

    def urls(self) -> list[str]:
        """Все адреса, по которым сейчас можно достучаться до этого ПК (для телефона и других ПК)."""
        hosts = list(self.lan) + ([self.ts_ip] if self.ts_ip else [])
        return [f"http://{h}:{self.cfg.port}" for h in hosts]

    def _serve(self, host: str) -> uvicorn.Server:
        # log_config=None: под pythonw нет консоли (sys.stderr = None), пишем только в наш лог-файл
        config = uvicorn.Config(
            self.app, host=host, port=self.cfg.port, log_level="warning", access_log=False, log_config=None
        )
        server = uvicorn.Server(config)
        self._servers.append(server)
        threading.Thread(target=server.run, name=f"uvicorn-{host}", daemon=True).start()
        log.info("слушаю http://%s:%d", host, self.cfg.port)
        return server

    def start(self) -> None:
        self.worker.start()
        if os.name == "nt":
            from .hotkey import HotkeyManager, trigger_bar

            self.hotkeys = HotkeyManager(self.cfg.hotkey)
            self.hotkeys.start()
            self.app.state.hotkeys = self.hotkeys
            self.hotkeys_meeting = HotkeyManager(
                self.cfg.hotkey_meeting, on_press=lambda: trigger_bar(meeting=True), enabled=self.cfg.meeting_rec)
            self.hotkeys_meeting.start()
            self.app.state.hotkeys_meeting = self.hotkeys_meeting
            if self.cfg.bar_ready:  # бар держим готовым в фоне — по горячей клавише появляется сразу
                from .hotkey import spawn_bar

                threading.Timer(4, spawn_bar, kwargs={"warm": True}).start()
        self._serve("127.0.0.1")  # страница с QR и проверка с самого ноута
        if self.cfg.bind_override and self.cfg.bind_override != "127.0.0.1":
            self._serve(self.cfg.bind_override)
        threading.Thread(target=self._watch_tailscale, name="pal-tailscale", daemon=True).start()
        threading.Thread(target=self._watch_lan, name="pal-lan", daemon=True).start()
        if os.name == "nt":
            from .config import python_gui_exe
            from .icon import ensure_start_menu_shortcut
            from .power import PowerKeeper

            threading.Thread(target=ensure_start_menu_shortcut, args=(python_gui_exe(), str(RUN_SCRIPT)),
                             daemon=True).start()

            self.power = PowerKeeper(self.cfg, self.worker.busy)
            self.power.start()
            self.app.state.power = self.power
        from .peers import PeerSync

        self.peers = PeerSync(self.store, self.cfg, self.worker, self.urls)
        self.peers.start()
        self.app.state.peers = self.peers
        self.app.state.server = self
        from .updater import Updater

        self.updater = Updater(self.cfg, on_found=lambda new: self.notify and self.notify(
            "Есть обновление pal", "Открой pal или значок у часов → «Обновить pal», когда будет удобно."))
        self.updater.start()
        self.updater.check_now()
        self.app.state.updater = self.updater

    notify = None  # значок у часов подставит сюда всплывающее уведомление

    def _watch_tailscale(self) -> None:
        # Сервер для телефона поднимается, только когда появляется адрес Tailscale (100.x). Никакого 0.0.0.0.
        while True:
            ip = tailscale_ip()
            if ip and ip != self.ts_ip:
                if self.ts_ip:
                    log.warning("адрес Tailscale сменился %s → %s, перезапусти pal", self.ts_ip, ip)
                else:
                    self.ts_ip = ip
                    if ip != self.cfg.bind_override:
                        self._serve(ip)
            time.sleep(15)

    def _watch_lan(self) -> None:
        """Домашняя сеть и раздача с телефона: адреса появляются и пропадают (ушла из дома, включила раздачу) —
        подхватываем на лету. Только частные адреса физических адаптеров, VPN — нет. Выключатель: lan_access."""
        while True:
            want = set(lan_ips()) if self.cfg.lan_access else set()
            want.discard(self.cfg.bind_override)
            for ip in [ip for ip in self.lan if ip not in want]:
                self.lan.pop(ip).should_exit = True
                log.info("больше не слушаю %s", ip)
            for ip in want - set(self.lan):
                self.lan[ip] = self._serve(ip)
            self._lan_wake.wait(timeout=15)
            self._lan_wake.clear()

    def lan_changed(self) -> None:
        self._lan_wake.set()


# --- автозапуск через HKCU\...\Run ---
def autostart_enabled() -> bool:
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
            winreg.QueryValueEx(k, RUN_NAME)
            return True
    except OSError:
        return False


def set_autostart(on: bool) -> None:
    import winreg

    from .config import python_gui_exe

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as k:
        if on:
            winreg.SetValueEx(k, RUN_NAME, 0, winreg.REG_SZ, f'"{python_gui_exe()}" "{RUN_SCRIPT}"')
        else:
            try:
                winreg.DeleteValue(k, RUN_NAME)
            except OSError:
                pass


def open_path(p: Path) -> None:
    os.startfile(str(p))  # type: ignore[attr-defined]


def open_window(*_args) -> None:
    """Окно pal — отдельным процессом (pywebview хочет свой главный поток)."""
    from .config import python_gui_exe

    subprocess.Popen(
        [python_gui_exe(), str(RUN_SCRIPT), "--window"],
        cwd=str(RUN_SCRIPT.parent),
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def run_tray(srv: Server) -> None:
    import pystray

    from .hotkey import trigger_bar

    from .icon import tray_image

    idle_img, busy_img = tray_image(False), tray_image(True)

    def status_text(_=None) -> str:
        return f"Tailscale: {srv.ts_ip}" if srv.ts_ip else "Tailscale: не найден"

    def queue_text(_=None) -> str:
        cur = srv.worker.current
        q = srv.worker.queue_length()
        return f"Очередь: {q}" + (f" · сейчас {cur[:8]}" if cur else "")

    def model_text(_=None) -> str:
        return f"Модель: {srv.cfg.asr_model} · {srv.worker.device.upper()}"

    def history_menu():
        items = list(srv.worker.history) or ["пока ничего"]
        return [pystray.MenuItem(h, None, enabled=False) for h in items[:10]]

    def toggle_autostart(icon, item):
        set_autostart(not autostart_enabled())

    def quit_app(icon, item):
        icon.stop()

    menu = pystray.Menu(
        pystray.MenuItem(status_text, None, enabled=False),
        pystray.MenuItem(queue_text, None, enabled=False),
        pystray.MenuItem(model_text, None, enabled=False),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Открыть pal", open_window, default=True),
        pystray.MenuItem("Быстрая запись (бар)", lambda: trigger_bar()),
        pystray.MenuItem("Записать митинг (микрофон + звук компа)", lambda: trigger_bar(meeting=True),
                         visible=lambda item: srv.cfg.meeting_rec),
        pystray.MenuItem("QR для телефона", lambda: webbrowser.open(f"http://127.0.0.1:{srv.cfg.port}/local/pair")),
        pystray.MenuItem("Папка для файлов (inbox)", lambda: open_path(INBOX_DIR)),
        pystray.MenuItem("Папка с записями", lambda: open_path(DATA_DIR)),
        pystray.MenuItem("Последние обработки", pystray.Menu(history_menu)),
        pystray.MenuItem("Лог", lambda: open_path(LOG_PATH)),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Обновить pal", lambda: srv.updater.install(),
                         visible=lambda item: bool(srv.updater.available)),
        pystray.MenuItem("Запускать с Windows", toggle_autostart, checked=lambda item: autostart_enabled()),
        pystray.MenuItem("Выход", quit_app),
    )
    icon = pystray.Icon("pal", idle_img, "pal", menu)
    srv.notify = lambda title, text: icon.notify(text, title)

    def refresh():
        had_update = None
        while True:
            if bool(srv.updater.available) != had_update:
                had_update = bool(srv.updater.available)
                icon.update_menu()  # показать / спрятать «Обновить pal»
            busy = srv.worker.current is not None
            icon.icon = busy_img if busy else idle_img
            icon.title = f"pal · {status_text()} · {queue_text()}"
            time.sleep(2)

    threading.Thread(target=refresh, daemon=True).start()
    icon.run()


def main() -> None:
    if sys.stdout is None:  # pythonw: некуда писать — гасим вывод, чтобы ничего не падало
        sys.stdout = sys.stderr = open(os.devnull, "w", encoding="utf-8")
    setup_logging()
    if "--wait-pid" in sys.argv:  # перезапуск после обновления: ждём, пока старый pal закроется
        import psutil

        pid = int(sys.argv[sys.argv.index("--wait-pid") + 1])
        for _ in range(150):
            if not psutil.pid_exists(pid):
                break
            time.sleep(0.2)
    if os.name == "nt":
        # не плодим второй экземпляр
        import ctypes

        ctypes.windll.kernel32.CreateMutexW(None, False, "pal-server-singleton")
        if ctypes.windll.kernel32.GetLastError() == 183:
            open_window()  # сервер уже работает — просто показываем окно
            return
    from .updater import restart, update_on_start

    if update_on_start(load_config()):
        restart()  # новая версия разложена — запускаемся уже ею
    srv = Server()
    srv.start()
    if "--no-tray" in sys.argv:
        while True:
            time.sleep(3600)
    run_tray(srv)


if __name__ == "__main__":
    main()
