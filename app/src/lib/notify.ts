// Локальные уведомления («текст готов»). Без пушей и серверов — только сам телефон.
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getSettings } from '../data/settings';

// когда приложение открыто, баннер не нужен — текст и так видно
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** Спрашивает разрешение. true — можно присылать. */
export async function askNotifyPermission(): Promise<boolean> {
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  const res = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } });
  return res.granted;
}

export async function notifyTextReady(recordingId: string, title: string): Promise<void> {
  try {
    if (AppState.currentState === 'active') return;
    const s = await getSettings();
    if (!s.notifyTextReady) return;
    await Notifications.scheduleNotificationAsync({
      content: { title: 'текст готов', body: title || 'новая запись', data: { recordingId } },
      trigger: null,
    });
  } catch {
    // уведомление — не критично
  }
}
