// Запись поверх любого экрана.
// Покой (макет «- 3»): внизу размытая полоса с кнопкой-микрофоном.
// Запись (макет «- 1»): весь экран размыт, внизу переливающиеся шары, волна, таймер и
//   кнопки ‖/▶ (пауза), ✕ (выбросить), 💾 (сохранить). Тап по волне — «момент».
import { useEffect, useState, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import MaskedViewLib from '@react-native-masked-view/masked-view';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { Easing, FadeIn, FadeOut, useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Glass } from './Glass';
import { GlowBlobs } from './GlowBlobs';
import { GlassCircle } from './ui';
import { BAR_COUNT, Waveform } from './Waveform';
import { useRecorder } from '../audio/recorder';
import { timerHms } from '../lib/format';
import { colors, fonts, layout, spacing, type } from '../theme';
import MicButton from '../../assets/design/v2/mic-button.svg';
import RecPlay from '../../assets/design/v2/rec-play.svg';
import RecClose from '../../assets/design/v2/rec-close.svg';
import RecSave from '../../assets/design/v2/rec-save.svg';
import TimerDot from '../../assets/design/v2/timer-dot.svg';

export function RecorderBar() {
  const insets = useSafeAreaInsets();
  const r = useRecorder();
  const active = r.phase === 'recording' || r.phase === 'paused' || r.phase === 'saving';
  const bottom = Math.max(insets.bottom, spacing.xl);

  if (!active) {
    return (
      <Animated.View entering={FadeIn.duration(260)} pointerEvents="box-none" style={[s.band, { paddingBottom: bottom }]}>
        <ProgressiveBlur />
        {r.permissionDenied ? (
          <Pressable onPress={() => Linking.openSettings()}>
            <Text style={s.warn}>нет доступа к микрофону · открыть настройки</Text>
          </Pressable>
        ) : r.error ? (
          <Text style={s.warn}>{r.error}</Text>
        ) : null}
        <Pressable onPress={r.start} hitSlop={8} accessibilityLabel="Записать">
          <GlassCircle size={layout.micButton}>
            <MicButton width={layout.micButton} height={layout.micButton} />
          </GlassCircle>
        </Pressable>
      </Animated.View>
    );
  }

  return <RecordingOverlay bottom={bottom} />;
}

/**
 * Прогрессивное размытие из макета (Background blur → Progressive): сверху полосы блюра нет,
 * к низу он плавно нарастает. Блюр показываем через маску-градиент — без резкой границы.
 * Два слоя: слабый начинается раньше, сильный — ниже, так переход мягче.
 */
// типы библиотеки написаны под старый React — сам компонент рабочий
const MaskedView = MaskedViewLib as unknown as ComponentType<{ style?: StyleProp<ViewStyle>; maskElement: ReactElement; children: ReactNode }>;

function ProgressiveBlur() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <MaskedView
        style={StyleSheet.absoluteFill}
        maskElement={
          <LinearGradient colors={['transparent', '#000']} locations={[0, 0.45]} style={StyleSheet.absoluteFill} />
        }
      >
        <BlurView intensity={8} tint="dark" style={StyleSheet.absoluteFill} />
      </MaskedView>
      <MaskedView
        style={StyleSheet.absoluteFill}
        maskElement={
          <LinearGradient colors={['transparent', '#000']} locations={[0.25, 0.85]} style={StyleSheet.absoluteFill} />
        }
      >
        <BlurView intensity={18} tint="dark" style={StyleSheet.absoluteFill} />
      </MaskedView>
    </View>
  );
}

// Размытие нарастает плавно (сила блюра 0 → 30), а не включается рывком.
const AnimatedBlur = Animated.createAnimatedComponent(BlurView);
const BLUR = 30;

function RecordingOverlay({ bottom }: { bottom: number }) {
  const r = useRecorder();
  const blur = useSharedValue(0);
  useEffect(() => {
    blur.value = withTiming(BLUR, { duration: 420, easing: Easing.out(Easing.cubic) });
  }, [blur]);
  const blurProps = useAnimatedProps(() => ({ intensity: blur.value }));
  const [flash, setFlash] = useState(false);
  const [blink, setBlink] = useState(true);
  const recording = r.phase === 'recording';

  // мигающая точка таймера на паузе
  useEffect(() => {
    if (r.phase !== 'paused') {
      setBlink(true);
      return;
    }
    const t = setInterval(() => setBlink((b) => !b), 600);
    return () => clearInterval(t);
  }, [r.phase]);

  const onMoment = () => {
    if (r.phase === 'saving') return;
    r.markMoment();
    setFlash(true);
    setTimeout(() => setFlash(false), 250);
  };

  const onDiscard = () =>
    Alert.alert('Выбросить запись?', 'Она не сохранится.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Выбросить', style: 'destructive', onPress: () => void r.discard() },
    ]);

  const levels = r.levels.slice(-BAR_COUNT);
  const level = recording ? levels.slice(-4).reduce((a, b) => a + b, 0) / 4 : 0;

  return (
    <Animated.View style={StyleSheet.absoluteFill} exiting={FadeOut.duration(260)}>
      <AnimatedBlur tint="dark" style={StyleSheet.absoluteFill} animatedProps={blurProps} />
      <Animated.View entering={FadeIn.duration(420)} style={StyleSheet.absoluteFill}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.1)' }]} />
        <GlowBlobs running={recording} level={level} />
      </Animated.View>

      <Animated.View entering={FadeIn.delay(120).duration(320)} style={[s.overlayContent, { paddingBottom: bottom }]}>
        <Pressable onPress={onMoment} accessibilityLabel="Отметить момент" style={s.waveBlock}>
          <Waveform levels={levels} color={flash ? colors.accent : colors.onDark} />
          <View style={s.timerRow}>
            <View style={{ opacity: blink ? 1 : 0.2 }}>
              <TimerDot width={10} height={10} />
            </View>
            <Text style={type.timer}>
              {r.phase === 'saving' ? 'сохраняю…' : timerHms(r.elapsedMs)}
              {r.moments.length ? `  ·  момент ×${r.moments.length}` : ''}
            </Text>
          </View>
        </Pressable>

        <View style={s.buttons}>
          {recording ? (
            <Pressable onPress={r.pause} hitSlop={8} accessibilityLabel="Пауза">
              <Glass radius={layout.recButton / 2} tint="rgba(255,255,255,0.25)" interactive style={s.pauseBtn}>
                <View style={s.pauseBar} />
                <View style={s.pauseBar} />
              </Glass>
            </Pressable>
          ) : (
            <Pressable onPress={r.resume} disabled={r.phase === 'saving'} hitSlop={8} accessibilityLabel="Продолжить">
              <GlassCircle size={layout.recButton}>
              <RecPlay width={layout.recButton} height={layout.recButton} />
            </GlassCircle>
            </Pressable>
          )}
          <Pressable onPress={onDiscard} disabled={r.phase === 'saving'} hitSlop={8} accessibilityLabel="Выбросить">
            <GlassCircle size={layout.recButton}>
              <RecClose width={layout.recButton} height={layout.recButton} />
            </GlassCircle>
          </Pressable>
          <Pressable onPress={r.stop} disabled={r.phase === 'saving'} hitSlop={8} accessibilityLabel="Сохранить">
            <GlassCircle size={layout.recButton}>
              <RecSave width={layout.recButton} height={layout.recButton} />
            </GlassCircle>
          </Pressable>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 64,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    overflow: 'hidden',
  },
  warn: { fontFamily: fonts.regular, fontSize: 12, color: colors.accent, textAlign: 'center' },
  overlayContent: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: layout.screenPadX,
    gap: spacing.xxl,
  },
  waveBlock: { alignItems: 'center', gap: 20, alignSelf: 'stretch' },
  timerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  buttons: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xl },
  pauseBtn: {
    width: layout.recButton,
    height: layout.recButton,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  pauseBar: { width: 6, height: 24, borderRadius: 3, backgroundColor: colors.onDark },
});
