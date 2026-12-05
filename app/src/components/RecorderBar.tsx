// Нижняя чёрная панель из макета: ▶ / ‖ слева, волна (тап = «момент»), ✕ справа = закончить и сохранить.
import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BAR_COUNT, Waveform } from './Waveform';
import { useRecorder } from '../audio/recorder';
import { useLaptop } from '../sync/sync';
import { timerHms } from '../lib/format';
import { colors, fonts, layout, type } from '../theme';
import NavPlay from '../../assets/design/nav-button-play.svg';
import NavClose from '../../assets/design/nav-button-close.svg';
import DotPink10 from '../../assets/design/dot-pink-10.svg';

export function RecorderBar() {
  const insets = useSafeAreaInsets();
  const r = useRecorder();
  const laptop = useLaptop();
  const active = r.phase === 'recording' || r.phase === 'paused';
  const [flash, setFlash] = useState(false);
  const [blink, setBlink] = useState(true);

  // мигающая точка на паузе
  useEffect(() => {
    if (r.phase !== 'paused') {
      setBlink(true);
      return;
    }
    const t = setInterval(() => setBlink((b) => !b), 600);
    return () => clearInterval(t);
  }, [r.phase]);

  const onMoment = () => {
    if (!active) return;
    r.markMoment();
    setFlash(true);
    setTimeout(() => setFlash(false), 250);
  };

  const levels = r.phase === 'recording' || r.phase === 'paused' ? r.levels.slice(-BAR_COUNT) : null;

  let caption: React.ReactNode;
  if (r.permissionDenied) {
    caption = (
      <Pressable onPress={() => Linking.openSettings()}>
        <Text style={s.captionWarn}>нет доступа к микрофону · открыть настройки</Text>
      </Pressable>
    );
  } else if (r.error) {
    caption = <Text style={s.captionWarn}>{r.error}</Text>;
  } else if (active) {
    caption = (
      <View style={s.timerRow}>
        <View style={{ opacity: blink ? 1 : 0.2 }}>
          <DotPink10 width={10} height={10} />
        </View>
        <Text style={type.timer}>
          {timerHms(r.elapsedMs)}
          {r.moments.length ? `  ·  момент ×${r.moments.length}` : ''}
        </Text>
      </View>
    );
  } else if (r.phase === 'saving') {
    caption = <Text style={s.caption}>сохраняю…</Text>;
  } else if (laptop.status === 'online' || laptop.status === 'offline') {
    // индикатор ноута: розовая точка — онлайн, серая — офлайн (записи копятся в очереди)
    caption = (
      <View style={s.timerRow}>
        <View style={[s.laptopDot, laptop.status === 'online' && { backgroundColor: colors.accent }]} />
        <Text style={s.caption}>ноут</Text>
      </View>
    );
  } else {
    caption = null;
  }

  return (
    <View style={[s.root, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      <View style={s.row}>
        {r.phase === 'recording' ? (
          <Pressable onPress={r.pause} hitSlop={8} accessibilityLabel="Пауза">
            <View style={s.pauseBtn}>
              <View style={s.pauseBar} />
              <View style={s.pauseBar} />
            </View>
          </Pressable>
        ) : (
          <Pressable
            onPress={r.phase === 'paused' ? r.resume : r.start}
            disabled={r.phase === 'saving'}
            hitSlop={8}
            accessibilityLabel={r.phase === 'paused' ? 'Продолжить' : 'Записать'}
          >
            <NavPlay width={48} height={50} />
          </Pressable>
        )}

        <Pressable onPress={onMoment} disabled={!active} accessibilityLabel="Момент" style={s.wave}>
          <Waveform levels={levels} dim={!active} color={flash ? colors.accent : colors.onDark} />
        </Pressable>

        <Pressable
          onPress={r.stop}
          disabled={!active}
          hitSlop={8}
          style={!active && s.disabled}
          accessibilityLabel="Закончить и сохранить"
        >
          <NavClose width={49.1716} height={49.1736} />
        </Pressable>
      </View>
      <View style={s.captionWrap}>{caption}</View>
    </View>
  );
}

const s = StyleSheet.create({
  root: {
    backgroundColor: colors.frame,
    minHeight: layout.navHeight,
    paddingTop: 16,
    paddingHorizontal: 24,
    alignItems: 'center',
    gap: 8,
  },
  row: { width: '100%', maxWidth: 434, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  wave: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 50 },
  pauseBtn: {
    width: 48,
    height: 50,
    borderRadius: 24,
    backgroundColor: colors.onDark,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pauseBar: { width: 5, height: 18, borderRadius: 2.5, backgroundColor: colors.frame },
  disabled: { opacity: 0.3 },
  captionWrap: { minHeight: 14, justifyContent: 'center' },
  timerRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  caption: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  laptopDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.muted },
  captionWarn: { fontFamily: fonts.regular, fontSize: 12, color: colors.accent, textAlign: 'center' },
});
