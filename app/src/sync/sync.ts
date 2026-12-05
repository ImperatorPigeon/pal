// Синхронизация с ПК (ноут, комп…). Если ни один ПК не на связи — всё копится и уйдёт позже.
//
// Как находим ПК (без Tailscale в фоне, если не нужно):
//  1. по известным адресам — домашний Wi-Fi, раздача с телефона, Tailscale (его последним);
//  2. если никого — пробуем сеть раздачи iPhone (172.20.10.x): ноут, подключённый к раздаче, найдётся сам.
// Новые записи и правки уходят на «лучший» ПК (напрямую, а не через Tailscale; с видеокартой; с короткой
// очередью; отзывчивее). Забираем изменения со всех ПК на связи. Между собой ПК синхронизируются сами.
import { useEffect, useState } from 'react';
import { File } from 'expo-file-system';
import * as Network from 'expo-network';
import { audioDir, audioUri } from '../audio/files';
import { applyRemoteWords, listWordsForSync } from '../data/dictionary';
import {
  applyRemote,
  listByStatus,
  listDirty,
  listMissingAudio,
  markSynced,
  setLocalAudio,
  toWire,
} from '../data/recordings';
import { getSettings, setSetting, type Pc } from '../data/settings';
import type { Wire } from './merge';

export type LaptopStatus = 'unpaired' | 'online' | 'offline' | 'checking';
export type PcState = { id: string; name: string; online: boolean; via: string | null; queue: number };
export type LaptopInfo = {
  status: LaptopStatus;
  queue: number;
  lastSync: number | null;
  error: string | null;
  pcs: PcState[];
  main: string | null; // имя ПК, куда сейчас уходят записи
};

let info: LaptopInfo = { status: 'checking', queue: 0, lastSync: null, error: null, pcs: [], main: null };
const listeners = new Set<(i: LaptopInfo) => void>();
function setInfo(patch: Partial<LaptopInfo>) {
  info = { ...info, ...patch };
  listeners.forEach((l) => l(info));
}

export function useLaptop(): LaptopInfo {
  const [v, setV] = useState(info);
  useEffect(() => {
    listeners.add(setV);
    return () => {
      listeners.delete(setV);
    };
  }, []);
  return v;
}

type Health = {
  ok: boolean;
  version?: string;
  queue?: number;
  device?: string;
  pc?: { id: string; name: string };
  urls?: string[];
};
type Conn = { url: string; token: string };
type Route = Conn & { pc: Pc; ms: number; direct: boolean; audioOk: boolean; health: Health };

const HOTSPOT = Array.from({ length: 13 }, (_, i) => `http://172.20.10.${i + 2}:8787`);
const isTailscale = (url: string) => /\/\/100\./.test(url);
const viaName = (url: string) => (isTailscale(url) ? 'Tailscale' : /\/\/172\.20\.10\./.test(url) ? 'раздача' : 'Wi-Fi');

async function call<T>(c: Conn, path: string, init: RequestInit = {}, timeoutMs = 10000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${c.url}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${c.token}`, ...(init.headers ?? {}) },
    });
    if (!res.ok) throw new HttpError(res.status, `${res.status} ${await res.text().catch(() => '')}`.trim());
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------- список ПК ----------
async function loadPcs(): Promise<Pc[]> {
  const s = await getSettings();
  if (s.laptopUrl && s.laptopToken) {
    // переезд со старой настройки «один ноут»
    const pcs = s.pcs.some((p) => p.token === s.laptopToken)
      ? s.pcs
      : [...s.pcs, { id: `old-${s.laptopToken.slice(0, 6)}`, name: 'ПК', urls: [s.laptopUrl], token: s.laptopToken, cursor: s.syncCursor }];
    await setSetting('pcs', pcs);
    await setSetting('laptopUrl', '');
    await setSetting('laptopToken', '');
    return pcs;
  }
  return s.pcs;
}

/** Сохранить изменения одного ПК (адреса, имя, курсор), не трогая остальные. */
async function savePc(token: string, patch: Partial<Pc>): Promise<void> {
  const pcs = (await getSettings()).pcs;
  const next = pcs.map((p) => (p.token === token ? { ...p, ...patch } : p));
  // тот же ПК мог оказаться в списке дважды (старый переезд + новый QR) — оставляем одну запись
  const seen = new Set<string>();
  await setSetting(
    'pcs',
    next.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true))),
  );
}

// ---------- поиск ПК в сети ----------
async function probe(pc: Pc, url: string, timeoutMs: number): Promise<{ url: string; ms: number; health: Health } | null> {
  const t0 = Date.now();
  try {
    const health = await call<Health>({ url, token: pc.token }, '/health', {}, timeoutMs);
    return health.version ? { url, ms: Date.now() - t0, health } : null;
  } catch {
    return null;
  }
}

/** Все адреса :8787 в сети телефона (x.x.x.1–254), если телефон в частной сети (дом, раздача). */
async function subnetUrls(): Promise<string[]> {
  const ip = await Network.getIpAddressAsync().catch(() => '');
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip ?? '');
  if (!m) return [];
  const [a, b] = [Number(m[1]), Number(m[2])];
  const priv = a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  if (!priv) return [];
  const net = `${m[1]}.${m[2]}.${m[3]}`;
  return Array.from({ length: 254 }, (_, i) => i + 1)
    .filter((n) => n !== Number(m[4]))
    .map((n) => `http://${net}.${n}:8787`);
}

let lastHotspotScan = 0;
let cachedRoutes: { at: number; routes: Route[] } | null = null;

async function findRoutes(pcs: Pc[]): Promise<Route[]> {
  const net = await Network.getNetworkStateAsync().catch(() => null);
  const onWifi = net?.type === Network.NetworkStateType.WIFI;
  const { wifiOnly } = await getSettings();
  const found = new Map<string, { url: string; ms: number; health: Health }>();

  await Promise.all(
    pcs.map(async (pc) => {
      const hits = (await Promise.all(pc.urls.map((u) => probe(pc, u, 3000)))).filter((h) => h !== null);
      // напрямую лучше, чем через Tailscale; среди равных — кто быстрее ответил
      hits.sort((a, b) => Number(isTailscale(a.url)) - Number(isTailscale(b.url)) || a.ms - b.ms);
      if (hits[0]) found.set(pc.token, hits[0]);
    }),
  );

  // никого (или не всех) не нашли по известным адресам — ищем в сети, где сейчас телефон:
  // домашний Wi-Fi (адрес ПК мог смениться или ещё неизвестен) и раздача с этого телефона
  const missing = pcs.filter((pc) => !found.has(pc.token));
  if (missing.length && Date.now() - lastHotspotScan > 30000) {
    lastHotspotScan = Date.now();
    const candidates = [...new Set([...(await subnetUrls()), ...HOTSPOT])];
    const live: string[] = [];
    for (let i = 0; i < candidates.length; i += 64) {
      const part = await Promise.all(
        candidates.slice(i, i + 64).map(async (url) => {
          try {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 1500);
            const res = await fetch(`${url}/health`, { signal: ctrl.signal }).finally(() => clearTimeout(t));
            const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
            return res.ok && body?.ok ? url : null;
          } catch {
            return null;
          }
        }),
      );
      for (const u of part) if (u) live.push(u);
    }
    for (const pc of missing) {
      for (const url of live) {
        const hit = await probe(pc, url, 2000);
        if (hit) {
          found.set(pc.token, hit);
          break;
        }
      }
    }
  }

  const routes: Route[] = [];
  for (const pc of pcs) {
    const hit = found.get(pc.token);
    if (!hit) continue;
    const h = hit.health;
    // запоминаем свежие адреса ПК (он сам знает, где его ещё можно найти) и его настоящий id и имя
    const urls = [...new Set([hit.url, ...(h.urls ?? []), ...pc.urls])].slice(0, 10);
    const patch: Partial<Pc> = {};
    if (urls.join() !== pc.urls.join()) patch.urls = urls;
    if (h.pc?.id && h.pc.id !== pc.id) patch.id = h.pc.id;
    if (h.pc?.name && h.pc.name !== pc.name) patch.name = h.pc.name;
    if (Object.keys(patch).length) await savePc(pc.token, patch);
    const direct = !isTailscale(hit.url);
    routes.push({
      url: hit.url.replace(/\/$/, ''),
      token: pc.token,
      pc: { ...pc, ...patch },
      ms: hit.ms,
      direct,
      // напрямую (дом, раздача) — аудио всегда; через Tailscale — с учётом «только по Wi-Fi»
      audioOk: direct || !wifiOnly || onWifi,
      health: h,
    });
  }
  // лучший — первым: аудио можно отправить; напрямую; видеокарта; короче очередь; быстрее отвечает
  routes.sort(
    (a, b) =>
      Number(b.audioOk) - Number(a.audioOk) ||
      Number(b.direct) - Number(a.direct) ||
      Number(b.health.device === 'cuda') - Number(a.health.device === 'cuda') ||
      (a.health.queue ?? 0) - (b.health.queue ?? 0) ||
      a.ms - b.ms,
  );
  cachedRoutes = { at: Date.now(), routes };
  return routes;
}

function publish(pcs: Pc[], routes: Route[]) {
  const main = routes[0];
  setInfo({
    status: !pcs.length ? 'unpaired' : main ? 'online' : 'offline',
    queue: main?.health.queue ?? 0,
    main: main?.pc.name ?? null,
    pcs: pcs.map((pc) => {
      const r = routes.find((x) => x.token === pc.token);
      return {
        id: r?.pc.id ?? pc.id,
        name: r?.pc.name ?? pc.name,
        online: !!r,
        via: r ? viaName(r.url) : null,
        queue: r?.health.queue ?? 0,
      };
    }),
  });
}

// ---------- синхронизация ----------
let running: Promise<void> | null = null;

/** Полная синхронизация. Безопасно вызывать часто: параллельные вызовы склеиваются. */
export function syncNow(): Promise<void> {
  if (!running) running = doSync().finally(() => (running = null));
  return running;
}

async function upload(r: Route, wire: Wire, audioFile: string | null): Promise<Wire> {
  const form = new FormData();
  form.append('meta', JSON.stringify(wire));
  const uri = r.audioOk ? audioUri(audioFile) : null;
  // fetch в Expo принимает только Blob или File из expo-file-system (старое {uri, name, type} — ошибка
  // «Unsupported FormDataPart implementation»). Имя файла (<id>.m4a) ПК берёт для расширения.
  if (uri) form.append('audio', new File(uri) as unknown as Blob);
  const res = await call<{ recording: Wire }>(r, '/recordings', { method: 'POST', body: form }, 120000);
  return res.recording;
}

async function doSync(): Promise<void> {
  const pcs = await loadPcs();
  if (!pcs.length) {
    setInfo({ status: 'unpaired', error: null, pcs: [], main: null });
    return;
  }
  const routes = await findRoutes(pcs);
  publish(pcs, routes);
  const main = routes[0];
  if (!main) {
    setInfo({ error: null });
    return;
  }

  // Шаги независимы: если одна запись не ушла, остальное всё равно синхронизируется.
  const errors: string[] = [];
  const step = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  };

  // 1. отправить новое и изменённое — на лучший ПК (остальным он передаст сам)
  for (const row of await listDirty()) {
    await step(async () => {
      const wire = toWire(row.rec, row.deleted);
      if (!row.uploaded) {
        if (row.deleted) {
          await markSynced(row.rec.id, row.updatedAt); // удалили до отправки — ПК знать не нужно
          return;
        }
        if (!main.audioOk) return; // аудио через Tailscale только по Wi-Fi — подождём
        const rec = await upload(main, wire, row.rec.audioFile);
        await markSynced(row.rec.id, row.updatedAt);
        await applyRemote(rec);
        return;
      }
      try {
        const res = await call<{ recording: Wire }>(main, `/recordings/${row.rec.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(wire),
        });
        await markSynced(row.rec.id, row.updatedAt);
        await applyRemote(res.recording);
      } catch (e) {
        // запись отправлена на другой ПК, а этот её ещё не видел — отправляем целиком
        if (!(e instanceof HttpError && e.status === 404)) throw e;
        const rec = await upload(main, wire, row.deleted ? null : row.rec.audioFile);
        await markSynced(row.rec.id, row.updatedAt);
        await applyRemote(rec);
      }
    });
  }

  // 2. забрать изменения со всех ПК на связи
  for (const r of routes) {
    await step(async () => {
      const pulled = await call<{ recordings: Wire[]; now: number }>(r, `/recordings?since=${r.pc.cursor ?? 0}`);
      for (const rec of pulled.recordings) await applyRemote(rec);
      await savePc(r.token, { cursor: pulled.now - 1 });
    });
  }

  // 3. аудио записей, сделанных на ПК, — у кого оно есть
  for (const row of await listMissingAudio()) {
    await step(async () => {
      for (const r of routes.filter((x) => x.audioOk)) {
        try {
          // имя файла (с расширением) отдаёт ПК — iOS по нему понимает формат
          const file = await File.downloadFileAsync(`${r.url}/recordings/${row.rec.id}/audio`, audioDir(), {
            headers: { Authorization: `Bearer ${r.token}` },
            idempotent: true,
          });
          await setLocalAudio(row.rec.id, file.name);
          return;
        } catch {
          // у этого ПК аудио нет (или ещё не докачалось с другого ПК) — пробуем следующий
        }
      }
    });
  }

  // 4. словарик
  for (const r of routes) {
    await step(async () => {
      const words = await call<{ words: Awaited<ReturnType<typeof listWordsForSync>> }>(r, '/dictionary', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ words: await listWordsForSync() }),
      });
      await applyRemoteWords(words.words);
    });
  }

  setInfo(errors.length ? { error: errors[0] } : { lastSync: Date.now(), error: null });

  // Пока ПК распознаёт наши записи — заглядываем почаще, чтобы текст появился сам.
  const waiting = await listByStatus(['queued_laptop', 'processing_laptop']).catch(() => []);
  if (waiting.length && !pollTimer) {
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void syncNow();
    }, 5000);
  }
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;

/** Какой-то ПК на связи и аудио можно отправить прямо сейчас. */
export async function laptopReady(): Promise<boolean> {
  const pcs = await loadPcs();
  if (!pcs.length) return false;
  const routes = cachedRoutes && Date.now() - cachedRoutes.at < 10000 ? cachedRoutes.routes : await findRoutes(pcs);
  return routes.some((r) => r.audioOk);
}

/** «Перераспознать на ПК»: сначала отправляем запись (с аудио), потом просим GigaAM у того, у кого есть аудио. */
export async function reprocessOnLaptop(id: string): Promise<void> {
  await syncNow();
  const routes = cachedRoutes?.routes ?? [];
  if (!routes.length) throw new Error('ни один ПК сейчас не на связи');
  let last: unknown = null;
  for (const r of routes) {
    try {
      const res = await call<{ recording: Wire }>(r, `/recordings/${id}/reprocess`, { method: 'POST' });
      await applyRemote(res.recording);
      return;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** QR из окна pal на ПК: {pal:1, url, token, id?, name?, urls?}. Повторный QR того же ПК обновляет его. */
export async function pairLaptop(qr: string): Promise<void> {
  let data: { pal?: number; url?: string; token?: string; id?: string; name?: string; urls?: string[] };
  try {
    data = JSON.parse(qr);
  } catch {
    throw new Error('это не QR от pal');
  }
  if (data.pal !== 1 || !data.url || !data.token) throw new Error('это не QR от pal');
  const pcs = await loadPcs();
  const id = data.id || `qr-${data.token.slice(0, 6)}`;
  const old = pcs.find((p) => p.id === id || p.token === data.token);
  const pc: Pc = {
    id,
    name: data.name || old?.name || 'ПК',
    urls: [...new Set([...(data.urls ?? []), data.url, ...(old?.urls ?? [])])],
    token: data.token,
    cursor: old && old.token === data.token ? old.cursor : 0,
  };
  await setSetting('pcs', [...pcs.filter((p) => p !== old), pc]);
  cachedRoutes = null;
  setInfo({ status: 'checking' });
  await syncNow();
}

export async function removePc(id: string): Promise<void> {
  const pcs = (await loadPcs()).filter((p) => p.id !== id);
  await setSetting('pcs', pcs);
  cachedRoutes = null;
  publish(pcs, []);
  void syncNow();
}
