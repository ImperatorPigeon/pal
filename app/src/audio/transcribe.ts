// Распознавание Apple on-device из файла + очередь (модуль умеет одну задачу за раз).
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { listWords } from '../data/dictionary';
import { backfillExtras, getRecording, isUploaded, listByStatus, refreshExtras, updateRecording } from '../data/recordings';
import { getSettings } from '../data/settings';
import type { Segment } from '../data/types';
import { audioUri } from './files';
import { laptopReady, syncNow } from '../sync/sync';
import { notifyTextReady } from '../lib/notify';

export const LOCALE = 'ru-RU';

type Result = { text: string; segments: Segment[] };

function recognizeFile(uri: string, opts: { onDeviceOnly: boolean; words: string[] }): Promise<Result> {
  return new Promise((resolve, reject) => {
    // На iOS 18+ длинный файл может прийти несколькими финальными кусками — склеиваем.
    const finals: string[] = [];
    const segments: Segment[] = [];
    let offset = 0;
    let failed: string | null = null;

    const subs = [
      ExpoSpeechRecognitionModule.addListener('result', (e) => {
        if (!e.isFinal) return;
        const r = e.results[0];
        if (!r) return;
        const text = r.transcript.trim();
        if (!text) return;
        const last = finals[finals.length - 1];
        if (last !== undefined && text.startsWith(last)) {
          finals[finals.length - 1] = text; // тот же кусок, только длиннее
        } else {
          finals.push(text);
          if (segments.length) offset = segments[segments.length - 1].end;
        }
        for (const s of r.segments ?? []) {
          segments.push({
            start: offset + s.startTimeMillis / 1000,
            end: offset + s.endTimeMillis / 1000,
            text: s.segment,
          });
        }
      }),
      ExpoSpeechRecognitionModule.addListener('error', (e) => {
        // no-speech — не ошибка, просто тишина
        if (e.error !== 'no-speech') failed = `${e.error}: ${e.message}`;
      }),
      ExpoSpeechRecognitionModule.addListener('end', () => {
        subs.forEach((s) => s.remove());
        if (failed) reject(new Error(failed));
        else resolve({ text: finals.join(' '), segments });
      }),
    ];

    try {
      ExpoSpeechRecognitionModule.start({
        lang: LOCALE,
        requiresOnDeviceRecognition: opts.onDeviceOnly,
        addsPunctuation: true,
        interimResults: false,
        continuous: true,
        contextualStrings: opts.words.slice(0, 100),
        audioSource: { uri },
      });
    } catch (e) {
      subs.forEach((s) => s.remove());
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

let running = false;

/** Распознаёт все записи со статусом recorded. Безопасно вызывать сколько угодно раз. */
export async function processQueue(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const [next] = await listByStatus(['recorded']);
      if (!next) break;
      const uri = audioUri(next.audioFile);
      if (!uri) {
        await updateRecording(next.id, { status: 'error', errorMessage: 'аудиофайл не найден' });
        continue;
      }
      // ПК на связи — отдаём запись GigaAM на ПК (точнее Apple), там же ИИ сделает заголовок и саммари.
      // Нет связи — распознаём на телефоне, как раньше.
      if (await laptopReady()) {
        await updateRecording(next.id, { status: 'queued_laptop', errorMessage: null });
        continue;
      }
      await updateRecording(next.id, { status: 'transcribing', errorMessage: null });
      try {
        const [settings, words] = await Promise.all([getSettings(), listWords()]);
        const res = await recognizeFile(uri, {
          onDeviceOnly: settings.onDeviceOnly,
          words: words.map((w) => w.word),
        });
        await updateRecording(next.id, {
          transcriptRaw: res.text,
          segments: res.segments,
          status: 'transcribed',
          processedBy: { ...next.processedBy, transcript: 'apple' },
        });
        if (res.text) {
          await refreshExtras(next.id); // заголовок, пункты, цитата — сразу, без ИИ
          const fresh = await getRecording(next.id);
          void notifyTextReady(next.id, fresh?.title || res.text.slice(0, 80));
        }
      } catch (e) {
        await updateRecording(next.id, {
          status: 'error',
          errorMessage: e instanceof Error ? e.message : String(e),
        });
      }
    }
  } finally {
    running = false;
    void syncNow(); // текст готов — сразу отправляем на ноут
  }
}

/** При запуске: то, что «зависло» в распознавании (приложение закрыли), возвращаем в очередь. */
export async function recoverQueue(): Promise<void> {
  const stuck = await listByStatus(['transcribing']);
  for (const r of stuck) await updateRecording(r.id, { status: 'recorded' });
  // ждали ПК, но так и не отправили, а ПК сейчас недоступен — распознаём на телефоне
  if (!(await laptopReady())) {
    for (const r of await listByStatus(['queued_laptop'])) {
      if (r.processedBy.transcript || r.transcriptRaw) continue;
      if (!(await isUploaded(r.id))) await updateRecording(r.id, { status: 'recorded' });
    }
  }
  void processQueue();
  void backfillExtras().catch(() => undefined); // старые записи без заголовка/пунктов/цитаты
}

export async function retranscribe(id: string): Promise<void> {
  await updateRecording(id, { status: 'recorded', errorMessage: null });
  void processQueue();
}
