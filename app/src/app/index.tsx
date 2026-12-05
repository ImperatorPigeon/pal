// Экран «Список» (макет iPhone 13 & 14 - 1).
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { RecordingCard } from '../components/RecordingCard';
import { WeekStrip } from '../components/WeekStrip';
import { SearchButton, SettingsButton, Sheet } from '../components/ui';
import { useLiveQuery } from '../data/hooks';
import { daysWithRecordings, listBetween, search } from '../data/recordings';
import type { Recording } from '../data/types';
import { addDays, longDate, startOfDay, startOfWeek } from '../lib/format';
import { colors, fonts, layout, spacing, type } from '../theme';

export default function ListScreen() {
  const [day, setDay] = useState(() => startOfDay(Date.now()));
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const q = searching ? query.trim() : '';

  const { data: items } = useLiveQuery<Recording[]>(
    () => (q ? search(q) : listBetween(day, addDays(day, 1))),
    [day, q],
    [],
  );
  const weekStart = startOfWeek(day);
  const { data: marked } = useLiveQuery(() => daysWithRecordings(weekStart, addDays(weekStart, 7)), [weekStart], []);

  const open = useCallback((id: string) => router.push(`/recording/${id}`), []);
  const toggleSearch = () => {
    setSearching((v) => !v);
    setQuery('');
  };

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
              {searching ? (
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  autoFocus
                  placeholder="поиск"
                  placeholderTextColor={colors.muted}
                  style={[type.dayTitle, s.searchInput]}
                  returnKeyType="search"
                />
              ) : (
                <Text style={[type.dayTitle, s.flex]} numberOfLines={1} adjustsFontSizeToFit>
                  {longDate(day)}
                </Text>
              )}
              <View style={s.buttons}>
                <SearchButton onPress={toggleSearch} active={searching} />
                <SettingsButton onPress={() => router.push('/settings')} />
              </View>
            </View>
            {searching ? null : <WeekStrip selected={day} onSelect={setDay} daysWithData={marked} />}
          </View>
        }
        ItemSeparatorComponent={() => <View style={{ height: spacing.lg }} />}
        renderItem={({ item }) => <RecordingCard rec={item} onPress={() => open(item.id)} />}
      />
    </Sheet>
  );
}

const s = StyleSheet.create({
  content: { paddingHorizontal: layout.sheetPadX, paddingBottom: layout.sheetPadBottom },
  header: { gap: spacing.lg, marginBottom: spacing.xl },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  flex: { flex: 1 },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  searchInput: { flex: 1, padding: 0, fontFamily: fonts.medium },
});
