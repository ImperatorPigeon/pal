// Список записей (макет «iPhone 13 & 14 - 3»).
// Сверху — мордочка пала (components/PalFace.tsx), выключается в настройках; без неё — обычная шапка.
// Поиск (макет «- 5»): лупа в шапке → поверх списка затемнение, поле поиска и результаты.
// Выбор (макет «- 6»): долгое нажатие на карточку → «выбрано: N», кружки, «поделиться».
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { router } from 'expo-router';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Glass } from '../components/Glass';
import { PalPanel, PalTouch, usePal, usePalLayout } from '../components/PalFace';
import { RecordingCard } from '../components/RecordingCard';
import { HeaderIcon, HeaderPill, Sheet } from '../components/ui';
import { useLiveQuery } from '../data/hooks';
import { listBetween, search } from '../data/recordings';
import { DEFAULT_SETTINGS, getSettings, type Settings } from '../data/settings';
import type { Recording } from '../data/types';
import { buildReflectionText, shareText } from '../lib/claude';
import { colors, layout, radius, spacing, type } from '../theme';
import SearchFieldIcon from '../../assets/design/v2/search-field.svg';

const FAR_FUTURE = 8.64e15;

export default function ListScreen() {
  const insets = useSafeAreaInsets();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const q = query.trim();

  const { data: items } = useLiveQuery<Recording[]>(() => listBetween(0, FAR_FUTURE), [], []);
  const { data: found } = useLiveQuery<Recording[]>(() => (q ? search(q) : Promise.resolve([])), [q], []);

  const { data: settings, loaded } = useLiveQuery<Settings>(getSettings, [], DEFAULT_SETTINGS);
  const face = settings.palFace;
  const pal = usePal();
  const { travel } = usePalLayout();
  const { height } = useWindowDimensions();
  const list = useRef<FlatList<Recording>>(null);
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const toTop = () => list.current?.scrollToOffset({ offset: 0, animated: true });

  const open = useCallback((id: string) => router.push(`/recording/${id}`), []);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next.size ? next : null; // сняли последний — выходим из режима выбора
    });

  const shareSelected = async () => {
    if (!selected) return;
    const recs = items.filter((r) => selected.has(r.id));
    if (recs.length) await shareText(await buildReflectionText(recs));
  };

  const toggleSearch = () => {
    setSearching((v) => !v);
    setQuery('');
  };

  const listPadTop = Math.max(layout.screenPadTop, insets.top + 4);
  const header = useMemo(
    () => (
      <View style={s.header}>
        <Text style={type.screenTitle} numberOfLines={1}>
          {selected ? `выбрано: ${selected.size}` : 'pal'}
        </Text>
        <HeaderPill>
          {selected ? <HeaderIcon kind="share" onPress={() => void shareSelected()} /> : null}
          <HeaderIcon kind="search" onPress={toggleSearch} active={searching} />
          <HeaderIcon kind="settings" onPress={() => router.push('/settings')} />
        </HeaderPill>
      </View>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, searching, items],
  );

  if (!loaded) return null; // доля секунды, пока читаются настройки, — чтобы экран не перестраивался на глазах

  const Screen = face ? FaceScreen : Sheet;
  return (
    <Screen>
      <Animated.FlatList
        ref={list}
        data={items}
        keyExtractor={(r) => r.id}
        // с мордочкой список всегда можно прокрутить настолько, чтобы она свернулась, даже если записей мало
        contentContainerStyle={[s.content, face && { minHeight: height + travel }]}
        onScroll={onScroll}
        scrollEventThrottle={16}
        // не застревать на полпути: мордочка либо раскрыта, либо свёрнута, дальше список листается свободно
        snapToOffsets={face ? [0, travel] : undefined}
        snapToEnd={false}
        ListHeaderComponent={
          face ? <PalTouch pal={pal} /> : <View style={s.headerWrap}>{searching ? <View style={s.headerSpacer} /> : header}</View>
        }
        ItemSeparatorComponent={Gap}
        renderItem={({ item }) => (
          <RecordingCard
            rec={item}
            selected={selected ? selected.has(item.id) : undefined}
            onPress={() => (selected ? toggle(item.id) : open(item.id))}
            onLongPress={() => toggle(item.id)}
          />
        )}
      />

      {face ? (
        <PalPanel
          pal={pal}
          scrollY={scrollY}
          header={searching ? null : header}
          hideEyes={searching ? 'always' : selected ? 'small' : 'never'}
          onSmallPress={toTop}
        />
      ) : null}

      {searching ? (
        <View style={[StyleSheet.absoluteFill, { paddingTop: listPadTop }]}>
          <BlurView intensity={6} tint="dark" style={StyleSheet.absoluteFill} />
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.dimOverlay }]} onPress={toggleSearch} />
          <FlatList
            data={found}
            keyExtractor={(r) => r.id}
            contentContainerStyle={s.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListHeaderComponent={
              <View style={{ marginBottom: spacing.lg }}>
                {header}
                <Glass radius={22} tint={colors.card} style={[s.searchField, { marginTop: spacing.xl }]}>
                  <SearchFieldIcon width={18} height={18} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    autoFocus
                    placeholder="поиск"
                    placeholderTextColor={colors.inkSoft}
                    style={[type.searchInput, s.searchInput]}
                    returnKeyType="search"
                    selectionColor={colors.accent}
                  />
                </Glass>
              </View>
            }
            ItemSeparatorComponent={Gap}
            renderItem={({ item }) => <RecordingCard rec={item} onPress={() => open(item.id)} />}
          />
        </View>
      ) : null}
    </Screen>
  );
}

/** Экран с мордочкой: панель начинается от самого верха, под часами, поэтому без отступа. */
const FaceScreen = ({ children }: { children: ReactNode }) => <View style={{ flex: 1 }}>{children}</View>;

const Gap = () => <View style={{ height: spacing.lg }} />;

const s = StyleSheet.create({
  content: { paddingHorizontal: layout.screenPadX, paddingBottom: layout.navBand + spacing.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerWrap: { marginBottom: spacing.xl },
  headerSpacer: { height: layout.headerButton },
  searchField: {
    height: 44,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  searchInput: { flex: 1, padding: 0 },
});
