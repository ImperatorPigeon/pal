import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { syncNow } from '../sync/sync';
import { registerBackgroundSync } from '../sync/background';
import { DarkTheme, Stack, ThemeProvider, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  useFonts,
  Geologica_300Light,
  Geologica_400Regular,
  Geologica_500Medium,
  Geologica_600SemiBold,
  Geologica_700Bold,
} from '@expo-google-fonts/geologica';
import { RecorderProvider, useRecorder } from '../audio/recorder';
import { recoverQueue } from '../audio/transcribe';
import { RecorderBar } from '../components/RecorderBar';
import { Background } from '../components/ui';
import { getDb } from '../data/db';
import { colors } from '../theme';

function OpenNewRecording() {
  const { lastSavedId } = useRecorder();
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (lastSavedId && lastSavedId !== seen.current) {
      seen.current = lastSavedId;
      router.push(`/recording/${lastSavedId}`);
    }
  }, [lastSavedId]);
  return null;
}

/** Тап по уведомлению «текст готов» → открыть запись. */
function OpenFromNotification() {
  const last = Notifications.useLastNotificationResponse();
  const seen = useRef<string | null>(null);
  useEffect(() => {
    const id = last?.notification.request.content.data?.recordingId;
    const key = last?.notification.request.identifier ?? null;
    if (typeof id === 'string' && key !== seen.current) {
      seen.current = key;
      router.push(`/recording/${id}`);
    }
  }, [last]);
  return null;
}

/** Синк с ноутом: при открытии приложения, при возвращении в него и раз в 20 с, пока открыто. */
function SyncDriver() {
  useEffect(() => {
    void syncNow();
    let timer: ReturnType<typeof setInterval> | null = setInterval(() => void syncNow(), 20000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        void syncNow();
        if (!timer) timer = setInterval(() => void syncNow(), 20000);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    });
    return () => {
      sub.remove();
      if (timer) clearInterval(timer);
    };
  }, []);
  return null;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Geologica_300Light,
    Geologica_400Regular,
    Geologica_500Medium,
    Geologica_600SemiBold,
    Geologica_700Bold,
  });
  const [dbReady, setDbReady] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);

  useEffect(() => {
    getDb()
      .then(() => {
        setDbReady(true);
        void recoverQueue();
        void registerBackgroundSync();
      })
      .catch((e) => setDbError(String(e)));
  }, []);

  if (dbError) {
    return (
      <View style={s.center}>
        <Text style={{ color: colors.onDark }}>Ошибка базы: {dbError}</Text>
      </View>
    );
  }
  if (!fontsLoaded || !dbReady) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={colors.onDark} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <RecorderProvider>
        <StatusBar style="light" />
        <OpenNewRecording />
        <SyncDriver />
        <OpenFromNotification />
        {/* тема навигации со своим прозрачным фоном: иначе она закрашивает градиент светло-серым */}
        <ThemeProvider value={NAV_THEME}>
          <View style={s.root}>
            <Background />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }} />
            <RecorderBar />
          </View>
        </ThemeProvider>
      </RecorderProvider>
    </SafeAreaProvider>
  );
}

const NAV_THEME = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: 'transparent', card: 'transparent', primary: colors.accent },
};

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.frame },
  center: { flex: 1, backgroundColor: colors.frame, alignItems: 'center', justifyContent: 'center' },
});
