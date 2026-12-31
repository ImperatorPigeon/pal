"""API и страницы для окна pal на самом ноуте. Всё доступно только с 127.0.0.1.

GET   /app/...                              веб-интерфейс окна (server/pal_server/web)
GET   /local/api/recordings?q=              список (или поиск), новые сверху
GET   /local/api/recordings/{id}            одна запись
PATCH /local/api/recordings/{id}            ручная правка: {title} / {transcriptEdited} / {revertTranscript} / {deleted}
GET   /local/api/recordings/{id}/audio      аудио
POST  /local/api/recordings/{id}/reprocess  распознать заново (GigaAM)
POST  /local/api/record                     новая запись с микрофона ноута: multipart meta + audio
GET   /local/api/status                     Tailscale, очередь, модель
GET   /local/api/claude?ids=a,b             текст для Claude: одна запись — «саммари», несколько — «рефлексия»

Правки с ноута помечаются как ручные (manualFields) с текущим временем — телефон заберёт их
при следующей синхронизации, и правило слияния то же, что для правок с телефона.
"""
from __future__ import annotations

import json
import mimetypes
import os
import re
import shutil
import time
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from .config import AUDIO_DIR, Config, save_config
from .extract import refresh_extras
from .store import Store, now_ms
from .worker import Worker, probe_duration

WEB_DIR = Path(__file__).resolve().parent / "web"
MIN_SEC = 5  # записи короче не сохраняются (выключатель skip_short)

# те же шаблоны, что по умолчанию на телефоне (src/data/settings.ts)
TEMPLATE_SUMMARY = (
    "вот расшифровка моей голосовой заметки. исправь неправильно распознанные названия "
    "(словарик: {словарик}), выдели суть, задачи и даты."
)
TEMPLATE_REFLECTION = (
    "вот мои записи за период. какие темы повторяются, что меня беспокоит, что радует, какие решения я "
    "откладываю. выдели 3–5 цитат, которые лучше всего передают моё состояние."
)
MONTHS = ["Января", "Февраля", "Марта", "Апреля", "Мая", "Июня", "Июля", "Августа", "Сентября", "Октября",
          "Ноября", "Декабря"]


def local_only(request: Request) -> None:
    if not request.client or request.client.host != "127.0.0.1":
        raise HTTPException(404)


def _text(rec: dict) -> str:
    edited = rec.get("transcriptEdited")
    return edited if edited is not None else rec.get("transcriptRaw") or ""


def _autostart() -> bool:
    try:
        from .app_main import autostart_enabled

        return autostart_enabled()
    except Exception:  # noqa: BLE001
        return False


def _stamp(ms: int) -> str:
    t = time.localtime(ms / 1000)
    return f"[{t.tm_mday} {MONTHS[t.tm_mon - 1]} {t.tm_year}, {t.tm_hour:02d}:{t.tm_min:02d}]"


def register_local(app: FastAPI, store: Store, worker: Worker, cfg: Config, status: callable) -> None:  # type: ignore[valid-type]
    dep = [Depends(local_only)]

    # --- веб-интерфейс ---
    @app.get("/app", dependencies=dep)
    @app.get("/app/", dependencies=dep)
    def app_index():
        return FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-store"})

    @app.get("/app/{path:path}", dependencies=dep)
    def app_file(path: str):
        f = (WEB_DIR / path).resolve()
        if WEB_DIR not in f.parents or not f.is_file():
            raise HTTPException(404)
        mt = mimetypes.guess_type(f.name)[0]
        if f.suffix == ".js":
            mt = "text/javascript"
        return FileResponse(f, media_type=mt, headers={"Cache-Control": "no-store"})

    # --- данные ---
    @app.get("/local/api/recordings", dependencies=dep)
    def list_recordings(q: str = ""):
        recs = [r for r in store.all_active()]
        q = q.strip().lower()
        if q:
            recs = [r for r in recs if q in (r.get("title") or "").lower() or q in _text(r).lower()]
        return {"recordings": recs}

    @app.get("/local/api/recordings/{rid}", dependencies=dep)
    def get_one(rid: str):
        rec = store.get(rid)
        if not rec or rec.get("deleted"):
            raise HTTPException(404)
        return rec

    @app.patch("/local/api/recordings/{rid}", dependencies=dep)
    async def edit(rid: str, request: Request):
        rec = store.get(rid)
        if not rec:
            raise HTTPException(404)
        body = await request.json()
        t = now_ms()
        manual = set(rec.get("manualFields") or [])
        patch: dict = {"id": rid, "fieldTimes": {}}
        if "title" in body:
            patch["title"] = str(body["title"]).strip()
            patch["fieldTimes"]["title"] = t
            manual.add("title")
        if "transcriptEdited" in body:
            patch["transcriptEdited"] = body["transcriptEdited"]
            patch["fieldTimes"]["transcriptEdited"] = t
            manual.add("transcript")
        if body.get("revertTranscript"):
            patch["transcriptEdited"] = None
            patch["fieldTimes"]["transcriptEdited"] = t
            manual.discard("transcript")
        if body.get("deleted"):
            patch["deleted"] = 1
            patch["fieldTimes"]["deleted"] = t
        patch["manualFields"] = sorted(manual)
        patch["fieldTimes"]["manualFields"] = t
        merged = store.upsert(patch)
        if merged.get("deleted"):
            name = store.audio_file(rid)
            if name:
                (AUDIO_DIR / name).unlink(missing_ok=True)
                store.set_audio_file(rid, None)
        elif "transcriptEdited" in body or body.get("revertTranscript"):
            refresh_extras(store, rid)  # пункты и цитата — по исправленному тексту
            worker.llm.kick()  # ИИ перепишет заголовок и саммари по новому тексту
        return store.get(rid)

    # --- выключатели и другие ПК (окно pal → настройки) ---
    @app.get("/local/api/settings", dependencies=dep)
    def get_settings(request: Request):
        from .peers import this_code

        srv = getattr(request.app.state, "server", None)
        power = getattr(request.app.state, "power", None)
        peers = getattr(request.app.state, "peers", None)
        urls = srv.urls() if srv else []
        return {
            "deviceName": cfg.device_name,
            "lanAccess": cfg.lan_access,
            "lanUrls": [u for u in urls if "//100." not in u],
            "stayAwake": cfg.stay_awake_on_power,
            "powerState": power.state if power else "",
            "improvePhone": cfg.improve_phone,
            "autostart": _autostart(),
            "autoUpdate": cfg.auto_update,
            "skipShort": cfg.skip_short,
            "barReady": cfg.bar_ready,
            "meetingRec": cfg.meeting_rec,
            "code": this_code(cfg, urls),
            "peers": peers.list() if peers else [],
        }

    @app.put("/local/api/settings", dependencies=dep)
    async def put_settings(request: Request):
        body = await request.json()
        if "lanAccess" in body:
            cfg.lan_access = bool(body["lanAccess"])
        if "stayAwake" in body:
            cfg.stay_awake_on_power = bool(body["stayAwake"])
        if "improvePhone" in body:
            cfg.improve_phone = bool(body["improvePhone"])
        if "autoUpdate" in body:
            cfg.auto_update = bool(body["autoUpdate"])
        if "skipShort" in body:
            cfg.skip_short = bool(body["skipShort"])
        if "barReady" in body:
            cfg.bar_ready = bool(body["barReady"])
            if cfg.bar_ready and os.name == "nt":
                from .hotkey import spawn_bar

                spawn_bar(warm=True)  # если бар уже запущен — новый просто выйдет
        if "meetingRec" in body:
            cfg.meeting_rec = bool(body["meetingRec"])
            mgr = getattr(request.app.state, "hotkeys_meeting", None)
            if mgr:
                mgr.enable(cfg.meeting_rec)
        if "deviceName" in body and str(body["deviceName"]).strip():
            cfg.device_name = str(body["deviceName"]).strip()[:40]
        save_config(cfg)
        if "autostart" in body:
            from .app_main import set_autostart

            set_autostart(bool(body["autostart"]))
        srv = getattr(request.app.state, "server", None)
        if srv and "lanAccess" in body:
            srv.lan_changed()
        power = getattr(request.app.state, "power", None)
        if power and "stayAwake" in body:
            power.apply()
        up = getattr(request.app.state, "updater", None)
        if up and "autoUpdate" in body:
            up.check_now()
        return get_settings(request)

    @app.post("/local/api/peers", dependencies=dep)
    async def add_peer(request: Request):
        body = await request.json()
        peers = getattr(request.app.state, "peers", None)
        if not peers:
            raise HTTPException(503, "синк между ПК не запущен")
        try:
            p = peers.add(str(body.get("code", "")))
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        return {"id": p["id"], "name": p["name"]}

    # --- обновления с GitHub ---
    @app.get("/local/api/update", dependencies=dep)
    def update_info(request: Request):
        up = getattr(request.app.state, "updater", None)
        return up.info() if up else {"enabled": False, "state": "не запущено"}

    @app.post("/local/api/update/check", dependencies=dep)
    def update_check(request: Request):
        up = request.app.state.updater
        up.check()
        return up.info()

    @app.post("/local/api/update/install", dependencies=dep)
    def update_install(request: Request):
        up = request.app.state.updater
        up.install()
        return up.info()

    @app.post("/local/api/setup", dependencies=dep)
    def setup_command(request: Request):
        from .setup import install_command

        srv = getattr(request.app.state, "server", None)
        return install_command(request.app.state.setup_codes, srv.urls() if srv else [])

    @app.delete("/local/api/peers/{pid}", dependencies=dep)
    def remove_peer(pid: str, request: Request):
        peers = getattr(request.app.state, "peers", None)
        if peers:
            peers.remove(pid)
        return {"ok": True}

    @app.get("/local/api/llm", dependencies=dep)
    def llm_status():
        return {"model": cfg.llm_model, "state": worker.llm.state, "current": worker.llm.current}

    # --- горячая клавиша бара записи ---
    @app.get("/local/api/hotkey", dependencies=dep)
    def get_hotkey(request: Request):
        mgr = getattr(request.app.state, "hotkeys", None)
        mm = getattr(request.app.state, "hotkeys_meeting", None)
        return {"hotkey": cfg.hotkey, "error": mgr.error if mgr else "горячие клавиши не запущены",
                "meeting": cfg.hotkey_meeting, "meetingError": mm.error if mm else None}

    @app.put("/local/api/hotkey", dependencies=dep)
    async def put_hotkey(request: Request):
        body = await request.json()
        combo = str(body.get("hotkey", "")).lower().replace(" ", "")
        meeting = body.get("kind") == "meeting"
        mgr = getattr(request.app.state, "hotkeys_meeting" if meeting else "hotkeys", None)
        if not mgr:
            raise HTTPException(503, "горячие клавиши не запущены")
        err = mgr.set(combo)
        if err:
            raise HTTPException(400, err)
        if meeting:
            cfg.hotkey_meeting = combo
        else:
            cfg.hotkey = combo
        save_config(cfg)
        return {"hotkey": combo, "error": None}

    @app.get("/local/api/recordings/{rid}/audio", dependencies=dep)
    def audio(rid: str):
        name = store.audio_file(rid)
        if not name or not (AUDIO_DIR / name).exists():
            raise HTTPException(404)
        return FileResponse(AUDIO_DIR / name)

    @app.post("/local/api/recordings/{rid}/reprocess", dependencies=dep)
    def reprocess(rid: str):
        if not store.audio_file(rid):
            raise HTTPException(409, "нет аудио этой записи")
        rec = store.update_auto(rid, status="queued_laptop", errorMessage=None)
        worker.kick()
        return rec

    @app.post("/local/api/record", dependencies=dep)
    async def record(meta: str = Form("{}"), audio: UploadFile = File(...)):
        m = json.loads(meta or "{}")
        rid = str(uuid.uuid4())
        ext = ".m4a"
        if audio.filename and "." in audio.filename:
            ext = "." + re.sub(r"[^a-z0-9]", "", audio.filename.rsplit(".", 1)[-1].lower())[:5]
        dest = AUDIO_DIR / f"{rid}{ext}"
        with dest.open("wb") as f:
            shutil.copyfileobj(audio.file, f)
        dur = float(m.get("durationSec") or probe_duration(dest))
        if cfg.skip_short and dur < MIN_SEC:
            dest.unlink(missing_ok=True)  # случайное нажатие — не сохраняем
            return {"skipped": True}
        t = now_ms()
        fields = {
            "createdAt": int(m.get("createdAt") or t),
            "sourceDevice": "laptop",
            "durationSec": dur,
            "moments": [float(x) for x in m.get("moments") or []],
            "status": "queued_laptop",
            # записано здесь — здесь и обрабатываем; kind — вид записи (митинг = микрофон + звук компа)
            "processedBy": {"device": cfg.device_id, **({"kind": "meeting"} if m.get("kind") == "meeting" else {})},
        }
        store.upsert({"id": rid, **fields, "fieldTimes": {k: t for k in fields}, "manualFields": []})
        store.set_audio_file(rid, dest.name)
        worker.history.appendleft(f"{time.strftime('%H:%M')} запись с ноута {fields['durationSec']:.0f} с")
        worker.kick()
        return store.get(rid)

    @app.get("/local/api/status", dependencies=dep)
    def get_status():
        return {
            **status(),
            "queue": worker.queue_length(),
            "processing": worker.current,
            "model": cfg.asr_model,
            "device": worker.device,
            "history": list(worker.history)[:10],
        }

    @app.get("/local/api/claude", dependencies=dep)
    def claude_text(ids: str):
        recs = [store.get(i) for i in ids.split(",") if i]
        recs = sorted([r for r in recs if r and _text(r).strip()], key=lambda r: r["createdAt"])
        if not recs:
            raise HTTPException(404, "нет текста")
        words = store.active_words()
        template = TEMPLATE_SUMMARY if len(recs) == 1 else TEMPLATE_REFLECTION
        if words:
            head = template.replace("{словарик}", ", ".join(words))
        else:
            head = re.sub(r"\s*\(словарик:\s*\{словарик\}\)", "", template).replace("{словарик}", "")
        body = "\n\n".join(f"{_stamp(r['createdAt'])}\n{_text(r)}" for r in recs)
        return {"text": f"{head}\n\n{body}"}
