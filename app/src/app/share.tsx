// Ссылка pal://share?days=7 — меню «поделиться» с записями за N дней (шаблон «рефлексия»).
// pal://share без days — последняя запись (шаблон «саммари»).
// Запасной путь для быстрых команд: действие «Открыть URL» с такой ссылкой.
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { displayText, listBetween } from '../data/recordings';
import { buildReflectionText, buildSummaryText, shareText } from '../lib/claude';
import { colors } from '../theme';

export default function ShareLink() {
  const { days } = useLocalSearchParams<{ days?: string }>();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    void (async () => {
      const n = Number(days);
      const now = Date.now();
      const from = n > 0 ? now - n * 86_400_000 : now - 365 * 86_400_000;
      const recs = (await listBetween(from, now + 1)).filter((r) => displayText(r).trim());
      const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));
      if (!recs.length) return leave();
      const latest = recs.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
      const text = n > 0 ? await buildReflectionText(recs) : await buildSummaryText(latest);
      await shareText(text);
      leave();
    })();
  }, [days]);
  return <View style={{ flex: 1, backgroundColor: colors.frame }} />;
}
