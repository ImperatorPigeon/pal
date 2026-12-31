// Мордочка пала на главном экране: чёрная верхняя половина и два вытянутых вверх овала-глаза.
// - Листаешь записи — панель уезжает вверх и остаётся узкой чёрной полосой с маленькими глазками.
// - Живёт сам: моргает, поглядывает по сторонам, без внимания засыпает.
// - Глаза следят за пальцем; тап — реакция; погладить (водить пальцем) — жмурится; потянуть вниз — вытягивается.
// Панель только рисует (касания проходят сквозь неё), трогают PalTouch — шапку списка под ней:
// поэтому список можно листать и прямо за мордочку.
import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { colors, layout, spacing } from '../theme';

// мордочка живая, даже если на телефоне включено «Уменьшение движения»
const RM = ReduceMotion.Never;
const EYE = { w: 50, h: 104, gap: 46 };
const SMALL = 0.27; // размер глаз в свёрнутой полосе
const CORNER = 32;
const PET_DISTANCE = 170; // сколько провести пальцем, чтобы это считалось «погладили»
const SLEEP_AFTER = 40_000;

const soft = (duration: number) => ({ duration, easing: Easing.inOut(Easing.quad), reduceMotion: RM });
// вверх — быстрый рывок, а не пружина: следующий шаг цепочки ждал бы, пока пружина совсем затихнет (секунды)
const pop = (duration: number) => ({ duration, easing: Easing.out(Easing.back(2)), reduceMotion: RM });
const spring = { damping: 11, stiffness: 190, reduceMotion: RM };

/** Где палец (первый, если их несколько). */
const point = (e: GestureResponderEvent) => e.nativeEvent.touches?.[0] ?? e.nativeEvent;

/** Размеры панели: полэкрана → узкая полоса под часами. */
export function usePalLayout() {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const top = Math.max(layout.screenPadTop, insets.top + 4);
  const full = Math.round(height * 0.5);
  const small = top + layout.headerButton + spacing.md;
  return { top, full, small, travel: full - small };
}

/** Характер: что делают глаза и как отвечают на касания. */
export function usePal() {
  const { width } = useWindowDimensions();
  const { top, full } = usePalLayout();
  const lookX = useSharedValue(0); // −1..1
  const lookY = useSharedValue(0);
  const lid = useSharedValue(1); // 1 — открыты, 0 — закрыты
  const joy = useSharedValue(0); // 1 — довольный прищур «^ ^»
  const size = useSharedValue(1);
  const hop = useSharedValue(0);
  const tilt = useSharedValue(0);

  const touch = useRef({ down: false, x: 0, y: 0, moved: 0, petted: false, at: 0 });
  const lastTouch = useRef(0);
  const asleep = useRef(false);
  const lastReaction = useRef(-1);

  const look = useCallback(
    (x: number, y: number) => {
      lookX.set(withSpring(x, { damping: 16, stiffness: 160, reduceMotion: RM }));
      lookY.set(withSpring(y, { damping: 16, stiffness: 160, reduceMotion: RM }));
    },
    [lookX, lookY],
  );

  const blink = useCallback(
    (times = 1) => {
      const one = () => withSequence(withTiming(0.06, soft(75)), withTiming(1, soft(130)));
      lid.set(times > 1 ? withSequence(one(), withDelay(70, one())) : one());
    },
    [lid],
  );

  const wake = useCallback(() => {
    lastTouch.current = Date.now();
    if (!asleep.current) return;
    asleep.current = false;
    lid.set(withTiming(1, soft(160)));
    size.set(withSequence(withTiming(1.14, pop(190)), withSpring(1, spring)));
  }, [lid, size]);

  // сам по себе — только пока главный экран открыт
  useFocusEffect(
    useCallback(() => {
      lastTouch.current = Date.now();
      let timer: ReturnType<typeof setTimeout>;
      const live = () => {
        if (!touch.current.down) {
          if (Date.now() - lastTouch.current > SLEEP_AFTER) {
            if (!asleep.current) {
              asleep.current = true;
              look(0, 0.5);
              lid.set(withTiming(0.09, soft(1400)));
            }
          } else {
            const r = Math.random();
            if (r < 0.5) blink(r < 0.12 ? 2 : 1);
            else if (r < 0.85) look(Math.random() * 1.6 - 0.8, Math.random() * 1.1 - 0.5);
            else look(0, 0);
          }
        }
        timer = setTimeout(live, 1300 + Math.random() * 2400);
      };
      timer = setTimeout(live, 900);
      return () => {
        clearTimeout(timer);
        asleep.current = false;
        lid.set(1);
        joy.set(0);
      };
    }, [blink, joy, lid, look]),
  );

  const react = useCallback(() => {
    let n = Math.floor(Math.random() * 4);
    if (n === lastReaction.current) n = (n + 1) % 4; // не одно и то же подряд
    lastReaction.current = n;
    if (n === 0) {
      // подпрыгнул
      hop.set(withSequence(withTiming(-34, { duration: 170, easing: Easing.out(Easing.quad), reduceMotion: RM }), withSpring(0, spring)));
      blink();
    } else if (n === 1) {
      // удивился
      size.set(withSequence(withTiming(1.22, pop(220)), withDelay(320, withSpring(1, spring))));
    } else if (n === 2) {
      // обрадовался
      joy.set(withSequence(withTiming(1, soft(140)), withDelay(750, withTiming(0, soft(220)))));
      hop.set(withSequence(withTiming(-12, soft(120)), withSpring(0, spring)));
    } else {
      // помотал головой
      tilt.set(withSequence(withTiming(-9, soft(90)), withTiming(9, soft(140)), withTiming(-6, soft(120)), withSpring(0, spring)));
      blink(2);
    }
  }, [blink, hop, joy, size, tilt]);

  const handlers = useMemo(() => {
    const aim = (x: number, y: number) =>
      look(
        Math.max(-1, Math.min(1, (x - width / 2) / (width * 0.4))),
        Math.max(-1, Math.min(1, (y - (top + layout.headerButton + full) / 2) / (full * 0.35))),
      );
    const end = (tap: boolean) => {
      const t = touch.current;
      if (!t.down) return;
      t.down = false;
      lastTouch.current = Date.now();
      if (t.petted) joy.set(withDelay(500, withTiming(0, soft(260))));
      else if (tap && t.moved < 12 && Date.now() - t.at < 500) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        react();
      }
      look(0, 0);
    };
    return {
      onTouchStart: (e: GestureResponderEvent) => {
        const { pageX: x, pageY: y } = point(e);
        touch.current = { down: true, x, y, moved: 0, petted: false, at: Date.now() };
        wake();
        aim(x, y);
      },
      onTouchMove: (e: GestureResponderEvent) => {
        const t = touch.current;
        if (!t.down) return;
        const { pageX: x, pageY: y } = point(e);
        t.moved += Math.hypot(x - t.x, y - t.y);
        t.x = x;
        t.y = y;
        aim(x, y);
        if (!t.petted && t.moved > PET_DISTANCE) {
          t.petted = true;
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
          joy.set(withTiming(1, soft(200)));
        }
      },
      onTouchEnd: () => end(true),
      onTouchCancel: () => end(false), // палец начал листать список
    };
  }, [full, joy, look, react, top, wake, width]);

  return { lookX, lookY, lid, joy, size, hop, tilt, handlers };
}

type Pal = ReturnType<typeof usePal>;

/** Место мордочки в начале списка: само прозрачное, ловит касания и листается вместе со списком. */
export function PalTouch({ pal }: { pal: Pal }) {
  const { full } = usePalLayout();
  return <View style={{ height: full + spacing.lg }} accessible={false} {...pal.handlers} />;
}

/** Чёрная панель с глазами поверх списка. header — «pal» и кнопки, всегда на месте. */
export function PalPanel({
  pal,
  scrollY,
  header,
  hideEyes,
  onSmallPress,
}: {
  pal: Pal;
  scrollY: SharedValue<number>;
  header: ReactNode;
  /** поиск; в режиме выбора — только в узкой полосе, там на месте глаз надпись */
  hideEyes: 'always' | 'small' | 'never';
  /** тап по свёрнутой мордочке */
  onSmallPress: () => void;
}) {
  const { top, full, small, travel } = usePalLayout();
  const bigY = (top + layout.headerButton + full) / 2; // центр глаз в раскрытой панели
  const smallY = top + layout.headerButton / 2; // и в полосе — вровень с шапкой

  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: -Math.min(scrollY.value, travel) }] }));
  const face = useAnimatedStyle(() => {
    const p = interpolate(scrollY.value, [0, travel], [0, 1], Extrapolation.CLAMP);
    const pull = Math.max(0, -scrollY.value); // тянут вниз — вытягивается
    const k = interpolate(p, [0, 1], [1, SMALL]);
    const hidden = hideEyes === 'always' ? 1 : hideEyes === 'small' ? interpolate(p, [0.6, 0.9], [0, 1], Extrapolation.CLAMP) : 0;
    return {
      opacity: 1 - hidden,
      transform: [
        { translateY: interpolate(p, [0, 1], [bigY, smallY]) + pull / 2 + pal.hop.value * k },
        { translateX: pal.lookX.value * 30 * k },
        { rotate: `${pal.tilt.value}deg` },
        { scaleX: k * pal.size.value * (1 - Math.min(0.12, pull / 1500)) },
        { scaleY: k * pal.size.value * (1 + Math.min(0.4, pull / 450)) },
      ],
    };
  });

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View pointerEvents="none" style={[s.panel, { height: full + OVER }, panel]} />
      <Animated.View pointerEvents="none" style={[s.face, face]}>
        <Eye pal={pal} side={-1} />
        <Eye pal={pal} side={1} />
      </Animated.View>
      <SmallTap scrollY={scrollY} travel={travel} height={small} onPress={onSmallPress} />
      <View pointerEvents="box-none" style={[s.header, { top }]}>
        {header}
      </View>
    </View>
  );
}

const OVER = 600; // запас черноты над экраном: список можно оттянуть вниз

/** Полоса сверху: пока мордочка большая, касания проходят к ней, а когда свёрнута — тап возвращает наверх. */
function SmallTap({ scrollY, travel, height, onPress }: { scrollY: SharedValue<number>; travel: number; height: number; onPress: () => void }) {
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: scrollY.value >= travel - 2 ? 0 : -height * 2 }] }));
  return (
    <Animated.View style={[s.smallTap, { height }, style]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onPress} accessibilityLabel="Наверх, к палу" />
    </Animated.View>
  );
}

/** Глаз — белый овал. Довольный прищур: снизу наезжает чёрное «веко» (шире глаза, на чёрном
 *  фоне его не видно) и остаётся дуга. */
function Eye({ pal, side }: { pal: Pal; side: -1 | 1 }) {
  const eye = useAnimatedStyle(() => ({
    transform: [
      { translateY: pal.lookY.value * 20 },
      // смотрит вбок — ближний к краю глаз чуть меньше, как у объёмной головы
      { scale: 1 - Math.max(0, pal.lookX.value * side) * 0.12 },
      { scaleX: EYE.w / EYE.h }, // круг, сжатый с боков, — ровный вытянутый овал
      { scaleY: pal.lid.value },
    ],
  }));
  const cheek = useAnimatedStyle(() => ({
    opacity: pal.joy.value > 0.01 ? 1 : 0, // в покое его нет — иначе в узкой полосе закрывало бы карточки
    transform: [{ translateY: interpolate(pal.joy.value, [0, 1], [EYE.h, EYE.h * 0.34]) }],
  }));
  return (
    <Animated.View style={[s.eye, eye]}>
      <Animated.View style={[s.cheek, cheek]} />
    </Animated.View>
  );
}

const s = StyleSheet.create({
  panel: {
    position: 'absolute',
    top: -OVER,
    left: 0,
    right: 0,
    backgroundColor: colors.frame,
    borderBottomLeftRadius: CORNER,
    borderBottomRightRadius: CORNER,
  },
  // нулевая высота: центр глаз ровно в точке translateY
  face: {
    position: 'absolute',
    top: -EYE.h / 2,
    left: 0,
    right: 0,
    height: EYE.h,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: EYE.gap,
  },
  eye: {
    width: EYE.h,
    height: EYE.h,
    marginHorizontal: (EYE.w - EYE.h) / 2,
    borderRadius: EYE.h / 2,
    backgroundColor: colors.ink,
  },
  cheek: {
    position: 'absolute',
    left: -EYE.h * 0.1,
    width: EYE.h * 1.2,
    height: EYE.h * 1.2,
    borderRadius: EYE.h * 0.6,
    backgroundColor: colors.frame,
  },
  header: { position: 'absolute', left: layout.screenPadX, right: layout.screenPadX },
  smallTap: { position: 'absolute', top: 0, left: 0, right: 0 },
});
