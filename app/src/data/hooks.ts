import { useCallback, useEffect, useState } from 'react';
import { onDataChange } from './db';

/** Загружает данные и перечитывает их при любом изменении в базе. */
export function useLiveQuery<T>(load: () => Promise<T>, deps: unknown[], initial: T): { data: T; loaded: boolean } {
  const [data, setData] = useState<T>(initial);
  const [loaded, setLoaded] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      run()
        .then((v) => {
          if (alive) {
            setData(v);
            setLoaded(true);
          }
        })
        .catch((e) => console.warn('query failed', e));
    };
    refresh();
    const off = onDataChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [run]);

  return { data, loaded };
}
