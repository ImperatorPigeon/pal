// Ссылка pal://record (быстрая команда «Новая запись»): возвращаемся к списку и начинаем запись.
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useRecorder } from '../audio/recorder';
import { colors } from '../theme';

export default function RecordLink() {
  const r = useRecorder();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    if (r.phase === 'idle') void r.start();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [r]);
  return <View style={{ flex: 1, backgroundColor: colors.frame }} />;
}
