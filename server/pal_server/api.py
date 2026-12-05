"""HTTP API для телефона. Все запросы — с заголовком Authorization: Bearer <pairing_token>.

GET  /health                     статус, длина очереди (без токена отвечает только {ok})
POST /recordings                 multipart: meta (JSON записи) + audio (файл) — создать/слить
GET  /recordings?since=<ms>      что изменилось на ноуте после отметки since (время ноута)
GET  /recordings/{id}            одна запись
GET  /recordings/{id}/audio      аудиофайл
PATCH /recordings/{id}           JSON записи (поля + fieldTimes + manualFields) — слить
POST /recordings/{id}/reprocess  перераспознать на ноуте (GigaAM)
GET  /dictionary                 словарик
PUT  /dictionary                 слить словарик телефона, вернуть общий

GET  /local/pair                 страница с QR для сопряжения — только с самого ноута (127.0.0.1)
"""
from __future__ import annotations

import base64
import io
import json
import secrets
import shutil

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse

from . import __version__
from .config import AUDIO_DIR, Config
from .store import Store, now_ms
from .worker import Worker


def create_app(store: Store, worker: Worker, cfg: Config, pairing_url: callable) -> FastAPI:  # type: ignore[valid-type]
    app = FastAPI(title="pal", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)

    def auth(authorization: str = Header(default="")) -> None:
        token = authorization.removeprefix("Bearer ").strip()
        if not secrets.compare_digest(token, cfg.pairing_token):
            raise HTTPException(401, "bad token")

    @app.get("/health")
    def health(authorization: str = Header(default="")):
        ok_token = secrets.compare_digest(authorization.removeprefix("Bearer ").strip(), cfg.pairing_token)
        if not ok_token:
            return {"ok": True}
        return {
            "ok": True,
            "version": __version__,
            "queue": worker.queue_length(),
            "processing": worker.current,
            "model": cfg.asr_model,
            "device": worker.device,
            "now": now_ms(),
        }

    @app.post("/recordings", dependencies=[Depends(auth)])
    async def upload(meta: str = Form(...), audio: UploadFile | None = File(default=None)):
        rec = json.loads(meta)
        rid = rec.get("id")
        if not rid or "/" in rid or "\\" in rid or ".." in rid:
            raise HTTPException(400, "bad id")
        merged = store.upsert(rec)
        if audio is not None and not store.audio_file(rid):
            ext = ".m4a"
            if audio.filename and "." in audio.filename:
                ext = "." + audio.filename.rsplit(".", 1)[-1].lower()[:5]
            dest = AUDIO_DIR / f"{rid}{ext}"
            with dest.open("wb") as f:
                shutil.copyfileobj(audio.file, f)
            store.set_audio_file(rid, dest.name)
            merged = store.get(rid)
        if merged and merged.get("status") == "queued_laptop":
            worker.kick()
        worker.llm.kick()
        return {"recording": merged, "now": now_ms()}

    @app.get("/recordings", dependencies=[Depends(auth)])
    def changed(since: int = 0):
        t = now_ms()
        return {"recordings": store.changed_since(since), "now": t}

    @app.get("/recordings/{rid}", dependencies=[Depends(auth)])
    def get_one(rid: str):
        rec = store.get(rid)
        if not rec:
            raise HTTPException(404)
        return rec

    @app.get("/recordings/{rid}/audio", dependencies=[Depends(auth)])
    def get_audio(rid: str):
        name = store.audio_file(rid)
        if not name or not (AUDIO_DIR / name).exists():
            raise HTTPException(404)
        return FileResponse(AUDIO_DIR / name, filename=name)

    @app.patch("/recordings/{rid}", dependencies=[Depends(auth)])
    async def patch(rid: str, request: Request):
        body = await request.json()
        body["id"] = rid
        if not store.get(rid):
            raise HTTPException(404, "сначала загрузи запись через POST /recordings")
        merged = store.upsert(body)
        if merged.get("deleted"):
            name = store.audio_file(rid)
            if name:
                (AUDIO_DIR / name).unlink(missing_ok=True)
                store.set_audio_file(rid, None)
        worker.llm.kick()
        return {"recording": store.get(rid), "now": now_ms()}

    @app.post("/recordings/{rid}/reprocess", dependencies=[Depends(auth)])
    def reprocess(rid: str):
        if not store.get(rid):
            raise HTTPException(404)
        if not store.audio_file(rid):
            raise HTTPException(409, "на ноуте нет аудио этой записи")
        rec = store.update_auto(rid, status="queued_laptop", errorMessage=None)
        worker.kick()
        return {"recording": rec, "now": now_ms()}

    @app.get("/dictionary", dependencies=[Depends(auth)])
    def get_dictionary():
        return {"words": store.dictionary()}

    @app.put("/dictionary", dependencies=[Depends(auth)])
    async def put_dictionary(request: Request):
        body = await request.json()
        return {"words": store.merge_dictionary(body.get("words", []))}

    # --- локальная страница сопряжения (секрет внутри — только для 127.0.0.1) ---
    @app.get("/local/pair", response_class=HTMLResponse)
    def pair_page(request: Request):
        if not request.client or request.client.host != "127.0.0.1":
            raise HTTPException(404)
        url = pairing_url()
        if not url:
            return HTMLResponse(
                "<meta charset=utf-8><body style='font:20px sans-serif;padding:40px'>"
                "Tailscale не найден. Запусти Tailscale и войди в аккаунт — QR появится здесь.</body>"
            )
        import qrcode

        payload = json.dumps({"pal": 1, "url": url, "token": cfg.pairing_token})
        img = qrcode.make(payload, box_size=10, border=2)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode()
        return HTMLResponse(
            f"""<!doctype html><meta charset=utf-8><title>pal — сопряжение</title>
<body style="margin:0;background:#000;color:#fff;font:16px -apple-system,Segoe UI,sans-serif;
display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:20px">
<div style="background:#fff;padding:24px;border-radius:32px"><img src="data:image/png;base64,{b64}" width=360></div>
<div>pal на телефоне → Настройки → Ноут → «подключить», и наведи камеру на код</div>
<div style="color:#888">{url}</div></body>"""
        )

    from .local_api import register_local

    register_local(app, store, worker, cfg, lambda: {"pairingUrl": pairing_url()})
    return app
