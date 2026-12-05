import { randomUUID } from 'expo-crypto';
import { emitDataChange, getDb } from './db';
import type { EditableField, Recording, RecordingStatus } from './types';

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
  };
}

/** Текст, который показываем и отправляем: ручная правка важнее распознанного. */
export function displayText(r: Recording): string {
  return r.transcriptEdited ?? r.transcriptRaw;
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
  await db.runAsync(
    `INSERT INTO recordings (id, created_at, updated_at, duration_sec, audio_file, moments, status)
     VALUES (?, ?, ?, ?, ?, ?, 'recorded')`,
    id,
    input.createdAt ?? now,
    now,
    input.durationSec,
    input.audioFile,
    JSON.stringify(input.moments),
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
    `SELECT * FROM recordings WHERE deleted = 0 AND status IN (${marks}) ORDER BY created_at ASC`,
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

const COLUMN: Record<keyof Patch, { col: string; json?: boolean }> = {
  transcriptRaw: { col: 'transcript_raw' },
  transcriptClean: { col: 'transcript_clean' },
  transcriptEdited: { col: 'transcript_edited' },
  segments: { col: 'segments', json: true },
  title: { col: 'title' },
  bullets: { col: 'bullets', json: true },
  quotes: { col: 'quotes', json: true },
  status: { col: 'status' },
  processedBy: { col: 'processed_by', json: true },
  errorMessage: { col: 'error_message' },
  audioFile: { col: 'audio_file' },
};

/** Автоматическое обновление (распознавание, обработка). */
export async function updateRecording(id: string, patch: Patch): Promise<void> {
  const keys = Object.keys(patch) as (keyof Patch)[];
  if (keys.length === 0) return;
  const db = await getDb();
  const sets = keys.map((k) => `${COLUMN[k].col} = ?`).join(', ');
  const values = keys.map((k) => {
    const v = patch[k];
    return COLUMN[k].json ? JSON.stringify(v) : ((v ?? null) as string | number | null);
  });
  await db.runAsync(`UPDATE recordings SET ${sets}, updated_at = ? WHERE id = ?`, ...values, Date.now(), id);
  emitDataChange();
}

/** Ручная правка: помечаем поле, чтобы автоматика его больше не трогала. */
export async function editRecordingManually(
  id: string,
  field: EditableField,
  patch: Patch,
): Promise<void> {
  const rec = await getRecording(id);
  if (!rec) return;
  const manual = rec.manualFields.includes(field) ? rec.manualFields : [...rec.manualFields, field];
  const db = await getDb();
  await db.runAsync('UPDATE recordings SET manual_fields = ? WHERE id = ?', JSON.stringify(manual), id);
  await updateRecording(id, patch);
}

export async function revertTranscriptEdit(id: string): Promise<void> {
  const rec = await getRecording(id);
  if (!rec) return;
  const manual = rec.manualFields.filter((f) => f !== 'transcript');
  const db = await getDb();
  await db.runAsync(
    'UPDATE recordings SET manual_fields = ?, transcript_edited = NULL, updated_at = ? WHERE id = ?',
    JSON.stringify(manual),
    Date.now(),
    id,
  );
  emitDataChange();
}

/** Мягкое удаление (для синхронизации в фазе 3). Аудиофайл удаляет вызывающий код. */
export async function deleteRecording(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE recordings SET deleted = 1, updated_at = ? WHERE id = ?', Date.now(), id);
  emitDataChange();
}
