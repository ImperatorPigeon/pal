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

export async function removeWord(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE dictionary SET deleted = 1, updated_at = ? WHERE id = ?', Date.now(), id);
  emitDataChange();
}
