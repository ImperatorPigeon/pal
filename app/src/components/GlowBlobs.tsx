// Розово-белые светящиеся шары внизу экрана записи (Group 5 в макете «iPhone 13 & 14 - 1»).
// Пока идёт запись — медленно плавают, дышат и переливаются, плюс чуть раздуваются от громкости голоса.
// На паузе замирают.
import { useEffect, useId } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';
import { colors } from '../theme';

// Геометрия из макета (экран 390 шириной): центр по X, центр от НИЗА экрана, радиусы.
// blur 50 в Figma заменён мягким радиальным градиентом (+BLUR к радиусу).
const BLUR = 100;
const DESIGN_W = 390;
const BLOBS = [
  { x: 71, fromBottom: 117.5, rx: 149, ry: 147.5, color: colors.accent, dur: 4200, dx: 46, dy: -28, ds: 0.18 },
  { x: 318, fromBottom: 121.5, rx: 149, ry: 147.5, color: colors.accent, dur: 5300, dx: -42, dy: -34, ds: 0.16 },
  { x: 195, fromBottom: -23.5, rx: 236, ry: 147.5, color: '#FFFFFF', dur: 6400, dx: 28, dy: -18, ds: 0.1 },
];

type Props = {
  running: boolean;
  /** громкость 0..1 — шары чуть раздуваются */
  level: number;
};

export function GlowBlobs({ running, level }: Props) {
  const { width } = useWindowDimensions();
  const k = width / DESIGN_W;
  const lvl = useSharedValue(0);

  useEffect(() => {
    lvl.value = withTiming(level, { duration: 140 });
  }, [level, lvl]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {BLOBS.map((b, i) => (
        <Blob key={i} spec={b} k={k} running={running} level={lvl} phase={i / BLOBS.length} />
      ))}
    </View>
  );
}

function Blob({
  spec,
  k,
  running,
  level,
  phase,
}: {
  spec: (typeof BLOBS)[number];
  k: number;
  running: boolean;
  level: SharedValue<number>;
  phase: number;
}) {
  const id = useId().replace(/:/g, '');
  const t = useSharedValue(phase); // 0..1..0 — плавание
  const glow = useSharedValue(0.5); // переливание яркости

  useEffect(() => {
    if (!running) {
      cancelAnimation(t);
      cancelAnimation(glow);
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    t.value = withRepeat(withTiming(t.value >= 0.5 ? 0 : 1, { duration: spec.dur, easing: ease }), -1, true);
    glow.value = withRepeat(
      withTiming(glow.value >= 0.5 ? 0 : 1, { duration: spec.dur * 0.63, easing: ease }),
      -1,
      true,
    );
  }, [running, spec.dur, t, glow]);

  const w = (spec.rx + BLUR) * 2 * k;
  const h = (spec.ry + BLUR) * 2 * k;

  const style = useAnimatedStyle(() => ({
    opacity: interpolate(glow.value, [0, 1], [0.7, 1]),
    transform: [
      { translateX: interpolate(t.value, [0, 1], [0, spec.dx * k]) },
      { translateY: interpolate(t.value, [0, 1], [0, spec.dy * k]) },
      { scale: interpolate(t.value, [0, 1], [1 - spec.ds / 2, 1 + spec.ds / 2]) + level.value * 0.14 },
    ],
  }));

  return (
    <Animated.View
      style={[
        { position: 'absolute', width: w, height: h, left: spec.x * k - w / 2, bottom: spec.fromBottom * k - h / 2 },
        style,
      ]}
    >
      <Svg width={w} height={h}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" rx="50%" ry="50%" fx="50%" fy="50%">
            <Stop offset="0" stopColor={spec.color} stopOpacity={0.6} />
            <Stop offset={String(spec.rx / (spec.rx + BLUR) - 0.1)} stopColor={spec.color} stopOpacity={0.45} />
            <Stop offset="1" stopColor={spec.color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}
