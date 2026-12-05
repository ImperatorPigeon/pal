// Полоса недели из макета: 7 ячеек, выбранная чёрная, розовая точка — день с записями.
// Свайп влево/вправо листает недели.
import { useMemo, useRef } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { addDays, startOfDay, startOfWeek, weekdayShort } from '../lib/format';
import { colors, radius, spacing, type } from '../theme';
import DotPink8 from '../../assets/design/dot-pink-8.svg';

type Props = {
  selected: number; // начало выбранного дня
  onSelect: (day: number) => void;
  daysWithData: number[];
};

export function WeekStrip({ selected, onSelect, daysWithData }: Props) {
  const today = startOfDay(Date.now());
  const weekStart = startOfWeek(selected);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const has = new Set(daysWithData);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 20 && Math.abs(g.dy) < 20,
        onPanResponderRelease: (_, g) => {
          if (g.dx < -40) onSelect(Math.min(today, addDays(selectedRef.current, 7)));
          else if (g.dx > 40) onSelect(addDays(selectedRef.current, -7));
        },
      }),
    [onSelect, today],
  );

  return (
    <View style={s.row} {...pan.panHandlers}>
      {days.map((d) => {
        const isSel = d === selected;
        const future = d > today;
        return (
          <Pressable
            key={d}
            style={[s.cell, isSel && s.cellSel, future && s.future]}
            disabled={future}
            onPress={() => onSelect(d)}
          >
            <Text style={[type.dayName, isSel && s.onDark]}>{weekdayShort(d)}</Text>
            <Text style={[type.dayNum, isSel && s.onDark]}>{String(new Date(d).getDate()).padStart(2, '0')}</Text>
            <View style={s.dotSlot}>{has.has(d) ? <DotPink8 width={8} height={8} /> : null}</View>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: spacing.lg,
  },
  cell: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.inkSoft,
    borderRadius: radius.cell,
    paddingTop: 10,
    paddingBottom: 4,
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.sheet,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 5 },
  },
  cellSel: { backgroundColor: colors.frame },
  future: { opacity: 0.5 },
  onDark: { color: colors.onDark },
  dotSlot: { height: 8, justifyContent: 'center' },
});
