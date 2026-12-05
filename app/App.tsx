// Фаза 0: проверка рисков.
// Одна кнопка: записать 10 секунд → распознать на телефоне (Apple on-device, ru-RU).
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { colors, font, radius, spacing } from './src/theme';

const LOCALE = 'ru-RU';
const RECORD_SECONDS = 10;
const TEST_WORDS = ['FiveM', 'sync hub', 'T.O.S.'];

type Phase = 'idle' | 'recording' | 'recognizing';

export default function App() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [phase, setPhase] = useState<Phase>('idle');
  const [secondsLeft, setSecondsLeft] = useState(RECORD_SECONDS);
  const [onDeviceOnly, setOnDeviceOnly] = useState(true);
  const [info, setInfo] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [timing, setTiming] = useState('');
  const [lastUri, setLastUri] = useState<string | null>(null);
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // --- диагностика при запуске ---
  useEffect(() => {
    (async () => {
      const lines: string[] = [];
      const mic = await requestRecordingPermissionsAsync();
      lines.push(`микрофон: ${mic.granted ? 'да' : 'НЕТ'}`);
      const sr = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      lines.push(`распознавание речи: ${sr.granted ? 'да' : 'НЕТ'}`);
      lines.push(`isRecognitionAvailable: ${ExpoSpeechRecognitionModule.isRecognitionAvailable()}`);
      lines.push(
        `supportsOnDeviceRecognition (язык телефона): ${ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()}`,
      );
      try {
        const loc = await ExpoSpeechRecognitionModule.getSupportedLocales({});
        const has = (arr: string[]) => arr.some((l) => l.toLowerCase().replace('_', '-') === 'ru-ru');
        lines.push(`ru-RU среди языков: ${has(loc.locales)}`);
        lines.push(`ru-RU установлен на телефоне: ${has(loc.installedLocales)}`);
      } catch (e) {
        lines.push(`getSupportedLocales ошибка: ${String(e)}`);
      }
      setInfo(lines);
    })();
  }, []);

  // --- события распознавания ---
  useSpeechRecognitionEvent('result', (e) => {
    const t = e.results[0]?.transcript ?? '';
    setText(t);
    if (e.isFinal) finishTiming();
  });
  useSpeechRecognitionEvent('error', (e) => {
    setError(`${e.error}: ${e.message}`);
  });
  useSpeechRecognitionEvent('end', () => {
    finishTiming();
    setPhase('idle');
  });

  function finishTiming() {
    if (!startedAt.current) return;
    const sec = (Date.now() - startedAt.current) / 1000;
    setTiming(`распознано за ${sec.toFixed(1)} с`);
    startedAt.current = 0;
  }

  // --- запись ---
  async function startRecording() {
    setText('');
    setError('');
    setTiming('');
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setPhase('recording');
      setSecondsLeft(RECORD_SECONDS);
      let left = RECORD_SECONDS;
      timer.current = setInterval(() => {
        left -= 1;
        setSecondsLeft(left);
        if (left <= 0) stopRecording();
      }, 1000);
    } catch (e) {
      setError(`запись не началась: ${String(e)}`);
      setPhase('idle');
    }
  }

  async function stopRecording() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      const uri = recorder.uri;
      setLastUri(uri);
      if (!uri) throw new Error('нет файла записи');
      recognize(uri);
    } catch (e) {
      setError(`ошибка остановки: ${String(e)}`);
      setPhase('idle');
    }
  }

  // --- распознавание из файла ---
  function recognize(uri: string) {
    setText('');
    setError('');
    setTiming('');
    setPhase('recognizing');
    startedAt.current = Date.now();
    ExpoSpeechRecognitionModule.start({
      lang: LOCALE,
      requiresOnDeviceRecognition: onDeviceOnly,
      addsPunctuation: true,
      interimResults: false,
      contextualStrings: TEST_WORDS,
      audioSource: { uri },
    });
  }

  const busy = phase !== 'idle';
  const label =
    phase === 'recording' ? `Стоп (${secondsLeft})` : phase === 'recognizing' ? 'Распознаю…' : `Записать ${RECORD_SECONDS} сек`;

  return (
    <ScrollView style={s.root} contentContainerStyle={s.content}>
      <StatusBar style="light" />
      <Text style={s.h1}>pal · фаза 0</Text>

      <View style={s.card}>
        {info.length === 0 ? <Text style={s.muted}>проверяю…</Text> : info.map((l) => <Text key={l} style={s.mono}>{l}</Text>)}
      </View>

      <View style={s.row}>
        <Text style={s.body}>Только на телефоне (on-device)</Text>
        <Switch value={onDeviceOnly} onValueChange={setOnDeviceOnly} disabled={busy} />
      </View>

      <Pressable
        style={[s.button, phase === 'recording' && s.buttonRec, phase === 'recognizing' && s.buttonBusy]}
        disabled={phase === 'recognizing'}
        onPress={phase === 'recording' ? stopRecording : startRecording}
      >
        <Text style={s.buttonText}>{label}</Text>
      </Pressable>

      {lastUri && !busy ? (
        <Pressable style={s.secondary} onPress={() => recognize(lastUri)}>
          <Text style={s.body}>Распознать последнюю запись ещё раз</Text>
        </Pressable>
      ) : null}

      {timing ? <Text style={s.ok}>{timing}</Text> : null}
      {error ? <Text style={s.error}>{error}</Text> : null}

      <View style={s.card}>
        <Text style={s.muted}>Результат:</Text>
        <Text style={s.body} selectable>
          {text || '—'}
        </Text>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.md, paddingTop: 70, gap: spacing.md },
  h1: { color: colors.text, fontSize: font.title, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  body: { color: colors.text, fontSize: font.body },
  muted: { color: colors.textMuted, fontSize: font.small },
  mono: { color: colors.text, fontSize: font.small, fontFamily: 'Menlo' },
  ok: { color: colors.ok, fontSize: font.body },
  error: { color: colors.error, fontSize: font.body },
  button: {
    backgroundColor: colors.accent,
    borderRadius: radius.lg,
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  buttonRec: { backgroundColor: '#B3261E' },
  buttonBusy: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: font.title, fontWeight: '700' },
  secondary: { borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, padding: spacing.md, alignItems: 'center' },
});
