// Карточка записи в списке (макет «iPhone 13 & 14 - 3», в режиме выбора — «- 6»).
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { displayText } from '../data/recordings';
import type { Recording } from '../data/types';
import { clock, durationHuman, shortDate } from '../lib/format';
import { colors, layout, radius, spacing, type } from '../theme';
import { Glass } from './Glass';
import { SelectMark, StatusTag } from './ui';

export function recordingTitle(r: Recording): string {
  return r.title || `Запись ${clock(r.createdAt)}`;
}

type Props = {
  rec: Recording;
  onPress: () => void;
  onLongPress?: () => void;
  /** undefined — обычный режим; true/false — режим выбора */
  selected?: boolean;
};

export function RecordingCard({ rec, onPress, onLongPress, selected }: Props) {
  const text = displayText(rec);
  const selecting = selected !== undefined;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => pressed && { opacity: 0.7 }}
    >
      <Glass radius={radius.card} tint={selected ? colors.cardSelected : colors.card} style={s.card}>
      <View style={s.metaRow}>
        <View style={s.meta}>
          <Text style={type.listMeta}>{shortDate(rec.createdAt)}</Text>
          <Text style={type.listMeta}>{durationHuman(rec.durationSec)}</Text>
        </View>
        {selecting ? <SelectMark on={!!selected} /> : <StatusTag status={rec.status} />}
      </View>
      <Text style={type.listTitle} numberOfLines={1}>
        {recordingTitle(rec)}
      </Text>
      {text ? (
        <Text style={type.listPreview} numberOfLines={2}>
          {text}
        </Text>
      ) : rec.status === 'error' ? (
        <Text style={[type.listPreview, { color: colors.muted }]} numberOfLines={2}>
          {rec.errorMessage}
        </Text>
      ) : null}
      </Glass>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: {
    paddingHorizontal: layout.cardPadX,
    paddingVertical: 16,
    gap: spacing.md,
  },
  // высота 10 — чтобы кружок выбора (18) не раздвигал строку, как в макете
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 10 },
  meta: { flexDirection: 'row', gap: spacing.sm },
});
