// Словарик: названия и сленг. Уходят в подсказки распознаванию Apple и в шаблон для Claude.
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { BackButton, Pill, Sheet } from '../components/ui';
import { addWord, listWords, removeWord } from '../data/dictionary';
import { useLiveQuery } from '../data/hooks';
import { colors, fonts, layout, spacing, type } from '../theme';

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
              <View style={{ width: layout.iconButton }} />
            </View>
            <Text style={[type.body, { color: colors.muted }]}>
              Названия и словечки, которые распознавание путает: FiveM, sync hub, T.O.S. Они подсказываются Apple и
              подставляются в шаблон для Claude.
            </Text>
            <View style={s.addRow}>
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
              <Pill title="добавить" onPress={add} disabled={!draft.trim()} />
            </View>
          </View>
        }
        ListEmptyComponent={<Text style={[type.body, { color: colors.muted }]}>Пока пусто.</Text>}
        renderItem={({ item }) => (
          <View style={s.row}>
            <Text style={type.cardTitle}>{item.word}</Text>
            <Pressable onPress={() => removeWord(item.id)} hitSlop={10} accessibilityLabel={`Удалить ${item.word}`}>
              <Text style={[type.meta, { color: colors.danger }]}>удалить</Text>
            </Pressable>
          </View>
        )}
      />
    </Sheet>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: layout.sheetPadX, paddingBottom: layout.sheetPadBottom },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.ink,
    borderBottomWidth: 1,
    borderBottomColor: colors.inkSoft,
    paddingVertical: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.ink,
    paddingVertical: spacing.md,
  },
});
