// Общие элементы из макета (тёмная версия).
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { colors, fonts, layout, radius, spacing, type } from '../theme';
import SearchIcon from '../../assets/design/v2/search.svg';
import SearchActiveIcon from '../../assets/design/v2/search-active.svg';
import GearIcon from '../../assets/design/v2/gear.svg';
import ShareIcon from '../../assets/design/v2/share.svg';
import BackButtonSvg from '../../assets/design/v2/back-button.svg';
import Spark from '../../assets/design/v2/spark.svg';
import CheckOn from '../../assets/design/v2/check-on.svg';
import type { RecordingStatus } from '../data/types';
import { Glass } from './Glass';

/** Фон всего приложения: градиент чёрный → тёмно-сливовый. */
export function Background() {
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={colors.bgTop} />
          <Stop offset="1" stopColor={colors.bgBottom} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#bg)" />
    </Svg>
  );
}

/** Экран: прозрачный (фон общий), отступы как в макете. */
export function Sheet({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View style={[s.screen, { paddingTop: Math.max(layout.screenPadTop, insets.top + 4) }]}>{children}</View>;
}

/** Таблетка с иконками в шапке (лупа, шестерёнка, «поделиться»). */
export function HeaderPill({ children }: { children: ReactNode }) {
  return (
    <Glass radius={layout.headerButton / 2} tint={colors.card} style={s.headerPill}>
      {children}
    </Glass>
  );
}

/** Круглая стеклянная подложка под SVG-кнопку из макета (заливку рисует сам SVG). */
export function GlassCircle({ size, children }: { size: number; children: ReactNode }) {
  return (
    <Glass radius={size / 2} interactive style={{ width: size, height: size }}>
      {children}
    </Glass>
  );
}

export function HeaderIcon({
  kind,
  onPress,
  active,
}: {
  kind: 'search' | 'settings' | 'share';
  onPress: () => void;
  active?: boolean;
}) {
  const label = kind === 'search' ? (active ? 'Закрыть поиск' : 'Поиск') : kind === 'settings' ? 'Настройки' : 'Поделиться';
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityLabel={label}>
      {kind === 'search' ? (
        active ? (
          <SearchActiveIcon width={18} height={18} />
        ) : (
          <SearchIcon width={18} height={18} />
        )
      ) : kind === 'settings' ? (
        <GearIcon width={19.136} height={20} />
      ) : (
        <ShareIcon width={18.5} height={20.5} />
      )}
    </Pressable>
  );
}

/** Круглая кнопка 38 с шестерёнкой (детальный экран, настройки). */
export function SettingsButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityLabel="Настройки">
      <Glass radius={layout.headerButton / 2} tint={colors.card} interactive style={s.roundBtn}>
        <GearIcon width={19.136} height={20} />
      </Glass>
    </Pressable>
  );
}

export function BackButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityLabel="Назад">
      <GlassCircle size={38}>
        <BackButtonSvg width={38} height={38} />
      </GlassCircle>
    </Pressable>
  );
}

/** Шапка вложенных экранов: ← заголовок ⚙. */
export function ScreenHeader({ title, onBack, right }: { title: string; onBack: () => void; right?: ReactNode }) {
  return (
    <View style={s.screenHeader}>
      <BackButton onPress={onBack} />
      <Text style={type.headerDate} numberOfLines={1}>
        {title}
      </Text>
      {right ?? <View style={{ width: layout.headerButton }} />}
    </View>
  );
}

const STATUS_TEXT: Partial<Record<RecordingStatus, string>> = {
  recorded: 'в очереди..',
  transcribing: 'распознаю..',
  queued_laptop: 'ждёт ПК..',
  processing_laptop: 'улучшение..',
  error: 'ошибка',
};

/** «улучшение..» + искра справа в строке мета. */
export function StatusTag({ status, size = 'list' }: { status: RecordingStatus; size?: 'list' | 'detail' }) {
  const text = STATUS_TEXT[status];
  if (!text) return null;
  return (
    <View style={s.status}>
      <Text style={[size === 'list' ? type.listMeta : type.meta, status === 'error' && { color: colors.danger }]}>
        {text}
      </Text>
      {status !== 'error' ? <Spark width={10} height={10} /> : null}
    </View>
  );
}

/** Кружок выбора в режиме «выбрано: N». */
export function SelectMark({ on }: { on: boolean }) {
  return on ? <CheckOn width={18} height={18} /> : <View style={s.selectOff} />;
}

/** Таблетка-кнопка для действий (в макете их нет — в стиле карточек). */
export function Pill({
  title,
  onPress,
  variant = 'dark',
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'dark' | 'light' | 'danger';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [(pressed || disabled) && { opacity: 0.45 }, style]}
    >
      <Glass
        radius={radius.round}
        tint={variant === 'dark' ? 'rgba(255,255,255,0.18)' : colors.card}
        interactive
        style={s.pill}
      >
        <Text style={[type.button, variant === 'danger' && { color: colors.danger }]}>{title}</Text>
      </Glass>
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={s.section}>{children}</Text>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: 'transparent' },
  headerPill: {
    height: layout.headerButton,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  roundBtn: {
    width: layout.headerButton,
    height: layout.headerButton,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs }, // искра — вровень с текстом
  selectOff: { width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: colors.onDark },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  section: { ...type.section, fontFamily: fonts.semibold, marginTop: spacing.xl, marginBottom: spacing.sm },
});
