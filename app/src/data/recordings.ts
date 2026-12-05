import { randomUUID } from 'expo-crypto';
import { emitDataChange, getDb } from './db';
import type { EditableField, Recording, RecordingStatus } from './types';
import { merge, SYNC_FIELDS, type Wire } from '../sync/merge';
import { extractExtras } from '../lib/extract';

type Row = {
  id: string;
  created_at: number;
  updated_at: number;
  source_device: string;
  duration_sec: number;
  audio_file: string | null;
  language: string;
  transcript_raw: string;
  transcript_clean: string;
  transcript_edited: string | null;
  segments: string;
  moments: string;
  title: string;
  bullets: string;
  quotes: string;
  status: string;
  processed_by: string;
  manual_fields: string;
  error_message: string | null;
  deleted: number;
  field_times: string;
  dirty: number;
  uploaded: number;
  remote_audio: number;
};

function parse<T>(s: string, fallback: T): T {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

function fromRow(r: Row): Recording {
  return {
    id: r.id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    sourceDevice: r.source_device as Recording['sourceDevice'],
    durationSec: r.duration_sec,
    audioFile: r.audio_file,
    language: r.language as Recording['language'],
    transcriptRaw: r.transcript_raw,
    transcriptClean: r.transcript_clean,
    transcriptEdited: r.transcript_edited,
    segments: parse(r.segments, []),
    moments: parse(r.moments, []),
    title: r.title,
    bullets: parse(r.bullets, []),
    quotes: parse(r.quotes, []),
    status: r.status as RecordingStatus,
    processedBy: parse(r.processed_by, {}),
    manualFields: parse(r.manual_fields, []),
    errorMessage: r.error_message,
    fieldTimes: parse(r.field_times, {}),
  };
}

/** Текст, который показываем и отправляем: ручная правка важнее распознанного. */
export function displayText(r: Recording): string {
  return r.transcriptEdited ?? r.transcriptRaw;
}

// поле модели -> колонка
const COLUMN: Record<string, { col: string; json?: boolean }> = {
  createdAt: { col: 'created_at' },
  sourceDevice: { col: 'source_device' },
  durationSec: { col: 'duration_sec' },
  language: { col: 'language' },
  transcriptRaw: { col: 'transcript_raw' },
  transcriptClean: { col: 'transcript_clean' },
  transcriptEdited: { col: 'transcript_edited' },
  segments: { col: 'segments', json: true },
  moments: { col: 'moments', json: true },
  title: { col: 'title' },
  bullets: { col: 'bullets', json: true },
  quotes: { col: 'quotes', json: true },
  status: { col: 'status' },
  processedBy: { col: 'processed_by', json: true },
  errorMessage: { col: 'error_message' },
  deleted: { col: 'deleted' },
  audioFile: { col: 'audio_file' },
  manualFields: { col: 'manual_fields', json: true },
};

function toDb(key: string, v: unknown): string | number | null {
  const c = COLUMN[key];
  if (c.json) return JSON.stringify(v ?? null);
  if (typeof v === 'boolean') return v ? 1 : 0;
  return (v ?? null) as string | number | null;
}

async function getRow(id: string): Promise<Row | null> {
  const db = await getDb();
  return db.getFirstAsync<Row>('SELECT * FROM recordings WHERE id = ?', id);
}

/** Записать поля, обновить их время и пометить запись «надо отправить на ноут». */
async function writeFields(id: string, fields: Record<string, unknown>, opts: { local: boolean }): Promise<void> {
  const keys = Object.keys(fields).filter((k) => k in COLUMN);
  if (!keys.length) return;
  const row = await getRow(id);
  if (!row) return;
  const now = Date.now();
  const times = parse<Record<string, number>>(row.field_times, {});
  if (opts.local) for (const k of keys) if (k !== 'audioFile') times[k] = now;
  const db = await getDb();
  const sets = keys.map((k) => `${COLUMN[k].col} = ?`).join(', ');
  await db.runAsync(
    `UPDATE recordings SET ${sets}, field_times = ?, updated_at = ?${opts.local ? ', dirty = 1' : ''} WHERE id = ?`,
    ...keys.map((k) => toDb(k, fields[k])),
    JSON.stringify(times),
    now,
    id,
  );
  emitDataChange();
}

export async function createRecording(input: {
  durationSec: number;
  audioFile: string;
  moments: number[];
  createdAt?: number;
}): Promise<Recording> {
  const db = await getDb();
  const now = Date.now();
  const id = randomUUID();
  const times = Object.fromEntries(
    ['createdAt', 'sourceDevice', 'durationSec', 'language', 'moments', 'status'].map((k) => [k, now]),
  );
  await db.runAsync(
    `INSERT INTO recordings (id, created_at, updated_at, duration_sec, audio_file, moments, status, field_times, dirty, uploaded)
     VALUES (?, ?, ?, ?, ?, ?, 'recorded', ?, 1, 0)`,
    id,
    input.createdAt ?? now,
    now,
    input.durationSec,
    input.audioFile,
    JSON.stringify(input.moments),
    JSON.stringify(times),
  );
  emitDataChange();
  return (await getRecording(id))!;
}

export async function getRecording(id: string): Promise<Recording | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<Row>('SELECT * FROM recordings WHERE id = ? AND deleted = 0', id);
  return row ? fromRow(row) : null;
}

export async function listBetween(from: number, to: number): Promise<Recording[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM recordings WHERE deleted = 0 AND created_at >= ? AND created_at < ? ORDER BY created_at DESC',
    from,
    to,
  );
  return rows.map(fromRow);
}

export async function search(query: string): Promise<Recording[]> {
  const db = await getDb();
  const like = `%${query.trim()}%`;
  const rows = await db.getAllAsync<Row>(
    `SELECT * FROM recordings WHERE deleted = 0 AND (
       transcript_raw LIKE ? OR transcript_edited LIKE ? OR transcript_clean LIKE ? OR title LIKE ?
     ) ORDER BY created_at DESC LIMIT 200`,
    like,
    like,
    like,
    like,
  );
  return rows.map(fromRow);
}

/** Дни (начало дня, ms), в которых есть записи — для розовых точек в полосе недели. */
export async function daysWithRecordings(from: number, to: number): Promise<number[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ created_at: number }>(
    'SELECT created_at FROM recordings WHERE deleted = 0 AND created_at >= ? AND created_at < ?',
    from,
    to,
  );
  const set = new Set<number>();
  for (const r of rows) {
    const d = new Date(r.created_at);
    d.setHours(0, 0, 0, 0);
    set.add(d.getTime());
  }
  return [...set];
}

export async function listByStatus(statuses: RecordingStatus[]): Promise<Recording[]> {
  const db = await getDb();
  const marks = statuses.map(() => '?').join(',');
  const rows = await db.getAllAsync<Row>(
    `SELECT * FROM recordings WHERE deleted = 0 AND source_device = 'phone' AND status IN (${marks}) ORDER BY created_at ASC`,
    ...statuses,
  );
  return rows.map(fromRow);
}

type Patch = Partial<
  Pick<
    Recording,
    | 'transcriptRaw'
    | 'transcriptClean'
    | 'transcriptEdited'
    | 'segments'
    | 'title'
    | 'bullets'
    | 'quotes'
    | 'status'
    | 'processedBy'
    | 'errorMessage'
    | 'audioFile'
  >
>;

/** Автоматическое обновление (распознавание, обработка). */
export async function updateRecording(id: string, patch: Patch): Promise<void> {
  await writeFields(id, patch, { local: true });
}

/** Ручная правка: помечаем поле, чтобы автоматика его больше не трогала. */
export async function editRecordingManually(id: string, field: EditableField, patch: Patch): Promise<void> {
  const rec = await getRecording(id);
  if (!rec) return;
  const manual = rec.manualFields.includes(field) ? rec.manualFields : [...rec.manualFields, field];
  await writeFields(id, { ...patch, manualFields: manual }, { local: true });
}

/**
 * Заголовок, пункты и цитата без ИИ — по текущему тексту записи.
 * Не трогает то, что правили руками, закреплённые цитаты и результат LLM (он лучше).
 */
export async function refreshExtras(id: string): Promise<void> {
  const rec = await getRecording(id);
  if (!rec) return;
  if (rec.processedBy.extras === 'laptop_llm' || rec.processedBy.extras === 'phone_llm') return;
  const text = displayText(rec).trim();
  if (!text) return;
  const x = extractExtras({
    text,
    segments: rec.transcriptEdited === null ? rec.segments : [], // после правки таймкоды слов не совпадают
    moments: rec.moments,
    durationSec: rec.durationSec,
  });
  const patch: Patch = {};
  if (!rec.manualFields.includes('title') && x.title !== rec.title) patch.title = x.title;
  if (!rec.manualFields.includes('bullets') && JSON.stringify(x.bullets) !== JSON.stringify(rec.bullets)) {
    patch.bullets = x.bullets;
  }
  if (!rec.manualFields.includes('quotes')) {
    const pinned = rec.quotes.filter((q) => q.pinned);
    const quotes = [...pinned, ...x.quotes.filter((q) => !pinned.some((p) => p.text === q.text))];
    if (JSON.stringify(quotes) !== JSON.stringify(rec.quotes)) patch.quotes = quotes;
  }
  if (rec.processedBy.extras !== 'textrank') patch.processedBy = { ...rec.processedBy, extras: 'textrank' };
  if (Object.keys(patch).length) await updateRecording(id, patch);
}

/** Один раз для старых записей: у кого есть текст, но ещё нет заголовка/пунктов/цитаты. */
export async function backfillExtras(): Promise<void> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM recordings WHERE deleted = 0 AND (transcript_raw != '' OR transcript_edited IS NOT NULL)
     AND processed_by NOT LIKE '%"extras"%'`,
  );
  for (const r of rows) await refreshExtras(r.id);
}

export async function revertTranscriptEdit(id: string): Promise<void> {
  const rec = await getRecording(id);
  if (!rec) return;
  const manual = rec.manualFields.filter((f) => f !== 'transcript');
  await writeFields(id, { transcriptEdited: null, manualFields: manual }, { local: true });
  await refreshExtras(id);
}

/** Мягкое удаление: флаг уезжает на ноут при синхронизации. Аудиофайл удаляет вызывающий код. */
export async function deleteRecording(id: string): Promise<void> {
  await writeFields(id, { deleted: 1, audioFile: null }, { local: true });
}

// ---------- синхронизация ----------

export type SyncRow = { rec: Recording; updatedAt: number; uploaded: boolean; deleted: boolean; remoteAudio: boolean };

function toSyncRow(r: Row): SyncRow {
  return { rec: fromRow(r), updatedAt: r.updated_at, uploaded: !!r.uploaded, deleted: !!r.deleted, remoteAudio: !!r.remote_audio };
}

export async function listDirty(): Promise<SyncRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>('SELECT * FROM recordings WHERE dirty = 1 ORDER BY created_at ASC');
  return rows.map(toSyncRow);
}

/** Записи с ноута, у которых на телефоне ещё нет аудио. */
export async function listMissingAudio(): Promise<SyncRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM recordings WHERE deleted = 0 AND audio_file IS NULL AND remote_audio = 1',
  );
  return rows.map(toSyncRow);
}

export function toWire(r: Recording, deleted: boolean): Wire {
  const w: Wire = { id: r.id, fieldTimes: r.fieldTimes, manualFields: r.manualFields };
  const src = { ...r, deleted: deleted ? 1 : 0 } as unknown as Record<string, unknown>;
  for (const f of SYNC_FIELDS) w[f] = src[f];
  return w;
}

/** Снять флаг «надо отправить», если запись не менялась, пока шёл запрос. */
export async function markSynced(id: string, sentUpdatedAt: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE recordings SET dirty = 0, uploaded = 1 WHERE id = ? AND updated_at = ?', id, sentUpdatedAt);
  await db.runAsync('UPDATE recordings SET uploaded = 1 WHERE id = ?', id);
}

/** Запись уже лежит на ноуте (аудио отправлено). */
export async function isUploaded(id: string): Promise<boolean> {
  const row = await getRow(id);
  return !!row?.uploaded;
}

/** Применить запись, пришедшую с ноута. */
export async function applyRemote(remote: Wire): Promise<void> {
  const db = await getDb();
  const row = await getRow(remote.id);
  if (!row) {
    // новая запись с ноута
    const fields: Record<string, unknown> = {};
    for (const f of SYNC_FIELDS) if (f in remote) fields[f] = remote[f];
    await db.runAsync(
      `INSERT INTO recordings (id, created_at, updated_at, field_times, manual_fields, dirty, uploaded, remote_audio)
       VALUES (?, ?, ?, ?, ?, 0, 1, ?)`,
      remote.id,
      (remote.createdAt as number) ?? Date.now(),
      Date.now(),
      JSON.stringify(remote.fieldTimes ?? {}),
      JSON.stringify(remote.manualFields ?? []),
      remote.hasAudio ? 1 : 0,
    );
    await writeFields(remote.id, fields, { local: false });
    return;
  }
  const local = toWire(fromRow(row), !!row.deleted);
  const merged = merge(local, remote);
  const changed: Record<string, unknown> = {};
  for (const f of SYNC_FIELDS) {
    if (JSON.stringify(merged[f]) !== JSON.stringify(local[f])) changed[f] = merged[f];
  }
  if (JSON.stringify(merged.manualFields) !== JSON.stringify(local.manualFields)) changed.manualFields = merged.manualFields;
  await db.runAsync(
    'UPDATE recordings SET field_times = ?, uploaded = 1, remote_audio = ? WHERE id = ?',
    JSON.stringify(merged.fieldTimes),
    remote.hasAudio ? 1 : row.remote_audio,
    remote.id,
  );
  if (Object.keys(changed).length) await writeFields(remote.id, changed, { local: false });
}

export async function setLocalAudio(id: string, name: string): Promise<void> {
  await writeFields(id, { audioFile: name }, { local: false });
}
