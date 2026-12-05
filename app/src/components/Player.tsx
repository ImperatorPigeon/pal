// Плеер из макета «- 4»: карточка, кнопка ▶, дорожка с точкой, время. Розовые засечки — «моменты».
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { timerMs } from '../lib/format';
import { Glass } from './Glass';
import { GlassCircle } from './ui';
import { colors, radius, spacing, type } from '../theme';
import PlayerPlay from '../../assets/design/v2/player-play.svg';

type Props = { uri: string | null; durationSec: number; moments: number[] };

export function Player({ uri, durationSec, moments }: Props) {
  const player = useAudioPlayer(uri ? { uri } : null, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);
  const [width, setWidth] = useState(0);
  const duration = status.duration > 0 ? status.duration : durationSec;
  const progress = duration > 0 ? Math.min(1, status.currentTime / duration) : 0;

  useEffect(() => {
    if (status.didJustFinish) void player.seekTo(0);
  }, [status.didJustFinish, player]);

  const toggle = async () => {
    if (!uri) return;
    if (status.playing) {
      player.pause();
    } else {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      player.play();
    }
  };

  const seekAt = (x: number) => {
    if (!width || !duration) return;
    void player.seekTo(Math.max(0, Math.min(1, x / width)) * duration);
  };

  return (
    <Glass radius={radius.card} tint={colors.card} style={[s.root, !uri && { opacity: 0.5 }]}>
      <Pressable onPress={toggle} disabled={!uri} hitSlop={8} accessibilityLabel={status.playing ? 'Пауза' : 'Играть'}>
        {status.playing ? (
          <Glass radius={16} tint="rgba(255,255,255,0.2)" interactive style={s.pauseBtn}>
            <View style={s.pauseBar} />
            <View style={s.pauseBar} />
          </Glass>
        ) : (
          <GlassCircle size={32}>
            <PlayerPlay width={32} height={32} />
          </GlassCircle>
        )}
      </Pressable>

      <Pressable
        style={s.trackHit}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onPress={(e) => seekAt(e.nativeEvent.locationX)}
      >
        <View style={s.track} />
        <View style={[s.fill, { width: Math.max(3, progress * width) }]} />
        {moments.map((m, i) =>
          duration > 0 ? (
            <View key={i} style={[s.moment, { left: Math.min(width - 2, (m / duration) * width) }]} />
          ) : null,
        )}
        <View style={[s.knob, { left: Math.max(0, progress * width - 3) }]} />
      </Pressable>

      <Text style={type.timer}>{timerMs(status.playing || status.currentTime > 0 ? status.currentTime : duration)}</Text>
    </Glass>
  );
}

const s = StyleSheet.create({
  root: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  trackHit: { flex: 1, height: 32, justifyContent: 'center' },
  track: { position: 'absolute', left: 0, right: 0, height: 3, borderRadius: 1.5, backgroundColor: colors.track },
  fill: { position: 'absolute', left: 0, height: 3, borderRadius: 1.5, backgroundColor: colors.onDark },
  knob: { position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: colors.onDark },
  moment: { position: 'absolute', width: 2, height: 10, borderRadius: 1, backgroundColor: colors.accent },
  pauseBtn: {
    width: 32,
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  pauseBar: { width: 3.5, height: 11, borderRadius: 1.5, backgroundColor: colors.onDark },
});
