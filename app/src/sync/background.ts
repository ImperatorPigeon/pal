// Фоновая синхронизация с ноутом: iOS сам решает, когда разбудить приложение (обычно редко).
// defineTask должен выполниться при загрузке JS — поэтому модуль импортируется в _layout.
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { syncNow } from './sync';

const TASK = 'pal-sync';

TaskManager.defineTask(TASK, async () => {
  try {
    await syncNow();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundSync(): Promise<void> {
  try {
    if (await TaskManager.isTaskRegisteredAsync(TASK)) return;
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 30 });
  } catch {
    // старый билд без модуля или фон запрещён — просто без фоновой синхронизации
  }
}
