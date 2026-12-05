import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';

// Высоты полосок из макета (вектор «Голосовая волна», 33 полоски, шаг 6.35, толщина 4).
const DESIGN_HEIGHTS = [
  12.5, 20.6, 29.6, 18.8, 34.9, 43, 27.8, 15.2, 22.4, 10.75, 6.3, 9.85, 17.9, 26.9, 17, 32.25, 39.4, 24.2, 14.3,
  7.2, 4.5, 8.1, 16.1, 25.1, 36.7, 28.7, 19.7, 31.35, 21.5, 11.65, 17, 9.85, 6.3,
];
export const BAR_COUNT = DESIGN_HEIGHTS.length;
const BAR_W = 4;
const GAP = 2.35;
const MAX = 43;

type Props = {
  /** null — статичная волна из макета; массив 0..1 — живая громкость */
  levels: number[] | null;
  dim?: boolean;
  color?: string;
};

export function Waveform({ levels, dim, color = colors.onDark }: Props) {
  return (
    <View style={[s.row, dim && s.dim]}>
      {DESIGN_HEIGHTS.map((h, i) => {
        const height = levels ? 0 + Math.max(0, Math.min(1, levels[i] ?? 0)) * MAX : h;
        return <View key={i} style={[s.bar, { height: height + BAR_W, backgroundColor: color }]} />;
      })}
    </View>
  );
}

const s = StyleSheet.create({
  row: {
    width: BAR_COUNT * BAR_W + (BAR_COUNT - 1) * GAP,
    height: MAX + BAR_W,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bar: { width: BAR_W, borderRadius: BAR_W / 2 },
  dim: { opacity: 0.35 },
});
