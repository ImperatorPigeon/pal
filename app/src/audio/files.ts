import { Directory, File, Paths } from 'expo-file-system';

// Аудио лежит в Documents/audio/<id>.m4a. В базе храним только имя файла:
// полный путь контейнера iOS меняется при переустановке приложения.

export function audioDir(): Directory {
  const dir = new Directory(Paths.document, 'audio');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** Переносит файл из временной папки рекордера в постоянную, возвращает имя файла. */
export function persistRecording(tempUri: string, id: string): string {
  const name = `${id}.m4a`;
  const src = new File(tempUri);
  const dest = new File(audioDir(), name);
  if (dest.exists) dest.delete();
  src.move(dest);
  return name;
}

export function audioUri(name: string | null): string | null {
  if (!name) return null;
  const f = new File(audioDir(), name);
  return f.exists ? f.uri : null;
}

export function deleteAudio(name: string | null): void {
  if (!name) return;
  const f = new File(audioDir(), name);
  if (f.exists) f.delete();
}

export function audioDirSizeBytes(): number {
  return audioDir()
    .list()
    .reduce((sum, item) => sum + (item instanceof File ? (item.size ?? 0) : 0), 0);
}
