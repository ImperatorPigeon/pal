import { emitDataChange, getDb } from './db';

/** ПК с pal. urls — все известные адреса (домашняя сеть, раздача, Tailscale), cursor — время этого ПК,
 * до которого мы уже забрали изменения. */
export type Pc = { id: string; name: string; urls: string[]; token: string; cursor: number };

export const DEFAULT_SETTINGS = {
  onDeviceOnly: true,
  pcs: [] as Pc[],
  laptopUrl: '', // старое: один ПК (переезжает в pcs при первом синке)
  laptopToken: '',
  wifiOnly: false, // аудио через Tailscale — только по Wi-Fi (напрямую по домашней сети и раздаче — всегда)
  syncCursor: 0, // старое, для переезда в pcs
  dictionaryInPrompt: true,
  notifyTextReady: false, // уведомление «текст готов», когда приложение свёрнуто
  skipShort: true, // запись короче 5 секунд не сохраняется (случайное нажатие)
  palFace: true, // мордочка пала на главном экране
  templateSummary:
    'вот расшифровка моей голосовой заметки. исправь неправильно распознанные названия (словарик: {словарик}), выдели суть, задачи и даты.',
  templateReflection:
    'вот мои записи за период. какие темы повторяются, что меня беспокоит, что радует, какие решения я откладываю. выдели 3–5 цитат, которые лучше всего передают моё состояние.',
};

export type Settings = typeof DEFAULT_SETTINGS;

export async function getSettings(): Promise<Settings> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM settings');
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in out) {
      try {
        (out as Record<string, unknown>)[r.key] = JSON.parse(r.value);
      } catch {
        // битое значение — оставляем по умолчанию
      }
    }
  }
  return out;
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    JSON.stringify(value),
  );
  emitDataChange();
}
