// Свечение экрана записи (макет «iPhone 13 & 14 - 1», Group 5):
// - мягкая приглушённая розовая рамка по краям — сверху и по бокам, тёмный центр;
// - розово-белые шары внизу.
// Пока идёт запись — рамка медленно дышит и «гуляет», шары плавают и переливаются, от голоса всё чуть ярче.
// На паузе замирает.
import { useEffect, useId } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, RadialGradient, Rect, Stop } from 'react-native-svg';
import { colors } from '../theme';

// Геометрия из макета (экран 390 шириной): центр по X, центр от НИЗА экрана, радиусы.
// blur 50 в Figma заменён мягким радиальным градиентом (+BLUR к радиусу).
const BLUR = 100;
// свечение — часть записи: анимируем, даже если на телефоне включено «Уменьшение движения»
const RM = ReduceMotion.Never;
const DESIGN_W = 390;
const BLOBS = [
  { x: 71, fromBottom: 117.5, rx: 149, ry: 147.5, color: colors.accent, dur: 4200, dx: 46, dy: -28, ds: 0.18 },
  { x: 318, fromBottom: 121.5, rx: 149, ry: 147.5, color: colors.accent, dur: 5300, dx: -42, dy: -34, ds: 0.16 },
  { x: 195, fromBottom: -23.5, rx: 236, ry: 147.5, color: '#FFFFFF', dur: 6400, dx: 28, dy: -18, ds: 0.1 },
];

type Props = {
  running: boolean;
  /** громкость 0..1 — свечение чуть ярче */
  level: number;
};

export function GlowBlobs({ running, level }: Props) {
  const { width } = useWindowDimensions();
  const k = width / DESIGN_W;
  const lvl = useSharedValue(0);

  useEffect(() => {
    lvl.value = withTiming(level, { duration: 140, reduceMotion: RM });
  }, [level, lvl]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <EdgeGlow running={running} level={lvl} />
      {BLOBS.map((b, i) => (
        <Blob key={i} spec={b} k={k} running={running} level={lvl} phase={i / BLOBS.length} />
      ))}
    </View>
  );
}

/** «Медленная волна» 0..1..0 на время записи. */
function useLoop(running: boolean, dur: number, start = 0) {
  const v = useSharedValue(start);
  useEffect(() => {
    if (!running) {
      cancelAnimation(v);
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    v.value = withRepeat(withTiming(v.value >= 0.5 ? 0 : 1, { duration: dur, easing: ease, reduceMotion: RM }), -1, true, undefined, RM);
  }, [running, dur, v]);
  return v;
}

// Рамка: эллиптическая виньетка — в центре прозрачно, к краям приглушённый розовый (как в макете:
// сверху и по бокам, низ перекрывают шары). Слой больше экрана, поэтому его можно двигать и масштабировать.
function EdgeGlow({ running, level }: { running: boolean; level: SharedValue<number> }) {
  const { width, height } = useWindowDimensions();
  const id = useId().replace(/:/g, '');
  const enter = useSharedValue(0);
  const breath = useLoop(running, 2800);
  const drift = useLoop(running, 4300, 0.5);
  const sway = useLoop(running, 5200, 0.3);

  useEffect(() => {
    enter.value = withTiming(1, { duration: 1100, easing: Easing.out(Easing.cubic), reduceMotion: RM });
  }, [enter]);

  // эллипс почти по размеру экрана: верхний край экрана — на краю эллипса, бока — близко к нему.
  // Слой вдвое больше экрана (за эллипсом — тот же цвет), чтобы при движении не показывались его края.
  const RX = width * 0.575;
  const RY = height * 0.49;
  const CY = height * 0.47;
  const W = width * 2;
  const H = height * 2;

  const style = useAnimatedStyle(() => ({
    opacity: enter.value * Math.min(1, interpolate(breath.value, [0, 1], [0.5, 1]) + level.value * 0.45),
    transform: [
      { translateX: interpolate(sway.value, [0, 1], [-22, 22]) },
      { translateY: interpolate(drift.value, [0, 1], [-26, 26]) },
      // меньше масштаб — рамка толще (свечение заходит глубже в экран)
      { scaleX: interpolate(breath.value, [0, 1], [1.08, 0.92]) - level.value * 0.1 + (1 - enter.value) * 0.2 },
      { scaleY: interpolate(breath.value, [0, 1], [1.06, 0.93]) - level.value * 0.08 + (1 - enter.value) * 0.15 },
    ],
  }));

  return (
    <Animated.View
      style={[{ position: 'absolute', width: W, height: H, left: (width - W) / 2, top: CY - H / 2 }, style]}
    >
      <Svg width={W} height={H}>
        <Defs>
          <RadialGradient
            id={id}
            gradientUnits="userSpaceOnUse"
            cx={W / 2}
            cy={H / 2}
            fx={W / 2}
            fy={H / 2}
            rx={RX}
            ry={RY}
          >
            <Stop offset="0" stopColor={colors.accent} stopOpacity={0} />
            <Stop offset="0.5" stopColor={colors.accent} stopOpacity={0} />
            <Stop offset="0.78" stopColor={colors.accent} stopOpacity={0.3} />
            <Stop offset="1" stopColor={colors.accent} stopOpacity={0.55} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={W} height={H} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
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
  const t = useLoop(running, spec.dur, phase); // плавание
  const glow = useLoop(running, spec.dur * 0.63, 0.5); // переливание яркости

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
