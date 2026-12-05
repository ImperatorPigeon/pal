// Слияние записи по полям — тот же алгоритм, что на ноуте (server/pal_server/store.py → merge).
// 1. manualFields сливается как поле: побеждает более свежий список.
// 2. Поле под ручной защитой берётся с той стороны, где оно помечено ручным.
// 3. Остальные поля — кто позже изменил, тот и прав.

export const SYNC_FIELDS = [
  'createdAt',
  'sourceDevice',
  'durationSec',
  'language',
  'transcriptRaw',
  'transcriptClean',
  'transcriptEdited',
  'segments',
  'moments',
  'title',
  'bullets',
  'quotes',
  'status',
  'processedBy',
  'errorMessage',
  'deleted',
] as const;
export type SyncField = (typeof SYNC_FIELDS)[number];

export type Wire = { id: string; fieldTimes: Record<string, number>; manualFields: string[] } & Partial<
  Record<SyncField, unknown>
> & { hasAudio?: boolean };

const MANUAL_GUARDS: Record<string, string[]> = {
  title: ['title'],
  transcript: ['transcriptEdited'],
  bullets: ['bullets'],
  quotes: ['quotes'],
};

const guardsOf = (manual: Iterable<string>) => new Set([...manual].flatMap((m) => MANUAL_GUARDS[m] ?? []));

export function merge(local: Wire, incoming: Wire): Wire {
  const lt = local.fieldTimes ?? {};
  const it = incoming.fieldTimes ?? {};
  const out: Wire = { ...local, fieldTimes: { ...lt } };
  const manual =
    (it.manualFields ?? 0) > (lt.manualFields ?? 0) ? incoming.manualFields ?? [] : local.manualFields ?? [];
  if ((it.manualFields ?? 0) > (lt.manualFields ?? 0)) out.fieldTimes.manualFields = it.manualFields;
  const guarded = guardsOf(manual);
  const gl = guardsOf(local.manualFields ?? []);
  const gi = guardsOf(incoming.manualFields ?? []);

  for (const f of SYNC_FIELDS) {
    if (!(f in incoming)) continue;
    const newer = (it[f] ?? 0) > (lt[f] ?? 0) || !(f in local);
    const take = guarded.has(f) && gl.has(f) !== gi.has(f) ? gi.has(f) : newer;
    if (take) {
      (out as Record<string, unknown>)[f] = incoming[f];
      out.fieldTimes[f] = it[f] ?? 0;
    }
  }
  out.manualFields = [...manual].sort();
  return out;
}
