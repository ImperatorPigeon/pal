// Глобальный рекордер: живёт в корне приложения, нижняя панель управляет им с любого экрана.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { randomUUID } from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { File } from 'expo-file-system';
import { createRecording } from '../data/recordings';
import { getSettings } from '../data/settings';
import { persistRecording } from './files';
import { processQueue } from './transcribe';

export type RecorderPhase = 'idle' | 'recording' | 'paused' | 'saving';
export const WAVE_BARS = 33; // = числу полосок волны в макете

type RecorderApi = {
  phase: RecorderPhase;
  elapsedMs: number;
  levels: number[]; // 0..1, последние WAVE_BARS значений громкости
  moments: number[];
  permissionDenied: boolean;
  error: string | null;
  lastSavedId: string | null;
  start: () => Promise<void>;
  pause: () => void;
  resume: () => void;
  stop: () => Promise<void>;
  /** остановить и выбросить запись, ничего не сохраняя */
  discard: () => Promise<void>;
  markMoment: () => void;
};

const Ctx = createContext<RecorderApi | null>(null);

export function useRecorder(): RecorderApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useRecorder вне RecorderProvider');
  return v;
}

const MIN_SEC = 5; // короче — не сохраняем (настройка skipShort)
const OPTIONS ={ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

function dbToLevel(db: number | undefined): number {
  if (db === undefined || !Number.isFinite(db)) return 0;
  const clamped = Math.max(-55, Math.min(0, db));
  return Math.pow((clamped + 55) / 55, 1.6);
}

export function RecorderProvider({ children }: { children: ReactNode }) {
  const recorder = useAudioRecorder(OPTIONS);
  const state = useAudioRecorderState(recorder, 90);
  const [phase, setPhase] = useState<RecorderPhase>('idle');
  const [levels, setLevels] = useState<number[]>(() => Array(WAVE_BARS).fill(0));
  const [moments, setMoments] = useState<number[]>([]);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSavedId, setLastSavedId] = useState<string | null>(null);
  const startedAt = useRef(0);
  const elapsedRef = useRef(0);

  const elapsedMs = phase === 'idle' ? 0 : state.durationMillis;
  elapsedRef.current = state.durationMillis;

  // живая волна — спокойная: громкость сглажена, новая полоска раз в два замера (~180 мс)
  const smooth = useRef({ v: 0, n: 0 });
  useEffect(() => {
    if (phase !== 'recording') return;
    const sm = smooth.current;
    sm.v = sm.v * 0.65 + dbToLevel(state.metering) * 0.35;
    sm.n += 1;
    if (sm.n % 2) return;
    const v = sm.v;
    setLevels((prev) => [...prev.slice(1), v]);
  }, [state.metering, state.durationMillis, phase]);

  const start = useCallback(async () => {
    setError(null);
    try {
      const mic = await requestRecordingPermissionsAsync();
      const speech = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!mic.granted || !speech.granted) {
        setPermissionDenied(true);
        return;
      }
      setPermissionDenied(false);
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        allowsBackgroundRecording: true,
        interruptionMode: 'doNotMix',
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      setMoments([]);
      setLevels(Array(WAVE_BARS).fill(0));
      setPhase('recording');
      void activateKeepAwakeAsync('recording');
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch (e) {
      setError(`запись не началась: ${e instanceof Error ? e.message : String(e)}`);
      setPhase('idle');
    }
  }, [recorder]);

  const pause = useCallback(() => {
    recorder.pause();
    setPhase('paused');
    void Haptics.selectionAsync();
  }, [recorder]);

  const resume = useCallback(() => {
    recorder.record();
    setPhase('recording');
    void Haptics.selectionAsync();
  }, [recorder]);

  const markMoment = useCallback(() => {
    if (phase !== 'recording' && phase !== 'paused') return;
    const sec = Math.round(elapsedRef.current / 100) / 10;
    setMoments((m) => [...m, sec]);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [phase]);

  const stop = useCallback(async () => {
    if (phase !== 'recording' && phase !== 'paused') return;
    setPhase('saving');
    const durationSec = elapsedRef.current / 1000;
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, allowsBackgroundRecording: false });
      const uri = recorder.uri;
      if (!uri) throw new Error('нет файла записи');
      if (durationSec < MIN_SEC && (await getSettings()).skipShort) {
        // слишком короткая — случайное нажатие: не сохраняем
        try {
          new File(uri).delete();
        } catch {
          // временный файл — iOS всё равно уберёт
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        return;
      }
      const tmpId = randomUUID();
      const audioFile = persistRecording(uri, tmpId);
      const rec = await createRecording({
        durationSec,
        audioFile,
        moments,
        createdAt: startedAt.current,
      });
      setLastSavedId(rec.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      void processQueue();
    } catch (e) {
      setError(`не удалось сохранить: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      deactivateKeepAwake('recording');
      setPhase('idle');
      setMoments([]);
      setLevels(Array(WAVE_BARS).fill(0));
    }
  }, [phase, recorder, moments]);

  const discard = useCallback(async () => {
    if (phase !== 'recording' && phase !== 'paused') return;
    setPhase('saving');
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, allowsBackgroundRecording: false });
      const uri = recorder.uri;
      if (uri) {
        try {
          new File(uri).delete();
        } catch {
          // временный файл — iOS всё равно уберёт
        }
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } catch (e) {
      setError(`не удалось остановить: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      deactivateKeepAwake('recording');
      setPhase('idle');
      setMoments([]);
      setLevels(Array(WAVE_BARS).fill(0));
    }
  }, [phase, recorder]);

  const api: RecorderApi = {
    phase,
    elapsedMs,
    levels,
    moments,
    permissionDenied,
    error,
    lastSavedId,
    start,
    pause,
    resume,
    stop,
    discard,
    markMoment,
  };
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
