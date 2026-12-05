import { randomUUID } from 'expo-crypto';
import { emitDataChange, getDb } from './db';
import type { DictionaryWord } from './types';

export async function listWords(): Promise<DictionaryWord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string; word: string; updated_at: number }>(
    'SELECT id, word, updated_at FROM dictionary WHERE deleted = 0 ORDER BY word COLLATE NOCASE',
  );
  return rows.map((r) => ({ id: r.id, word: r.word, updatedAt: r.updated_at }));
}

export async function addWord(word: string): Promise<boolean> {
  const w = word.trim().replace(/^[«"'(]+|[»"'.,!?:;)]+$/g, '');
  if (!w) return false;
  const existing = await listWords();
  if (existing.some((e) => e.word.toLowerCase() === w.toLowerCase())) return false;
  const db = await getDb();
  await db.runAsync('INSERT INTO dictionary (id, word, updated_at) VALUES (?, ?, ?)', randomUUID(), w, Date.now());
  emitDataChange();
  return true;
}

export type WireWord = { id: string; word: string; updatedAt: number; deleted: boolean };

export async function listWordsForSync(): Promise<WireWord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string; word: string; updated_at: number; deleted: number }>(
    'SELECT id, word, updated_at, deleted FROM dictionary',
  );
  return rows.map((r) => ({ id: r.id, word: r.word, updatedAt: r.updated_at, deleted: !!r.deleted }));
}

/** Ноут вернул общий словарик (уже слитый) — принимаем его. */
export async function applyRemoteWords(words: WireWord[]): Promise<void> {
  const db = await getDb();
  const local = new Map((await listWordsForSync()).map((w) => [w.id, w]));
  let changed = false;
  for (const w of words) {
    const l = local.get(w.id);
    if (l && l.updatedAt >= w.updatedAt) continue;
    await db.runAsync(
      `INSERT INTO dictionary (id, word, updated_at, deleted) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET word = excluded.word, updated_at = excluded.updated_at, deleted = excluded.deleted`,
      w.id,
      w.word,
      w.updatedAt,
      w.deleted ? 1 : 0,
    );
    changed = true;
  }
  if (changed) emitDataChange();
}

export async function removeWord(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE dictionary SET deleted = 1, updated_at = ? WHERE id = ?', Date.now(), id);
  emitDataChange();
}
