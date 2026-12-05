// Обновление приложения с GitHub по кнопке в настройках (expo-updates; файлы — в ветке «updates»,
// их собирает .github/workflows/app-update.yml). Сам телефон ничего не проверяет — только по кнопке.
// expo-updates — нативный модуль: в старой сборке (и в Debug с Metro) его нет, поэтому подключаем осторожно.
type UpdatesModule = typeof import('expo-updates');

function mod(): UpdatesModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const u = require('expo-updates') as UpdatesModule;
    return u.isEnabled ? u : null;
  } catch {
    return null;
  }
}

/** Какая версия кода сейчас запущена — для строки в настройках. */
export function currentVersion(): string {
  const u = mod();
  if (!u) return __DEV__ ? 'Debug — код с Metro' : 'обновления недоступны в этой сборке';
  if (u.isEmbeddedLaunch || !u.createdAt) return 'из сборки';
  const d = u.createdAt;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export type UpdateResult = 'none' | 'reloading' | 'unavailable';

/** Проверить GitHub; есть новее — скачать и сразу перезапустить приложение с ним. */
export async function checkAndInstall(): Promise<UpdateResult> {
  const u = mod();
  if (!u) return 'unavailable';
  const check = await u.checkForUpdateAsync();
  if (!check.isAvailable) return 'none';
  const res = await u.fetchUpdateAsync();
  if (!res.isNew) return 'none';
  await u.reloadAsync();
  return 'reloading';
}
