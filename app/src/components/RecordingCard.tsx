import { Pressable, StyleSheet, Text, View } from 'react-native';
import { displayText } from '../data/recordings';
import type { Recording } from '../data/types';
import { clock, durationHuman, shortDate } from '../lib/format';
import { colors, spacing, type } from '../theme';
import { StatusTag } from './ui';

export function recordingTitle(r: Recording): string {
  return r.title || `Запись ${clock(r.createdAt)}`;
}

export function RecordingCard({ rec, onPress }: { rec: Recording; onPress: () => void }) {
  const text = displayText(rec);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, pressed && { opacity: 0.6 }]}>
      <View style={s.metaRow}>
        <View style={s.meta}>
          <Text style={type.meta}>{shortDate(rec.createdAt)}</Text>
          <Text style={type.meta}>{durationHuman(rec.durationSec)}</Text>
        </View>
        <StatusTag status={rec.status} />
      </View>
      <Text style={type.cardTitle} numberOfLines={1}>
        {recordingTitle(rec)}
      </Text>
      {text ? (
        <Text style={type.body} numberOfLines={2}>
          {text}
        </Text>
      ) : rec.status === 'error' ? (
        <Text style={[type.body, { color: colors.muted }]} numberOfLines={2}>
          {rec.errorMessage}
        </Text>
      ) : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: { borderTopWidth: 1, borderTopColor: colors.ink, paddingTop: spacing.lg, gap: spacing.md },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  meta: { flexDirection: 'row', gap: spacing.md },
});
