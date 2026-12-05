"""Точка входа: server\\.venv\\Scripts\\pythonw.exe server\\run.py  (без окна консоли)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from pal_server.app_main import main  # noqa: E402

main()
