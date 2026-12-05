"""Точка входа (без окна консоли):
    server\\.venv\\Scripts\\pythonw.exe server\\run.py           — сервер + значок в трее
    server\\.venv\\Scripts\\pythonw.exe server\\run.py --window  — окно pal (сам запустит сервер, если нужно)
    server\\.venv\\Scripts\\pythonw.exe server\\run.py --bar     — бар быстрой записи (обычно — горячей клавишей)
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

if sys.platform == "win32":
    # Всё, что pal запускает в фоне (ffmpeg, ffprobe — в том числе изнутри GigaAM, powercfg, pip…), —
    # без мелькающего окна консоли.
    import subprocess

    _popen_init = subprocess.Popen.__init__

    def _no_console(self, *args, **kwargs):
        kwargs["creationflags"] = kwargs.get("creationflags", 0) | subprocess.CREATE_NO_WINDOW
        _popen_init(self, *args, **kwargs)

    subprocess.Popen.__init__ = _no_console

if "--bar" in sys.argv:
    from pal_server.bar import main  # noqa: E402
elif "--window" in sys.argv:
    from pal_server.window import main  # noqa: E402
else:
    from pal_server.app_main import main  # noqa: E402

main()
