// Синхронизация с ноутом по Tailscale. Если ноут офлайн — всё копится и уйдёт позже.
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
import { getSettings, setSetting } from '../data/settings';
import type { Wire } from './merge';

export type LaptopStatus = 'unpaired' | 'online' | 'offline' | 'checking';
export type LaptopInfo = { status: LaptopStatus; queue: number; lastSync: number | null; error: string | null };

let info: LaptopInfo = { status: 'checking', queue: 0, lastSync: null, error: null };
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

type Conn = { url: string; token: string };

async function conn(): Promise<Conn | null> {
  const s = await getSettings();
  return s.laptopUrl && s.laptopToken ? { url: s.laptopUrl.replace(/\/$/, ''), token: s.laptopToken } : null;
}

async function call<T>(c: Conn, path: string, init: RequestInit = {}, timeoutMs = 10000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${c.url}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${c.token}`, ...(init.headers ?? {}) },
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => '')}`.trim());
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

let running: Promise<void> | null = null;

/** Полная синхронизация. Безопасно вызывать часто: параллельные вызовы склеиваются. */
export function syncNow(): Promise<void> {
  if (!running) running = doSync().finally(() => (running = null));
  return running;
}

async function doSync(): Promise<void> {
  const c = await conn();
  if (!c) {
    setInfo({ status: 'unpaired', error: null });
    return;
  }
  try {
    const health = await call<{ ok: boolean; queue?: number; version?: string }>(c, '/health', {}, 5000);
    if (!health.version) throw new Error('ноут не принял ключ — подключи заново по QR');
    setInfo({ status: 'online', queue: health.queue ?? 0, error: null });
  } catch (e) {
    setInfo({ status: 'offline', error: e instanceof Error ? e.message : String(e) });
    return;
  }

  // Шаги независимы: если одна запись не ушла, остальное (в т.ч. записи с ноута) всё равно синхронизируется.
  const errors: string[] = [];
  const step = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  };

  const net = await Network.getNetworkStateAsync().catch(() => null);
  const onWifi = net?.type === Network.NetworkStateType.WIFI;
  const { wifiOnly } = await getSettings();

  // 1. отправить новое и изменённое
  for (const row of await listDirty()) {
    await step(async () => {
      const wire = toWire(row.rec, row.deleted);
      if (!row.uploaded) {
        if (row.deleted) {
          await markSynced(row.rec.id, row.updatedAt); // удалили до отправки — ноуту знать не нужно
          return;
        }
        if (wifiOnly && !onWifi) return;
        const form = new FormData();
        form.append('meta', JSON.stringify(wire));
        const uri = audioUri(row.rec.audioFile);
        // fetch в Expo принимает только Blob или File из expo-file-system (старое {uri, name, type} — ошибка
        // «Unsupported FormDataPart implementation»). Имя файла (<id>.m4a) ноут берёт для расширения.
        if (uri) form.append('audio', new File(uri) as unknown as Blob);
        const res = await call<{ recording: Wire }>(c, '/recordings', { method: 'POST', body: form }, 120000);
        await markSynced(row.rec.id, row.updatedAt);
        await applyRemote(res.recording);
      } else {
        const res = await call<{ recording: Wire }>(c, `/recordings/${row.rec.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(wire),
        });
        await markSynced(row.rec.id, row.updatedAt);
        await applyRemote(res.recording);
      }
    });
  }

  // 2. забрать изменения с ноута
  await step(async () => {
    const { syncCursor } = await getSettings();
    const pulled = await call<{ recordings: Wire[]; now: number }>(c, `/recordings?since=${syncCursor}`);
    for (const r of pulled.recordings) await applyRemote(r);
    await setSetting('syncCursor', pulled.now - 1);
  });

  // 3. аудио записей, сделанных на ноуте
  if (!wifiOnly || onWifi) {
    for (const row of await listMissingAudio()) {
      await step(async () => {
        // имя файла (с расширением) отдаёт ноут — iOS по нему понимает формат
        const file = await File.downloadFileAsync(`${c.url}/recordings/${row.rec.id}/audio`, audioDir(), {
          headers: { Authorization: `Bearer ${c.token}` },
          idempotent: true,
        });
        await setLocalAudio(row.rec.id, file.name);
      });
    }
  }

  // 4. словарик
  await step(async () => {
    const words = await call<{ words: Awaited<ReturnType<typeof listWordsForSync>> }>(c, '/dictionary', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ words: await listWordsForSync() }),
    });
    await applyRemoteWords(words.words);
  });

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

/** ПК на связи и аудио можно отправить прямо сейчас (с учётом «только по Wi-Fi»). */
export async function laptopReady(): Promise<boolean> {
  const c = await conn();
  if (!c) return false;
  const { wifiOnly } = await getSettings();
  if (wifiOnly) {
    const net = await Network.getNetworkStateAsync().catch(() => null);
    if (net?.type !== Network.NetworkStateType.WIFI) return false;
  }
  try {
    const health = await call<{ version?: string }>(c, '/health', {}, 3000);
    return !!health.version;
  } catch {
    return false;
  }
}

/** «Перераспознать на ноуте»: сначала отправляем запись (с аудио), потом просим GigaAM. */
export async function reprocessOnLaptop(id: string): Promise<void> {
  const c = await conn();
  if (!c) throw new Error('ноут не подключён');
  await syncNow();
  const res = await call<{ recording: Wire }>(c, `/recordings/${id}/reprocess`, { method: 'POST' });
  await applyRemote(res.recording);
}

export async function pairLaptop(qr: string): Promise<void> {
  const data = JSON.parse(qr) as { pal?: number; url?: string; token?: string };
  if (data.pal !== 1 || !data.url || !data.token) throw new Error('это не QR от pal');
  await setSetting('laptopUrl', data.url);
  await setSetting('laptopToken', data.token);
  await setSetting('syncCursor', 0);
  setInfo({ status: 'checking' });
  await syncNow();
}

export async function unpairLaptop(): Promise<void> {
  await setSetting('laptopUrl', '');
  await setSetting('laptopToken', '');
  setInfo({ status: 'unpaired', queue: 0, error: null });
}
