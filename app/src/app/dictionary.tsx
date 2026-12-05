// Словарик: названия и сленг. Уходят в подсказки распознаванию Apple и в шаблон для Claude.
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Glass } from '../components/Glass';
import { BackButton, Pill, Sheet } from '../components/ui';
import { addWord, listWords, removeWord } from '../data/dictionary';
import { useLiveQuery } from '../data/hooks';
import { colors, fonts, layout, radius, spacing, type } from '../theme';

export default function DictionaryScreen() {
  const { data: words } = useLiveQuery(listWords, [], []);
  const [draft, setDraft] = useState('');

  const add = async () => {
    if (await addWord(draft)) setDraft('');
  };

  return (
    <Sheet>
      <FlatList
        data={words}
        keyExtractor={(w) => w.id}
        contentContainerStyle={s.pad}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ gap: spacing.lg, marginBottom: spacing.lg }}>
            <View style={s.header}>
              <BackButton onPress={() => router.back()} />
              <Text style={type.headerDate}>Словарик</Text>
              <View style={{ width: layout.headerButton }} />
            </View>
            <View style={s.addRow}>
              <Glass radius={22} tint={colors.card} style={s.inputWrap}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={add}
                placeholder="новое слово"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                style={s.input}
              />
              </Glass>
              <Pill title="добавить" onPress={add} disabled={!draft.trim()} />
            </View>
          </View>
        }
        renderItem={({ item }) => (
          <Glass radius={radius.card} tint={colors.card} style={s.row}>
            <Text style={type.cardTitle}>{item.word}</Text>
            <Pressable onPress={() => removeWord(item.id)} hitSlop={10} accessibilityLabel={`Удалить ${item.word}`}>
              <Text style={[type.meta, { color: colors.danger }]}>удалить</Text>
            </Pressable>
          </Glass>
        )}
        ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
      />
    </Sheet>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: layout.screenPadX, paddingBottom: layout.navBand },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  inputWrap: { flex: 1, height: 44, justifyContent: 'center', paddingHorizontal: spacing.lg },
  input: { fontFamily: fonts.regular, fontSize: 16, color: colors.ink, padding: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.cardPadX,
    paddingVertical: spacing.md,
  },
});
