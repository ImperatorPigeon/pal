"""Очередь обработки на ноуте: GigaAM для записей со статусом queued_laptop + папка inbox."""
from __future__ import annotations

import logging
import os
import shutil
import subprocess
import threading
import time
import uuid
from collections import deque
from pathlib import Path

from .config import AUDIO_DIR, INBOX_DIR, Config
from .extract import backfill, refresh_extras
from .llm import LlmWorker
from .store import Store, now_ms

log = logging.getLogger("pal.worker")
GIGAAM_CACHE = Path.home() / ".cache" / "gigaam"
OLD_MODEL_FILES = ("v3_e2e_rnnt.ckpt", "v3_e2e_rnnt_tokenizer.model")  # прошлая модель pal — удаляем после перехода
AUDIO_EXT = {".m4a", ".mp3", ".wav", ".ogg", ".oga", ".opus", ".flac", ".aac", ".webm", ".mp4"}


def ensure_ffmpeg() -> None:
    if shutil.which("ffmpeg"):
        return
    tools = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "pal-tools" / "ffmpeg"
    for exe in tools.rglob("ffmpeg.exe"):
        os.environ["PATH"] = str(exe.parent) + os.pathsep + os.environ.get("PATH", "")
        return


def probe_duration(path: Path) -> float:
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
            capture_output=True, text=True, timeout=30,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return float(out.stdout.strip())
    except Exception:
        return 0.0


class Worker:
    def __init__(self, store: Store, cfg: Config):
        self.store = store
        self.cfg = cfg
        self.current: str | None = None  # id записи в работе
        self.history: deque[str] = deque(maxlen=20)  # «лог последних обработок» для трея
        self.device = "cpu"
        self._model = None
        self._wake = threading.Event()
        self.llm = LlmWorker(store, cfg)
        ensure_ffmpeg()

    # --- публичное ---
    def start(self) -> None:
        threading.Thread(target=self._backfill, name="pal-extras", daemon=True).start()
        threading.Thread(target=self._loop, name="pal-worker", daemon=True).start()
        threading.Thread(target=self._inbox_loop, name="pal-inbox", daemon=True).start()
        if self.cfg.llm_model:
            self.llm.start()

    def _backfill(self) -> None:
        try:
            n = backfill(self.store)
            if n:
                log.info("заголовок/пункты/цитата посчитаны для %d старых записей", n)
        except Exception:  # noqa: BLE001
            log.exception("заголовок/пункты/цитата для старых записей")

    def kick(self) -> None:
        self._wake.set()

    def queue_length(self) -> int:
        me = self.cfg.device_id
        return len([r for r in self.store.by_status("queued_laptop", "processing_laptop") if self.store.owner(r) in (None, me)])

    def busy(self) -> bool:
        return self.current is not None or self.llm.current is not None

    # --- модель ---
    def _get_model(self):
        if self._model is None:
            import gigaam
            import torch

            self.device = "cuda" if torch.cuda.is_available() else "cpu"
            t = time.perf_counter()
            try:
                self._model = self._load(gigaam)
            except AssertionError:  # файл модели недокачан (pal закрыли посреди загрузки) — качаем заново
                log.warning("модель %s битая — качаю заново", self.cfg.asr_model)
                (GIGAAM_CACHE / f"{self.cfg.asr_model}.ckpt").unlink(missing_ok=True)
                self._model = self._load(gigaam)
            log.info("модель %s загружена за %.1f с на %s", self.cfg.asr_model, time.perf_counter() - t, self.device)
            self._remove_old_model()
        return self._model

    def _load(self, gigaam):
        return gigaam.load_model(self.cfg.asr_model, fp16_encoder=self.device == "cuda", device=self.device)

    def _remove_old_model(self) -> None:
        """Новая модель загрузилась и работает — старая больше не нужна (≈450 МБ)."""
        for name in OLD_MODEL_FILES:
            f = GIGAAM_CACHE / name
            if f.exists() and not name.startswith(self.cfg.asr_model):
                try:
                    f.unlink()
                    log.info("удалила старую модель: %s", name)
                except OSError as e:
                    log.warning("старая модель %s не удалилась: %s", name, e)

    def _prepare_model(self) -> None:
        """После обновления pal: скачать новую модель заранее, а не на первой записи."""
        if (GIGAAM_CACHE / f"{self.cfg.asr_model}.ckpt").exists() and not any(
            (GIGAAM_CACHE / n).exists() for n in OLD_MODEL_FILES
        ):
            return
        try:
            self._get_model()
        except Exception:  # noqa: BLE001  — нет интернета: попробуем снова на первой записи
            log.exception("новая модель распознавания")

    def _transcribe(self, path: Path, duration: float) -> tuple[str, list[dict]]:
        model = self._get_model()
        if duration and duration <= 25:
            res = model.transcribe(str(path), word_timestamps=True)
            if isinstance(res, dict):  # v4: две «головы», берём e2e — с пунктуацией
                res = res["e2e"]
            text = res.text
            segs = [{"start": 0.0, "end": duration, "text": text}] if text else []
            if res.words:
                segs = [{"start": res.words[0].start, "end": res.words[-1].end, "text": text}]
            return text, segs
        res = model.transcribe_longform(str(path), word_timestamps=False)
        if isinstance(res, dict):  # двухголовые модели (v4): берём e2e с пунктуацией
            res = res.get("e2e") or next(iter(res.values()))
        segs = [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text} for s in res.segments]
        return res.text, segs

    # --- циклы ---
    def _loop(self) -> None:
        self._prepare_model()
        # то, что зависло при прошлом выключении, — обратно в очередь
        me = self.cfg.device_id
        for r in self.store.by_status("processing_laptop"):
            if self.store.owner(r) in (None, me):
                self.store.update_auto(r["id"], status="queued_laptop")
        while True:
            # только свои записи и ничьи, и только если аудио уже здесь: запись, которую взял другой ПК,
            # обрабатывает он; аудио, которое ещё едет (с телефона или другого ПК), ждём
            items = [
                r for r in self.store.by_status("queued_laptop")
                if self.store.owner(r) in (None, me) and self._has_audio(r["id"])
            ]
            if not items:
                self._wake.wait(timeout=10)
                self._wake.clear()
                continue
            self._process(items[0])

    def _has_audio(self, rid: str) -> bool:
        name = self.store.audio_file(rid)
        return bool(name) and (AUDIO_DIR / name).exists()

    def _process(self, rec: dict) -> None:
        rid = rec["id"]
        name = self.store.audio_file(rid)
        path = AUDIO_DIR / name if name else None
        if not path or not path.exists():
            self.store.update_auto(rid, status="error", errorMessage="на ноуте нет аудиофайла")
            self.history.appendleft(f"{time.strftime('%H:%M')} ошибка: нет аудио ({rid[:8]})")
            return
        self.current = rid
        pb = {**(rec.get("processedBy") or {}), "device": self.cfg.device_id}  # «эту запись взял я»
        self.store.update_auto(rid, status="processing_laptop", errorMessage=None, processedBy=pb)
        t = time.perf_counter()
        try:
            text, segs = self._transcribe(path, rec.get("durationSec") or probe_duration(path))
            took = time.perf_counter() - t
            processed = {**pb, "transcript": "gigaam"}
            self.store.update_auto(rid, transcriptRaw=text, segments=segs, status="done", processedBy=processed)
            refresh_extras(self.store, rid)  # заголовок, пункты, цитата — сразу, без ИИ
            self.llm.kick()  # а потом ИИ сделает их лучше
            self.history.appendleft(
                f"{time.strftime('%H:%M')} {rec.get('durationSec', 0):.0f} с → {took:.1f} с: {text[:40]}…"
            )
            log.info("распознано %s за %.1f с", rid, took)
        except Exception as e:  # noqa: BLE001
            log.exception("ошибка распознавания %s", rid)
            self.store.update_auto(rid, status="error", errorMessage=f"GigaAM: {e}")
            self.history.appendleft(f"{time.strftime('%H:%M')} ошибка: {e}")
        finally:
            self.current = None

    def _inbox_loop(self) -> None:
        """Файлы, брошенные в data/inbox, становятся записями «с ноута»."""
        seen_sizes: dict[Path, int] = {}
        while True:
            for f in list(INBOX_DIR.iterdir()):
                if f.suffix.lower() not in AUDIO_EXT or not f.is_file():
                    continue
                size = f.stat().st_size
                if seen_sizes.get(f) != size:  # файл ещё копируется — ждём, пока размер перестанет меняться
                    seen_sizes[f] = size
                    continue
                seen_sizes.pop(f, None)
                try:
                    self.import_file(f, move=True)
                except Exception:
                    log.exception("не удалось импортировать %s", f)
            time.sleep(3)

    def import_file(self, src: Path, move: bool = False) -> str:
        rid = str(uuid.uuid4())
        dest = AUDIO_DIR / f"{rid}{src.suffix.lower()}"
        created = int(src.stat().st_mtime * 1000)
        (shutil.move if move else shutil.copy2)(str(src), str(dest))
        t = now_ms()
        fields = {
            "createdAt": created,
            "sourceDevice": "laptop",
            "durationSec": probe_duration(dest),
            "status": "queued_laptop",
            "processedBy": {"device": self.cfg.device_id},
        }
        self.store.upsert({"id": rid, **fields, "fieldTimes": {k: t for k in fields}, "manualFields": []})
        self.store.set_audio_file(rid, dest.name)
        self.history.appendleft(f"{time.strftime('%H:%M')} новый файл: {src.name}")
        self.kick()
        return rid
