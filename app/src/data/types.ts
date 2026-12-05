// Модель данных из SPEC.md.

export type RecordingStatus =
  | 'recorded'
  | 'transcribing'
  | 'transcribed'
  | 'queued_laptop'
  | 'processing_laptop'
  | 'done'
  | 'error';

export type Segment = { start: number; end: number; text: string };
export type Quote = { text: string; pinned: boolean; source: 'moment' | 'textrank' | 'llm' };
export type ProcessedBy = {
  transcript?: 'apple' | 'gigaam';
  extras?: 'textrank' | 'phone_llm' | 'laptop_llm';
};

/** Поля, которые я правила руками: их никогда не перезаписывает автоматика. */
export type EditableField = 'title' | 'transcript' | 'bullets' | 'quotes';

export type Recording = {
  id: string;
  createdAt: number; // ms
  updatedAt: number; // ms
  sourceDevice: 'phone' | 'laptop';
  durationSec: number;
  audioFile: string | null; // имя файла в папке audio/ (путь к контейнеру iOS меняется между установками)
  language: 'ru' | 'auto';
  transcriptRaw: string; // как сказано — хранится всегда
  transcriptClean: string; // почищенный (фаза 2+)
  transcriptEdited: string | null; // ручная правка текста
  segments: Segment[];
  moments: number[]; // секунды от начала записи
  title: string;
  bullets: string[];
  quotes: Quote[];
  status: RecordingStatus;
  processedBy: ProcessedBy;
  manualFields: EditableField[];
  errorMessage: string | null;
  fieldTimes: Record<string, number>; // время изменения каждого поля — для слияния с ноутом
};

export type DictionaryWord = { id: string; word: string; updatedAt: number };
