import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { colors } from '../theme';

// Высоты 33 полосок из вектора «Голосовая волна» (макет записи: 331×70, толщина 5).
const DESIGN = [
  20.4, 33.5, 48.1, 30.6, 56.9, 70, 45.2, 25.1, 36.5, 17.5, 10.2, 16, 29.2, 43.8, 27.7, 52.5, 64.2, 39.4, 23.3,
  11.7, 7.3, 13.1, 26.3, 40.8, 59.8, 46.7, 32.1, 51, 35, 19, 27.7, 16, 10.2,
];
export const BAR_COUNT = DESIGN.length;
const BAR_W = 5;
const WIDTH = 331;
const MAX = 70;
// полоска плавно доезжает до новой высоты (60 к/с на UI-потоке), а не прыгает раз в замер
const GLIDE = { duration: 160, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never };

type Props = {
  /** null — статичная волна из макета; массив 0..1 — живая громкость */
  levels: number[] | null;
  dim?: boolean;
  color?: string;
};

export function Waveform({ levels, dim, color = colors.onDark }: Props) {
  return (
    <View style={[s.row, dim && s.dim]}>
      {DESIGN.map((h, i) => {
        // живая волна: минимум — точка, максимум — высота полоски из макета (эффект ослаблен)
        const v = levels ? Math.max(0, Math.min(1, levels[i] ?? 0)) : 1;
        const height = levels ? Math.min(MAX, BAR_W + v * 0.85 * Math.max(h, 16)) : h;
        return <Bar key={i} height={height} color={color} />;
      })}
    </View>
  );
}

function Bar({ height, color }: { height: number; color: string }) {
  const hv = useSharedValue(height);
  useEffect(() => {
    hv.value = withTiming(height, GLIDE);
  }, [height, hv]);
  const style = useAnimatedStyle(() => ({ height: hv.value }));
  return <Animated.View style={[s.bar, { backgroundColor: color }, style]} />;
}

const s = StyleSheet.create({
  row: {
    width: WIDTH,
    maxWidth: '100%',
    height: MAX,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bar: { width: BAR_W, borderRadius: BAR_W / 2 },
  dim: { opacity: 0.35 },
});
