import { currentSessionId } from './api';
import { QueryClient } from '@tanstack/react-query';

const CACHE_KEY = 'botdesk_rq_snap_v1';
// Keep admin identities, sales, balances, customer information and tickets in memory only.
const PERSISTED_ROOT_KEYS = new Set(['bots', 'categories', 'products']);

interface CachedEntry {
  queryKey: unknown[];
  data: unknown;
}

export function clearQuerySessionCache() {
  try {
    sessionStorage.removeItem(CACHE_KEY);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function hydrateQueryClientFromSession(queryClient: QueryClient) {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const { sid, entries } = JSON.parse(raw) as { sid: string; entries: CachedEntry[] };
    if (!sid || sid !== currentSessionId() || !Array.isArray(entries)) return clearQuerySessionCache();

    // Drop legacy snapshots containing customer or account data before rendering.
    if (entries.some(entry => !Array.isArray(entry.queryKey) || !PERSISTED_ROOT_KEYS.has(String(entry.queryKey[0])))) {
      return clearQuerySessionCache();
    }

    for (const entry of entries) {
      if (entry.data === undefined) continue;
      // updatedAt: 1 keeps UI rendered immediately with zero flicker while triggering
      // a silent background refresh to fetch the latest server data.
      queryClient.setQueryData(entry.queryKey, entry.data, { updatedAt: 1 });
    }
  } catch {
    clearQuerySessionCache();
  }
}

export function attachQuerySessionPersistence(queryClient: QueryClient) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = (sid: string | undefined) => {
    if (!sid || sid !== currentSessionId()) return;
    timer = null;
    try {
      const queries = queryClient.getQueryCache().getAll();
      const snapshot: CachedEntry[] = [];
      for (const q of queries) {
        const rootKey = q.queryKey[0];
        if (
          typeof rootKey === 'string' &&
          PERSISTED_ROOT_KEYS.has(rootKey) &&
          q.state.status === 'success' &&
          q.state.data !== undefined
        ) {
          snapshot.push({
            queryKey: q.queryKey as unknown[],
            data: q.state.data,
          });
        }
      }
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ sid, entries: snapshot.slice(0, 24) }));
    } catch {
      // ignore serialization or quota errors
    }
  };

  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success'
      && PERSISTED_ROOT_KEYS.has(String(event.query.queryKey[0]))) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 120, currentSessionId());
    }
  });
}
