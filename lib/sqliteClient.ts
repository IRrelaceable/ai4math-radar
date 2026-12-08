import { useEffect, useState } from 'react';
import { assetUrl } from '@/lib/site';
import type { DatabaseQuery } from './publicDatabase';

let worker: Worker | undefined;
let sequence = 0;
const pending = new Map<number, {resolve: (value: unknown) => void; reject: (error: Error) => void}>();
export function querySQLite<T>(query: DatabaseQuery): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./sqlite.worker.ts', import.meta.url));
    worker.onmessage = ({data}) => {
      const call = pending.get(data.id); if (!call) return;
      pending.delete(data.id);
      if (data.error) call.reject(new Error(data.error)); else call.resolve(data.result);
    };
    worker.onerror = event => {
      for (const call of pending.values()) call.reject(new Error(event.message || 'SQLite worker failed'));
      pending.clear(); worker?.terminate(); worker = undefined;
    };
  }
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve: value => resolve(value as T), reject});
    worker!.postMessage({id, query, base: assetUrl('').replace(/\/$/, '')});
  });
}
/** Ignore superseded URL queries so a slow response cannot overwrite a newer filter. */
export function useSQLiteQuery<T>(query: DatabaseQuery): {data: T | null; error: string | null} {
  const key = JSON.stringify(query);
  const [state, setState] = useState<{key: string; data: T | null; error: string | null}>({key, data: null, error: null});
  useEffect(() => {
    let cancelled = false;
    querySQLite<T>(JSON.parse(key)).then(data => { if (!cancelled) setState({key, data, error: null}); })
      .catch(error => { if (!cancelled) setState({key, data: null, error: String(error)}); });
    return () => { cancelled = true; };
  }, [key]);
  return state.key === key ? state : {data: null, error: null};
}
