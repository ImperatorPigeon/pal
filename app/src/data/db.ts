import * as SQLite from 'expo-sqlite';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE IF NOT EXISTS recordings (
    id TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    source_device TEXT NOT NULL DEFAULT 'phone',
    duration_sec REAL NOT NULL DEFAULT 0,
    audio_file TEXT,
    language TEXT NOT NULL DEFAULT 'ru',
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
    manual_fields TEXT NOT NULL DEFAULT '[]',
    error_message TEXT,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_recordings_created ON recordings(created_at);
  CREATE TABLE IF NOT EXISTS dictionary (
    id TEXT PRIMARY KEY NOT NULL,
    word TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
  // v2 — синхронизация с ноутом
  `
  ALTER TABLE recordings ADD COLUMN field_times TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE recordings ADD COLUMN dirty INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE recordings ADD COLUMN uploaded INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE recordings ADD COLUMN remote_audio INTEGER NOT NULL DEFAULT 0;
  `,
];

async function open(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync('pal.db');
  await db.execAsync('PRAGMA journal_mode = WAL;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  while (version < MIGRATIONS.length) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(MIGRATIONS[version]);
    });
    version += 1;
    await db.execAsync(`PRAGMA user_version = ${version}`);
  }
  return db;
}

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) dbPromise = open();
  return dbPromise;
}

// --- простая шина «что-то поменялось», чтобы экраны перечитывали данные ---
type Listener = () => void;
const listeners = new Set<Listener>();
export function onDataChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function emitDataChange(): void {
  listeners.forEach((fn) => fn());
}
