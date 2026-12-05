"""Синхронизация между ПК с pal (например, ноут ↔ комп).

Каждый ПК — такой же сервер, как для телефона, и разговаривает с другим ПК тем же API (тот же ключ, что в QR).
Подключение: в окне pal → настройки → «Другие ПК» копируешь «код этого ПК» и вставляешь на другом ПК.

Раз в 30 с с каждым ПК, который на связи (домашняя сеть, раздача или Tailscale — какой адрес ответит):
- отправляем свои изменения (POST /recordings, с аудио, если у него его нет);
- забираем его изменения (GET /recordings?since=...), докачиваем аудио;
- сливаем словарик.
Записи сливаются тем же правилом, что с телефоном, так что порядок неважен. Кто какую запись обрабатывает —
решает processedBy.device: чужие записи ПК не трогает, только получает результат.
"""
from __future__ import annotations

import base64
import json
import logging
import re
import threading
import time
from pathlib import Path

import httpx

from .config import AUDIO_DIR, DATA_DIR, Config, save_config
from .store import Store

log = logging.getLogger("pal.peers")
STATE_PATH = DATA_DIR / "peers_state.json"  # курсоры синхронизации (часто меняются — отдельно от config.json)
WIRE_SKIP = ("hasAudio", "serverUpdated")


def this_code(cfg: Config, urls: list[str]) -> str:
    """«Код этого ПК» для подключения на другом ПК."""
    data = {"pal": 1, "id": cfg.device_id, "name": cfg.device_name, "urls": urls, "token": cfg.pairing_token}
    return base64.urlsafe_b64encode(json.dumps(data, ensure_ascii=False).encode("utf-8")).decode("ascii")


def parse_code(code: str) -> dict:
    code = re.sub(r"\s+", "", code)
    try:
        data = json.loads(base64.urlsafe_b64decode(code + "=" * (-len(code) % 4)).decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        raise ValueError("это не код pal") from e
    if data.get("pal") != 1 or not data.get("token") or not data.get("urls"):
        raise ValueError("это не код pal")
    return data


class PeerSync:
    def __init__(self, store: Store, cfg: Config, worker, urls):
        self.store = store
        self.cfg = cfg
        self.worker = worker
        self.urls = urls  # адреса этого ПК — чтобы представиться другому
        self.status: dict[str, dict] = {}  # id → {online, url, lastSync, error}
        self._wake = threading.Event()
        self._lock = threading.Lock()
        try:
            self._state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self._state = {}

    # --- управление списком ---
    def add(self, code: str, check: bool = True) -> dict:
        """check=True — подключаем вручную: проверяем связь и представляемся тому ПК (синк в обе стороны).
        check=False — тот ПК сам представился нам (/peers/hello)."""
        data = parse_code(code)
        if data.get("id") == self.cfg.device_id:
            raise ValueError("это код этого же ПК — его надо вставить на другом")
        peer = {"id": data.get("id"), "name": data.get("name") or "ПК", "urls": data["urls"], "token": data["token"]}
        if check:
            url, health = self._reach(peer)
            if not url:
                raise ValueError("тот ПК сейчас не отвечает — проверь, что pal на нём запущен и вы в одной сети или в Tailscale")
            peer["id"] = (health.get("pc") or {}).get("id") or peer["id"]
            if peer["id"] == self.cfg.device_id:
                raise ValueError("это код этого же ПК — его надо вставить на другом")
            try:
                httpx.post(f"{url}/peers/hello", headers=self._auth(peer), timeout=10,
                           json={"code": this_code(self.cfg, self.urls())})
            except httpx.HTTPError:
                pass  # не страшно: синк всё равно идёт в обе стороны от нас
        with self._lock:
            self.cfg.peers = [p for p in self.cfg.peers if p.get("id") != peer["id"]] + [peer]
            save_config(self.cfg)
        log.info("подключён ПК «%s» (%s)", peer["name"], "вручную" if check else "он сам представился")
        self.kick()
        return peer

    def remove(self, pid: str) -> None:
        with self._lock:
            self.cfg.peers = [p for p in self.cfg.peers if p.get("id") != pid]
            save_config(self.cfg)
        self.status.pop(pid, None)
        self._state.pop(pid, None)
        self._save_state()

    def list(self) -> list[dict]:
        return [
            {"id": p["id"], "name": p.get("name"), **self.status.get(p["id"], {"online": False})}
            for p in self.cfg.peers
        ]

    # --- цикл ---
    def start(self) -> None:
        threading.Thread(target=self._loop, name="pal-peers", daemon=True).start()

    def kick(self) -> None:
        self._wake.set()

    def _loop(self) -> None:
        time.sleep(5)
        while True:
            for peer in list(self.cfg.peers):
                try:
                    self._sync(peer)
                except Exception as e:  # noqa: BLE001
                    log.warning("синк с %s: %s", peer.get("name"), e)
                    self.status[peer["id"]] = {**self.status.get(peer["id"], {}), "online": False, "error": str(e)[:120]}
            self._wake.wait(timeout=30)
            self._wake.clear()

    def _reach(self, peer: dict) -> tuple[str | None, dict]:
        """Первый адрес, по которому ПК отвечает и принимает ключ (сначала прямые, потом Tailscale)."""
        urls = sorted(peer.get("urls") or [], key=lambda u: "100." in u)  # 100.x — Tailscale, он последним
        for url in urls:
            try:
                r = httpx.get(f"{url}/health", headers=self._auth(peer), timeout=3)
                h = r.json()
                if h.get("version"):
                    return url, h
            except (httpx.HTTPError, ValueError):
                continue
        return None, {}

    @staticmethod
    def _auth(peer: dict) -> dict:
        return {"Authorization": f"Bearer {peer['token']}"}

    def _save_state(self) -> None:
        try:
            STATE_PATH.write_text(json.dumps(self._state), encoding="utf-8")
        except OSError:
            pass

    def _sync(self, peer: dict) -> None:
        url, health = self._reach(peer)
        pid = peer["id"]
        if not url:
            self.status[pid] = {**self.status.get(pid, {}), "online": False, "error": None}
            return
        # адреса другого ПК меняются (дом / раздача / Tailscale) — запоминаем свежие
        if health.get("urls") and sorted(health["urls"]) != sorted(peer.get("urls") or []):
            with self._lock:
                peer["urls"] = list(dict.fromkeys(health["urls"] + (peer.get("urls") or [])))[:8]
                save_config(self.cfg)
        if (health.get("pc") or {}).get("name"):
            peer["name"] = health["pc"]["name"]
        st = self._state.setdefault(pid, {"push": 0, "pull": 0})
        with httpx.Client(base_url=url, headers=self._auth(peer), timeout=60) as c:
            # 1. отправить своё
            pushed = 0
            for rec in self.store.changed_since(st["push"]):
                wire = {k: v for k, v in rec.items() if k not in WIRE_SKIP}
                res = c.post("/recordings", data={"meta": json.dumps(wire, ensure_ascii=False)})
                res.raise_for_status()
                theirs = res.json().get("recording") or {}
                name = self.store.audio_file(rec["id"])
                if not theirs.get("hasAudio") and not rec.get("deleted") and name and (AUDIO_DIR / name).exists():
                    with (AUDIO_DIR / name).open("rb") as f:
                        c.post("/recordings", data={"meta": json.dumps(wire, ensure_ascii=False)},
                               files={"audio": (name, f, "application/octet-stream")}, timeout=300).raise_for_status()
                st["push"] = max(st["push"], rec.get("serverUpdated") or 0)
                pushed += 1
            # 2. забрать его изменения
            res = c.get("/recordings", params={"since": st["pull"]})
            res.raise_for_status()
            body = res.json()
            got = 0
            for rec in body.get("recordings", []):
                wire = {k: v for k, v in rec.items() if k not in WIRE_SKIP}
                mine = self.store.upsert(wire)
                got += 1
                if rec.get("hasAudio") and not mine.get("deleted") and not self.store.audio_file(rec["id"]):
                    self._fetch_audio(c, rec["id"])
            st["pull"] = max(st["pull"], (body.get("now") or 0) - 1)
            # 3. словарик
            words = c.put("/dictionary", json={"words": self.store.dictionary()})
            if words.status_code == 200:
                self.store.merge_dictionary(words.json().get("words", []))
        self._save_state()
        if pushed or got:
            log.info("синк с %s: отправил %d, получил %d", peer.get("name"), pushed, got)
            self.worker.kick()
            self.worker.llm.kick()
        self.status[pid] = {"online": True, "url": url, "lastSync": int(time.time() * 1000), "error": None}

    def _fetch_audio(self, c: httpx.Client, rid: str) -> None:
        with c.stream("GET", f"/recordings/{rid}/audio", timeout=300) as r:
            if r.status_code != 200:
                return
            m = re.search(r'filename="?([^";]+)"?', r.headers.get("content-disposition", ""))
            ext = Path(m.group(1)).suffix.lower()[:6] if m else ".m4a"
            dest = AUDIO_DIR / f"{rid}{ext or '.m4a'}"
            tmp = dest.with_suffix(dest.suffix + ".part")
            with tmp.open("wb") as f:
                for chunk in r.iter_bytes():
                    f.write(chunk)
            tmp.replace(dest)
        self.store.set_audio_file(rid, dest.name)
