import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack, router } from 'expo-router';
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
        <StatusBar style="dark" />
        <OpenNewRecording />
        <View style={s.root}>
          <View style={s.screens}>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.frame } }} />
          </View>
          <RecorderBar />
        </View>
      </RecorderProvider>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.frame },
  screens: { flex: 1 },
  center: { flex: 1, backgroundColor: colors.frame, alignItems: 'center', justifyContent: 'center' },
});
