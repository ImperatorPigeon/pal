"""ИИ на ноуте (Ollama, локально): заголовок, саммари-пункты и цитата для записей.

Ollama слушает только 127.0.0.1:11434 — наружу ничего не уходит.
- Заголовок 3–6 слов и 2–4 пункта (суть) пишет модель.
- Цитаты: предложения нумеруются, модель возвращает только номера — текст берётся из расшифровки как есть.
- Ручные правки не трогаем (update_auto + manualFields), закреплённые цитаты и цитату «момента» оставляем.
- Если текст поменяли (правка расшифровки), запись обрабатывается заново.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
import urllib.error
import urllib.request

from .extract import extract_extras, sentences, tidy

log = logging.getLogger("pal.llm")

OLLAMA = "http://127.0.0.1:11434"
MAX_CHARS = 14000  # ~8k токенов контекста; длиннее (митинг) — читаем по частям, см. _digest

SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "summary": {"type": "array", "items": {"type": "string"}},
        "quotes": {"type": "array", "items": {"type": "integer"}},
    },
    "required": ["title", "summary", "quotes"],
}

PROMPT = """Это расшифровка моей голосовой заметки на русском, разбитая на пронумерованные предложения.
Расшифровка автоматическая, в ней бывают ошибки распознавания — понимай по смыслу.

{numbered}

Ответь строго JSON:
- "title": заголовок заметки из 3–6 слов, по сути, как название заметки в телефоне. Без кавычек и точки в конце.
- "summary": 2–4 коротких пункта — суть: о чём речь, что решила или поняла, задачи и даты, если есть. Каждый пункт до 15 слов, своими словами, от первого лица, без воды.
- "quotes": номера 1–2 предложений, которые лучше всего передают мысль или настроение (живые, от первого лица). Только номера из списка.
{words}Пиши по-русски."""


# митинг: говорят несколько человек, поэтому не «от первого лица»
PROMPT_MEETING = """Это расшифровка рабочего созвона или разговора на русском, разбитая на пронумерованные предложения.
Говорят несколько человек, кто именно — не отмечено. Расшифровка автоматическая, в ней бывают ошибки — понимай по смыслу.

{numbered}

Ответь строго JSON:
- "title": заголовок из 3–6 слов — о чём был разговор. Без кавычек и точки в конце.
- "summary": 3–6 коротких пунктов: что обсудили, что решили, кто что должен сделать и к какому сроку, если это сказано. Каждый пункт до 20 слов. Не выдумывай имена и сроки, которых нет в тексте.
- "quotes": номера 1–2 самых важных предложений. Только номера из списка.
{words}Пиши по-русски."""

PROMPT_PART = """Это часть {part} из {total} длинной расшифровки на русском. Расшифровка автоматическая, понимай по смыслу.

{text}

Ответь строго JSON: "points" — 3–8 коротких пунктов: что обсуждали, что решили, задачи, сроки. Только то, что есть в тексте. Пиши по-русски."""
PART_SCHEMA = {
    "type": "object",
    "properties": {"points": {"type": "array", "items": {"type": "string"}}},
    "required": ["points"],
}


def text_of(rec: dict) -> str:
    edited = rec.get("transcriptEdited")
    return (edited if edited is not None else rec.get("transcriptRaw") or "").strip()


def text_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def available(model: str) -> bool:
    """Ollama запущена и модель скачана."""
    try:
        with urllib.request.urlopen(f"{OLLAMA}/api/tags", timeout=3) as r:
            tags = json.load(r)
        return any(m.get("name") == model or m.get("model") == model for m in tags.get("models", []))
    except (OSError, ValueError):
        return False


def _chat(model: str, prompt: str, schema: dict = SCHEMA) -> dict:
    body = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": False,
        "think": False,
        "format": schema,
        "keep_alive": "10m",
        "options": {"temperature": 0.2, "num_ctx": 8192},
    }
    req = urllib.request.Request(
        f"{OLLAMA}/api/chat", data=json.dumps(body).encode("utf-8"), headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=600) as r:
        res = json.load(r)
    return json.loads(res["message"]["content"])


def _clean_title(t: str) -> str:
    t = " ".join(str(t).replace("\n", " ").split()).strip(" «»\"'.").rstrip(".!")
    words = t.split()
    if len(words) > 8:
        t = " ".join(words[:8])
    return t[:1].upper() + t[1:] if t else t


def _digest(model: str, sents: list[str]) -> list[str]:
    """Длинная запись не влезает в модель целиком: читаем по частям и возвращаем пункты всех частей по порядку."""
    parts: list[str] = [""]
    for s in sents:
        if parts[-1] and len(parts[-1]) + len(s) > MAX_CHARS:
            parts.append("")
        parts[-1] += s + " "
    points: list[str] = []
    for i, part in enumerate(parts):
        out = _chat(model, PROMPT_PART.format(part=i + 1, total=len(parts), text=part[:MAX_CHARS]), PART_SCHEMA)
        points += [" ".join(str(p).split())[:300] for p in out.get("points") or [] if str(p).strip()][:8]
    # очень длинная запись: пункты тоже должны влезть
    while sum(map(len, points)) > MAX_CHARS and len(points) > 1:
        points = points[::2]
    return points


def process(store, rid: str, model: str, words: list[str], device: str) -> bool:
    """Обработать одну запись. True — записали результат."""
    rec = store.get(rid)
    if not rec or rec.get("deleted"):
        return False
    text = text_of(rec)
    if not text:
        return False
    meeting = (rec.get("processedBy") or {}).get("kind") == "meeting"
    sents = sentences(text)
    if not sents:
        return False
    hint = f"Названия пиши так, как в моём словарике: {', '.join(words[:60])}.\n" if words else ""
    t = time.perf_counter()
    long = len(text) > MAX_CHARS
    lines = _digest(model, [s.text.strip() for s in sents]) if long else [s.text.strip() for s in sents]
    numbered = "\n".join(f"{i + 1}. {x}" for i, x in enumerate(lines))
    out = _chat(model, (PROMPT_MEETING if meeting else PROMPT).format(numbered=numbered, words=hint))
    if long:  # номера относятся к пунктам, а не к словам из записи — цитату выберет extract_extras
        out["quotes"] = []
    took = time.perf_counter() - t

    title = _clean_title(out.get("title") or "")
    bullets = [tidy(" ".join(str(b).split()), 25) for b in out.get("summary") or [] if str(b).strip()][:6 if meeting else 4]
    picked = []
    for n in out.get("quotes") or []:
        if isinstance(n, int) and 1 <= n <= len(sents) and n - 1 not in picked:
            picked.append(n - 1)
    llm_quotes = [{"text": tidy(sents[i].text), "pinned": False, "source": "llm"} for i in picked[:2]]

    # цитата «момента» (я нажала кнопку) важнее и остаётся первой; закреплённые — всегда
    edited = rec.get("transcriptEdited") is not None
    base = extract_extras(
        text, [] if edited else rec.get("segments") or [], rec.get("moments") or [], rec.get("durationSec") or 0
    )
    moment_q = [q for q in base["quotes"] if q.get("source") == "moment"]
    pinned = [q for q in rec.get("quotes") or [] if q.get("pinned")]
    quotes: list[dict] = []
    for q in pinned + moment_q + (base["quotes"] if long else llm_quotes):
        if all(q["text"] != x["text"] for x in quotes):
            quotes.append(q)

    manual = set(rec.get("manualFields") or [])
    patch: dict = {}
    if title and "title" not in manual:
        patch["title"] = title
    if bullets and "bullets" not in manual:
        patch["bullets"] = bullets
    if "quotes" not in manual:
        patch["quotes"] = quotes
    pb = rec.get("processedBy") or {}
    patch["processedBy"] = {**pb, "extras": "laptop_llm", "llmText": text_hash(text), "device": device}
    store.update_auto(rid, **patch)
    log.info("ИИ: %s за %.1f с → %s", rid[:8], took, title)
    return True


def needs_llm(rec: dict, me: str) -> bool:
    # запись, которую взял другой ПК, обрабатывает он (результат придёт синхронизацией)
    if (rec.get("processedBy") or {}).get("device") not in (None, me):
        return False
    if rec.get("deleted") or rec.get("status") in ("queued_laptop", "processing_laptop", "transcribing", "recorded"):
        return False
    text = text_of(rec)
    if not text:
        return False
    pb = rec.get("processedBy") or {}
    return pb.get("extras") != "laptop_llm" or pb.get("llmText") != text_hash(text)


class LlmWorker:
    """Фоновый поток: по очереди прогоняет через ИИ все записи, которым он нужен (новые сверху)."""

    def __init__(self, store, cfg):
        self.store = store
        self.cfg = cfg
        self.model = cfg.llm_model
        self.current: str | None = None
        self.state = "ждёт"  # для окна pal: «ждёт», «нет Ollama», «нет модели», «работает»
        self._wake = threading.Event()
        self._failed: dict[str, int] = {}  # id → сколько раз не получилось (чтобы не крутить вечно)

    def start(self) -> None:
        threading.Thread(target=self._loop, name="pal-llm", daemon=True).start()

    def kick(self) -> None:
        self._wake.set()

    def _loop(self) -> None:
        time.sleep(5)
        while True:
            try:
                did = self._step()
            except Exception:  # noqa: BLE001
                log.exception("ИИ: ошибка цикла")
                did = False
            if not did:
                self._wake.wait(timeout=20)
                self._wake.clear()

    def _step(self) -> bool:
        me = self.cfg.device_id
        todo = [r for r in self.store.all_active() if needs_llm(r, me) and self._failed.get(r["id"], 0) < 3]
        if not todo:
            self.state = "ждёт"
            return False
        if not available(self.model):
            self.state = "нет Ollama или модели"
            return False
        rec = todo[0]
        self.current = rec["id"]
        self.state = "работает"
        try:
            process(self.store, rec["id"], self.model, self.store.active_words(), me)
            self._failed.pop(rec["id"], None)
        except (OSError, ValueError, KeyError, urllib.error.URLError) as e:
            self._failed[rec["id"]] = self._failed.get(rec["id"], 0) + 1
            log.warning("ИИ: не получилось %s: %s", rec["id"][:8], e)
        finally:
            self.current = None
        return True
