"""Точка входа (без окна консоли):
    server\\.venv\\Scripts\\pythonw.exe server\\run.py           — сервер + значок в трее
    server\\.venv\\Scripts\\pythonw.exe server\\run.py --window  — окно pal (сам запустит сервер, если нужно)
    server\\.venv\\Scripts\\pythonw.exe server\\run.py --bar     — бар быстрой записи (обычно — горячей клавишей)
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

if "--bar" in sys.argv:
    from pal_server.bar import main  # noqa: E402
elif "--window" in sys.argv:
    from pal_server.window import main  # noqa: E402
else:
    from pal_server.app_main import main  # noqa: E402

main()
