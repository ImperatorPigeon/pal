"""SQLite-хранилище и слияние записей по полям.

Правило слияния (одинаковое на телефоне и ноуте):
- у каждого поля своё время изменения (field_times);
- поле, которое правили руками (manual), побеждает автоматическое, даже если оно старше;
- иначе побеждает более позднее изменение.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from typing import Any

from .config import DB_PATH

# поле API -> (колонка, json?)
FIELDS: dict[str, tuple[str, bool]] = {
    "createdAt": ("created_at", False),
    "sourceDevice": ("source_device", False),
    "durationSec": ("duration_sec", False),
    "language": ("language", False),
    "transcriptRaw": ("transcript_raw", False),
    "transcriptClean": ("transcript_clean", False),
    "transcriptEdited": ("transcript_edited", False),
    "segments": ("segments", True),
    "moments": ("moments", True),
    "title": ("title", False),
    "bullets": ("bullets", True),
    "quotes": ("quotes", True),
    "status": ("status", False),
    "processedBy": ("processed_by", True),
    "errorMessage": ("error_message", False),
    "deleted": ("deleted", False),
}

# какое «ручное» поле защищает какие поля данных
MANUAL_GUARDS: dict[str, list[str]] = {
    "title": ["title"],
    "transcript": ["transcriptEdited"],
    "bullets": ["bullets"],
    "quotes": ["quotes"],
}

DEFAULTS: dict[str, Any] = {
    "createdAt": 0,
    "sourceDevice": "phone",
    "durationSec": 0,
    "language": "ru",
    "transcriptRaw": "",
    "transcriptClean": "",
    "transcriptEdited": None,
    "segments": [],
    "moments": [],
    "title": "",
    "bullets": [],
    "quotes": [],
    "status": "recorded",
    "processedBy": {},
    "errorMessage": None,
    "deleted": 0,
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS recordings (
  id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL DEFAULT 0,
  source_device TEXT NOT NULL DEFAULT 'phone',
  duration_sec REAL NOT NULL DEFAULT 0,
  language TEXT NOT NULL DEFAULT 'ru',
  audio_file TEXT,
  transcript_raw TEXT NOT NULL DEFAULT '',
  transcript_clean TEXT NOT NULL DEFAULT '',
  transcript_edited TEXT,
  segments TEXT NOT NULL DEFAULT '[]',
  moments TEXT NOT NULL DEFAULT '[]',
  title TEXT NOT NULL DEFAULT '',
  bullets TEXT NOT NULL DEFAULT '[]',
  quotes TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'recorded',
  processed_by TEXT NOT NULL DEFAULT '{}',
  error_message TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  field_times TEXT NOT NULL DEFAULT '{}',
  manual_fields TEXT NOT NULL DEFAULT '[]',
  server_updated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rec_server_updated ON recordings(server_updated);
CREATE TABLE IF NOT EXISTS dictionary (
  id TEXT PRIMARY KEY NOT NULL,
  word TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
"""


def now_ms() -> int:
    return int(time.time() * 1000)


def merge(local: dict, incoming: dict) -> dict:
    """Возвращает результат слияния двух записей (формат API).

    1. Список ручных полей (manualFields) сам сливается как поле: побеждает более свежий.
    2. Поле под ручной защитой берётся с той стороны, где оно помечено ручным.
    3. Остальные поля — кто позже изменил, тот и прав.
    Тот же алгоритм на телефоне: app/src/sync/merge.ts.
    """
    lt, it = local.get("fieldTimes", {}), incoming.get("fieldTimes", {})
    lm, im = set(local.get("manualFields", [])), set(incoming.get("manualFields", []))
    out = dict(local)
    times = dict(lt)

    if "manualFields" in incoming and (it.get("manualFields", 0) > lt.get("manualFields", 0) or not local):
        manual = im
        times["manualFields"] = it.get("manualFields", 0)
    else:
        manual = lm
    guarded = {f for m in manual for f in MANUAL_GUARDS.get(m, [])}
    guard_l = {f for m in lm for f in MANUAL_GUARDS.get(m, [])}
    guard_i = {f for m in im for f in MANUAL_GUARDS.get(m, [])}

    for f in FIELDS:
        if f not in incoming:
            continue
        newer = it.get(f, 0) > lt.get(f, 0) or f not in local
        if f in guarded and (f in guard_l) != (f in guard_i):
            take = f in guard_i
        else:
            take = newer
        if take:
            out[f] = incoming[f]
            times[f] = it.get(f, 0)
    out["fieldTimes"] = times
    out["manualFields"] = sorted(manual)
    return out


class Store:
    def __init__(self, path=DB_PATH):
        self._lock = threading.RLock()
        self._db = sqlite3.connect(str(path), check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.executescript("PRAGMA journal_mode=WAL;" + SCHEMA)

    # --- записи ---
    def _row_to_api(self, r: sqlite3.Row) -> dict:
        out: dict[str, Any] = {"id": r["id"]}
        for f, (col, is_json) in FIELDS.items():
            v = r[col]
            out[f] = json.loads(v) if is_json else v
        out["fieldTimes"] = json.loads(r["field_times"])
        out["manualFields"] = json.loads(r["manual_fields"])
        out["hasAudio"] = bool(r["audio_file"])
        out["serverUpdated"] = r["server_updated"]
        return out

    def get(self, rid: str) -> dict | None:
        with self._lock:
            r = self._db.execute("SELECT * FROM recordings WHERE id = ?", (rid,)).fetchone()
            return self._row_to_api(r) if r else None

    def audio_file(self, rid: str) -> str | None:
        with self._lock:
            r = self._db.execute("SELECT audio_file FROM recordings WHERE id = ?", (rid,)).fetchone()
            return r["audio_file"] if r else None

    def set_audio_file(self, rid: str, name: str | None) -> None:
        with self._lock:
            self._db.execute(
                "UPDATE recordings SET audio_file = ?, server_updated = ? WHERE id = ?", (name, now_ms(), rid)
            )
            self._db.commit()

    def _write(self, rec: dict) -> None:
        cols = ["id"] + [c for c, _ in FIELDS.values()] + ["field_times", "manual_fields", "server_updated"]
        vals: list[Any] = [rec["id"]]
        for f, (_, is_json) in FIELDS.items():
            v = rec.get(f, DEFAULTS[f])
            vals.append(json.dumps(v, ensure_ascii=False) if is_json else v)
        vals += [json.dumps(rec.get("fieldTimes", {})), json.dumps(rec.get("manualFields", [])), now_ms()]
        marks = ",".join("?" * len(cols))
        updates = ",".join(f"{c}=excluded.{c}" for c in cols[1:])
        self._db.execute(
            f"INSERT INTO recordings ({','.join(cols)}) VALUES ({marks}) ON CONFLICT(id) DO UPDATE SET {updates}",
            vals,
        )
        self._db.commit()

    def upsert(self, incoming: dict) -> dict:
        """Слить пришедшую с телефона запись с той, что есть на ноуте."""
        with self._lock:
            local = self.get(incoming["id"])
            merged = merge(local, incoming) if local else {**merge({}, incoming), "id": incoming["id"]}
            for f, d in DEFAULTS.items():
                merged.setdefault(f, d)
            if local and all(merged.get(k) == local.get(k) for k in (*FIELDS, "fieldTimes", "manualFields")):
                # ничего нового — не трогаем server_updated, иначе ПК будут вечно пересылать запись друг другу
                return local
            self._write(merged)
            return self.get(incoming["id"])  # type: ignore[return-value]

    def update_auto(self, rid: str, **fields: Any) -> dict | None:
        """Изменение от самого ноута (GigaAM и т.п.): ставим свежее время полям."""
        with self._lock:
            rec = self.get(rid)
            if not rec:
                return None
            t = now_ms()
            patch = {"id": rid, "fieldTimes": {k: t for k in fields}, "manualFields": [], **fields}
            return self.upsert(patch)

    def changed_since(self, since: int) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM recordings WHERE server_updated > ? ORDER BY server_updated", (since,)
            ).fetchall()
            return [self._row_to_api(r) for r in rows]

    def by_status(self, *statuses: str) -> list[dict]:
        with self._lock:
            marks = ",".join("?" * len(statuses))
            rows = self._db.execute(
                f"SELECT * FROM recordings WHERE deleted = 0 AND status IN ({marks}) ORDER BY created_at",
                statuses,
            ).fetchall()
            return [self._row_to_api(r) for r in rows]

    def owner(self, rec: dict) -> str | None:
        """Какой ПК взял запись в обработку (processedBy.device). Пусто — ещё никто."""
        return (rec.get("processedBy") or {}).get("device")

    def all_active(self) -> list[dict]:
        """Все неудалённые записи, новые сверху (для окна на ноуте)."""
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM recordings WHERE deleted = 0 ORDER BY created_at DESC"
            ).fetchall()
            return [self._row_to_api(r) for r in rows]

    def counts(self) -> dict:
        with self._lock:
            total = self._db.execute("SELECT COUNT(*) FROM recordings WHERE deleted = 0").fetchone()[0]
            return {"total": total}

    # --- словарик ---
    def dictionary(self) -> list[dict]:
        with self._lock:
            rows = self._db.execute("SELECT id, word, updated_at, deleted FROM dictionary").fetchall()
            return [
                {"id": r["id"], "word": r["word"], "updatedAt": r["updated_at"], "deleted": bool(r["deleted"])}
                for r in rows
            ]

    def merge_dictionary(self, words: list[dict]) -> list[dict]:
        with self._lock:
            current = {w["id"]: w for w in self.dictionary()}
            for w in words:
                old = current.get(w["id"])
                if old is None or w["updatedAt"] > old["updatedAt"]:
                    self._db.execute(
                        "INSERT INTO dictionary (id, word, updated_at, deleted) VALUES (?,?,?,?) "
                        "ON CONFLICT(id) DO UPDATE SET word=excluded.word, updated_at=excluded.updated_at, "
                        "deleted=excluded.deleted",
                        (w["id"], w["word"], w["updatedAt"], int(bool(w.get("deleted")))),
                    )
            self._db.commit()
            return self.dictionary()

    def active_words(self) -> list[str]:
        return [w["word"] for w in self.dictionary() if not w["deleted"]]
