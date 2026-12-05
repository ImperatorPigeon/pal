// Экран «Список» (макет iPhone 13 & 14 - 1).
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { RecordingCard } from '../components/RecordingCard';
import { WeekStrip } from '../components/WeekStrip';
import { SettingsButton, Sheet } from '../components/ui';
import { useLiveQuery } from '../data/hooks';
import { daysWithRecordings, listBetween, search } from '../data/recordings';
import type { Recording } from '../data/types';
import { addDays, longDate, startOfDay, startOfWeek } from '../lib/format';
import { colors, fonts, layout, spacing, type } from '../theme';

export default function ListScreen() {
  const [day, setDay] = useState(() => startOfDay(Date.now()));
  const [query, setQuery] = useState('');
  const q = query.trim();

  const { data: items, loaded } = useLiveQuery<Recording[]>(
    () => (q ? search(q) : listBetween(day, addDays(day, 1))),
    [day, q],
    [],
  );
  const weekStart = startOfWeek(day);
  const { data: marked } = useLiveQuery(() => daysWithRecordings(weekStart, addDays(weekStart, 7)), [weekStart], []);

  const open = useCallback((id: string) => router.push(`/recording/${id}`), []);

  return (
    <Sheet>
      <FlatList
        data={items}
        keyExtractor={(r) => r.id}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={s.header}>
            <View style={s.titleRow}>
              <Text style={type.dayTitle} numberOfLines={1} adjustsFontSizeToFit>
                {longDate(day)}
              </Text>
              <SettingsButton onPress={() => router.push('/settings')} />
            </View>
            <WeekStrip selected={day} onSelect={setDay} daysWithData={marked} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="поиск по всем записям"
              placeholderTextColor={colors.muted}
              style={s.search}
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
          </View>
        }
        ItemSeparatorComponent={() => <View style={{ height: spacing.lg }} />}
        renderItem={({ item }) => <RecordingCard rec={item} onPress={() => open(item.id)} />}
        ListEmptyComponent={
          loaded ? (
            <View style={s.empty}>
              <Text style={type.cardTitle}>{q ? 'Ничего не нашлось' : 'Пока пусто'}</Text>
              <Text style={[type.body, { color: colors.muted }]}>
                {q ? 'Попробуй другое слово.' : 'Нажми ▶ внизу, чтобы записать заметку.'}
              </Text>
            </View>
          ) : undefined
        }
      />
    </Sheet>
  );
}

const s = StyleSheet.create({
  content: { paddingHorizontal: layout.sheetPadX, paddingBottom: layout.sheetPadBottom },
  header: { gap: spacing.lg, marginBottom: spacing.xl },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  search: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.ink,
    paddingVertical: spacing.sm,
  },
  empty: { borderTopWidth: 1, borderTopColor: colors.ink, paddingTop: spacing.lg, gap: spacing.sm },
});
