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

// Рамка по краю экрана — скруглённый прямоугольник, повторяющий углы iPhone (а не эллипс).
// Два слоя: широкое мягкое свечение и тонкий яркий кант. Мягкое «дышит» (толще/тоньше, ярче/тусклее),
// кант переливается в другом ритме, от голоса всё ярче и заходит глубже.
const SCREEN_R = 50; // скругление экрана iPhone
function EdgeGlow({ running, level }: { running: boolean; level: SharedValue<number> }) {
  const { width, height } = useWindowDimensions();
  const enter = useSharedValue(0);
  const breath = useLoop(running, 2600);
  const shimmer = useLoop(running, 1900, 0.5);

  useEffect(() => {
    enter.value = withTiming(1, { duration: 1100, easing: Easing.out(Easing.cubic), reduceMotion: RM });
  }, [enter]);

  // мягкий слой: масштаб ≥ 1 — края уходят за экран, видимая полоса становится тоньше
  const soft = useAnimatedStyle(() => ({
    opacity: enter.value * Math.min(1, interpolate(breath.value, [0, 1], [0.55, 1]) + level.value * 0.5),
    transform: [
      { scaleX: 1 + interpolate(breath.value, [0, 1], [0.09, 0]) * (1 - level.value) + (1 - enter.value) * 0.25 },
      { scaleY: 1 + interpolate(breath.value, [0, 1], [0.04, 0]) * (1 - level.value) + (1 - enter.value) * 0.12 },
    ],
  }));
  const rim = useAnimatedStyle(() => ({
    opacity: enter.value * Math.min(1, interpolate(shimmer.value, [0, 1], [0.35, 0.9]) + level.value * 0.4),
  }));

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, soft]}>
        <Frame w={width} h={height} band={90} layers={18} color={colors.accent} max={0.5} />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, rim]}>
        <Frame w={width} h={height} band={14} layers={5} color="#FFC4EE" max={0.75} />
      </Animated.View>
    </>
  );
}

/** Полоса свечения вдоль краёв: вложенные скруглённые рамки, к центру всё прозрачнее (размытие без фильтров). */
function Frame({ w, h, band, layers, color, max }: { w: number; h: number; band: number; layers: number; color: string; max: number }) {
  const step = band / layers;
  return (
    <Svg width={w} height={h}>
      {Array.from({ length: layers }, (_, i) => {
        const inset = i * step + step / 2;
        return (
          <Rect
            key={i}
            x={inset}
            y={inset}
            width={w - inset * 2}
            height={h - inset * 2}
            rx={Math.max(SCREEN_R - inset, 6)}
            fill="none"
            stroke={color}
            strokeWidth={step + 0.6}
            strokeOpacity={max * Math.pow(1 - i / layers, 2)}
          />
        );
      })}
    </Svg>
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
