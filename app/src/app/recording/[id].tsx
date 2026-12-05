// Экран «Запись детально» (макет «iPhone 13 & 14 - 4»):
// карточка сути (дата → заголовок → пункты → цитата) → плеер → «Полная расшифровка» → действия.
import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { audioUri, deleteAudio } from '../../audio/files';
import { retranscribe } from '../../audio/transcribe';
import { Glass } from '../../components/Glass';
import { Player } from '../../components/Player';
import { recordingTitle } from '../../components/RecordingCard';
import { BackButton, Pill, SettingsButton, Sheet, StatusTag } from '../../components/ui';
import { addWord } from '../../data/dictionary';
import { useLiveQuery } from '../../data/hooks';
import {
  deleteRecording,
  displayText,
  editRecordingManually,
  refreshExtras,
  getRecording,
  revertTranscriptEdit,
} from '../../data/recordings';
import { buildSummaryText, shareText } from '../../lib/claude';
import { reprocessOnLaptop, useLaptop } from '../../sync/sync';
import { longDate, shortDate } from '../../lib/format';
import { colors, layout, radius, spacing, type } from '../../theme';

export default function RecordingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: rec, loaded } = useLiveQuery(() => getRecording(id), [id], null);

  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  // редактирование — только после кнопки «редактировать»
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const laptop = useLaptop();

  // подтягиваем свежие данные, пока я не редактирую
  useEffect(() => {
    if (!rec || editing) return;
    setTitle(recordingTitle(rec));
    setText(displayText(rec));
  }, [rec, editing]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };

  if (!rec) {
    return (
      <Sheet>
        <View style={s.pad}>
          <View style={s.header}>
            <BackButton onPress={() => router.back()} />
          </View>
          {loaded ? <Text style={type.body}>Запись не найдена.</Text> : null}
        </View>
      </Sheet>
    );
  }

  const selectedWord = text.slice(selection.start, selection.end).trim();
  const edited = rec.transcriptEdited !== null;
  const pinnedQuote = rec.quotes.find((q) => q.pinned) ?? rec.quotes[0];

  const startEdit = () => {
    setSelection({ start: 0, end: 0 });
    setEditing(true);
  };

  const cancelEdit = () => {
    setTitle(recordingTitle(rec));
    setText(displayText(rec));
    setSelection({ start: 0, end: 0 });
    setEditing(false);
  };

  const saveEdit = async () => {
    const t = title.trim();
    if (t && t !== recordingTitle(rec)) await editRecordingManually(rec.id, 'title', { title: t });
    if (text !== displayText(rec)) {
      await editRecordingManually(rec.id, 'transcript', { transcriptEdited: text });
      await refreshExtras(rec.id); // пункты и цитата — по исправленному тексту
    }
    setSelection({ start: 0, end: 0 });
    setEditing(false);
    flash('сохранено');
  };

  const toDictionary = async () => {
    const ok = await addWord(selectedWord);
    void Haptics.selectionAsync();
    flash(ok ? `«${selectedWord}» в словарике` : 'уже есть в словарике');
    setSelection({ start: selection.end, end: selection.end });
  };

  const sendToClaude = async () => shareText(await buildSummaryText({ ...rec, transcriptEdited: text }));

  const copy = async () => {
    await Clipboard.setStringAsync(text);
    flash('скопировано');
  };

  const remove = () =>
    Alert.alert('Удалить запись?', 'Аудио и текст удалятся с телефона.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: async () => {
          deleteAudio(rec.audioFile);
          await deleteRecording(rec.id);
          router.back();
        },
      },
    ]);

  const rerun = () =>
    Alert.alert(
      'Распознать заново?',
      edited ? 'Твоя правка текста останется, обновится только исходный текст.' : 'Текст распознается ещё раз на телефоне.',
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Распознать', onPress: () => retranscribe(rec.id) },
      ],
    );

  const busy = rec.status === 'recorded' || rec.status === 'transcribing';
  const laptopBusy = rec.status === 'queued_laptop' || rec.status === 'processing_laptop';

  const onLaptop = async () => {
    try {
      await reprocessOnLaptop(rec.id);
      flash('отправлено на ноут');
    } catch (e) {
      flash(`ноут: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <Sheet>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
          <View style={s.header}>
            <BackButton onPress={() => router.back()} />
            <Text style={type.headerDate}>{longDate(rec.createdAt).toLowerCase()}</Text>
            <SettingsButton onPress={() => router.push('/settings')} />
          </View>

          {/* суть: дата → заголовок → пункты → цитата */}
          <Glass radius={radius.card} tint={colors.card} style={[s.card, s.cardTall]}>
            <View style={s.metaRow}>
              <Text style={type.meta}>{shortDate(rec.createdAt)}</Text>
              <StatusTag status={rec.status} size="detail" />
            </View>
            {editing ? (
              <TextInput
                value={title}
                onChangeText={setTitle}
                style={[type.cardTitle, s.input, s.editable]}
                multiline
                blurOnSubmit
                returnKeyType="done"
                selectionColor={colors.accent}
              />
            ) : (
              <Text style={type.cardTitle} selectable>
                {title}
              </Text>
            )}
            {rec.bullets.length ? (
              <View style={{ gap: spacing.xxs }}>
                {rec.bullets.map((b, i) => (
                  <Text key={i} style={type.body}>
                    — {b}
                  </Text>
                ))}
              </View>
            ) : null}
            {pinnedQuote ? <Text style={type.cardTitle}>«{pinnedQuote.text}»</Text> : null}
          </Glass>

          <Player uri={audioUri(rec.audioFile)} durationSec={rec.durationSec} moments={rec.moments} />

          {/* полный текст */}
          <Glass radius={radius.card} tint={colors.card} style={[s.card, s.cardTall]}>
            <View style={s.metaRow}>
              <Text style={type.cardTitle}>Полная расшифровка</Text>
            </View>
            {edited && !editing ? (
              <Text style={[type.meta, s.link]} onPress={() => revertTranscriptEdit(rec.id)}>
                правлено · вернуть как сказано
              </Text>
            ) : null}

            {rec.status === 'error' ? (
              <View style={{ gap: spacing.sm, alignItems: 'flex-start' }}>
                <Text style={[type.body, { color: colors.danger }]}>Не получилось распознать: {rec.errorMessage}</Text>
                <Pill title="повторить" onPress={() => retranscribe(rec.id)} />
              </View>
            ) : null}

            {busy && !text ? (
              <Text style={[type.body, { color: colors.muted }]}>распознаю текст…</Text>
            ) : editing ? (
              <TextInput
                value={text}
                onChangeText={setText}
                onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
                multiline
                scrollEnabled={false}
                style={[type.body, s.input, s.editable]}
                selectionColor={colors.accent}
              />
            ) : text ? (
              <Text style={type.body} selectable>
                {text}
              </Text>
            ) : rec.status === 'transcribed' ? (
              <Text style={[type.body, { color: colors.muted }]}>тишина — текста нет</Text>
            ) : null}

            {editing && selectedWord && selectedWord.length <= 40 && !selectedWord.includes('\n') ? (
              <Pill title={`в словарик: «${selectedWord}»`} onPress={toDictionary} style={s.selfStart} />
            ) : null}
          </Glass>

          {editing ? (
            <View style={s.actions}>
              <Pill title="готово" onPress={saveEdit} />
              <Pill title="отмена" variant="light" onPress={cancelEdit} />
            </View>
          ) : (
            <View style={s.actions}>
              <Pill title="редактировать" variant="light" onPress={startEdit} disabled={busy} />
              <Pill title="в Claude" onPress={sendToClaude} disabled={!text} />
              <Pill title="копировать" variant="light" onPress={copy} disabled={!text} />
              <Pill
                title="распознать заново"
                variant="light"
                onPress={rerun}
                disabled={busy || rec.sourceDevice === 'laptop'}
              />
              {laptop.status !== 'unpaired' ? (
                <Pill
                  title="на ПК"
                  variant="light"
                  onPress={onLaptop}
                  disabled={busy || laptopBusy || laptop.status !== 'online' || !rec.audioFile}
                />
              ) : null}
              <Pill title="удалить" variant="danger" onPress={remove} />
            </View>
          )}
          {toast ? <Text style={[type.meta, s.toast]}>{toast}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Sheet>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: layout.screenPadX, paddingBottom: layout.navBand + spacing.lg, gap: spacing.xl },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  card: {
    paddingHorizontal: layout.cardPadX,
    paddingVertical: spacing.lg,
    gap: spacing.md,
  },
  cardTall: { paddingVertical: 20 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  input: { padding: 0, margin: 0, textAlignVertical: 'top' },
  // в режиме правки поле видно: тонкая рамка
  editable: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: spacing.sm },
  link: { textDecorationLine: 'underline', color: colors.muted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  selfStart: { alignSelf: 'flex-start' },
  toast: { textAlign: 'center', color: colors.muted },
});