// Мелкие общие элементы из макета.
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, layout, radius, spacing, type } from '../theme';
import Gear from '../../assets/design/gear.svg';
import BackArrow from '../../assets/design/back-arrow.svg';
import Spark from '../../assets/design/spark.svg';
import type { RecordingStatus } from '../data/types';

/** Белый лист со скруглением 32 на чёрном фоне. */
export function Sheet({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={s.frame}>
      <View style={[s.sheet, { paddingTop: Math.max(layout.sheetPadTop, insets.top + 4) }]}>{children}</View>
    </View>
  );
}

/** Чёрная круглая кнопка 25×25 (button_icon). */
export function IconButton({ onPress, children, label }: { onPress: () => void; children: ReactNode; label: string }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityLabel={label} style={s.iconBtn}>
      {children}
    </Pressable>
  );
}

export function SettingsButton({ onPress }: { onPress: () => void }) {
  return (
    <IconButton onPress={onPress} label="Настройки">
      <Gear width={12.472} height={13} />
    </IconButton>
  );
}

export function BackButton({ onPress }: { onPress: () => void }) {
  return (
    <IconButton onPress={onPress} label="Назад">
      <BackArrow width={10.6084} height={11} />
    </IconButton>
  );
}

const STATUS_TEXT: Partial<Record<RecordingStatus, string>> = {
  recorded: 'в очереди..',
  transcribing: 'распознаю..',
  queued_laptop: 'ждёт ноут..',
  processing_laptop: 'улучшение..',
  error: 'ошибка',
};

/** «улучшение..» + искра справа в строке мета. */
export function StatusTag({ status }: { status: RecordingStatus }) {
  const text = STATUS_TEXT[status];
  if (!text) return null;
  return (
    <View style={s.status}>
      <Text style={[type.meta, status === 'error' && { color: colors.danger }]}>{text}</Text>
      {status !== 'error' ? <Spark width={10} height={10} /> : null}
    </View>
  );
}

/** Чёрная таблетка-кнопка для действий (в макете их нет — сделаны в стиле button_icon). */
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
      style={({ pressed }) => [
        s.pill,
        variant === 'light' && s.pillLight,
        variant === 'danger' && s.pillDanger,
        (pressed || disabled) && { opacity: 0.5 },
        style,
      ]}
    >
      <Text style={[type.button, variant !== 'dark' && { color: variant === 'danger' ? colors.danger : colors.ink }]}>
        {title}
      </Text>
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={s.section}>{children}</Text>;
}

const s = StyleSheet.create({
  frame: { flex: 1, backgroundColor: colors.frame, paddingHorizontal: layout.sheetInset, paddingTop: layout.sheetInset },
  sheet: {
    flex: 1,
    backgroundColor: colors.sheet,
    borderRadius: radius.sheet,
    overflow: 'hidden',
  },
  iconBtn: {
    width: layout.iconButton,
    height: layout.iconButton,
    borderRadius: radius.round,
    backgroundColor: colors.frame,
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xxs },
  pill: {
    backgroundColor: colors.frame,
    borderRadius: radius.round,
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: 'center',
  },
  pillLight: { backgroundColor: colors.sheet, borderWidth: 1, borderColor: colors.inkSoft },
  pillDanger: { backgroundColor: colors.sheet, borderWidth: 1, borderColor: colors.danger },
  section: { ...type.section, fontFamily: fonts.semibold, marginTop: spacing.xl, marginBottom: spacing.sm },
});
