import type { FetchFunction } from 'halo-infinite-api';
import { throttledRetryDelay } from '@gravllift/halo-helpers';
import { createWaypointObserver, currentXuid } from './waypoint-throttling';

type UrlLike =
  | string
  | {
      href?: string;
      url?: string;
    };

export function getUrl(input: UrlLike): string {
  let url = '';
  if (typeof input === 'string') {
    url = input;
  } else if (input?.href) {
    url = input.href;
  } else if (input?.url) {
    url = input.url;
  }
  return url;
}

export function remapUrlForProxy(rawUrl: string) {
  let url = new URL(rawUrl);

  if (
    'login.live.com' === url.hostname ||
    [
      '.xboxlive.com',
      '.halowaypoint.com',
      's3infiniteugcsessions.blob.core.windows.net',
    ].some((hostname) => url.hostname.endsWith(hostname))
  ) {
    url = new URL(
      `${typeof window !== 'undefined' ? window.location.origin : ''}/proxy/${
        url.hostname
      }${url.pathname}${url.search}`,
    );
  }

  return url.toString();
}

export function createThrottledFetcher(
  send: typeof fetch = (...args) => fetch(...args),
  getCurrentXuid: () => Promise<string | undefined> = currentXuid,
): FetchFunction {
  const observe = createWaypointObserver();
  type Bucket = { active: number; until: number; attempt: number };
  const hosts = new Map<
    string,
    {
      active: number;
      buckets: Map<string, Bucket>;
      queue: Array<{ bucket: Bucket; start: (probing: boolean) => void }>;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();

  return async (input, init) => {
    const url = remapUrlForProxy(getUrl(input));
    const upstream = new URL(getUrl(input));
    const host = upstream.host;
    const queued = Date.now();
    let bucketName = 'host';
    const history =
      upstream.hostname === 'halostats.svc.halowaypoint.com' &&
      /^\/hi\/players\/xuid(?:\(|%28)(\d+)(?:\)|%29)\/matches$/i.exec(
        upstream.pathname,
      );
    if (history) {
      const caller = await getCurrentXuid().catch(() => undefined);
      if (caller)
        bucketName = history[1] === caller ? 'history:self' : 'history:other';
    }
    let state = hosts.get(host);
    if (!state) {
      state = { active: 0, buckets: new Map(), queue: [] };
      hosts.set(host, state);
    }
    const current = state;
    let bucket = current.buckets.get(bucketName);
    if (!bucket) {
      bucket = { active: 0, until: 0, attempt: 0 };
      current.buckets.set(bucketName, bucket);
    }
    const currentBucket = bucket;
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    if (current.queue.length >= 128) {
      return new Response(null, {
        status: 429,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    const pump = () => {
      if (current.timer) clearTimeout(current.timer);
      current.timer = undefined;
      if (!current.queue.length || current.active >= 8) return;
      const now = Date.now();
      const hostUntil = current.buckets.get('host')?.until ?? 0;
      while (current.active < 8 && hostUntil <= now) {
        const index = current.queue.findIndex(
          ({ bucket: queuedBucket }) =>
            queuedBucket.until <= now &&
            queuedBucket.active < (queuedBucket.attempt > 0 ? 1 : 8),
        );
        if (index < 0) break;
        const [{ bucket: queuedBucket, start }] = current.queue.splice(
          index,
          1,
        );
        current.active++;
        queuedBucket.active++;
        start(queuedBucket.attempt > 0);
      }
      if (current.queue.length && current.active < 8) {
        const times = current.queue
          .map(({ bucket: queuedBucket }) =>
            Math.max(hostUntil, queuedBucket.until),
          )
          .filter((until) => until > now);
        if (times.length)
          current.timer = setTimeout(pump, Math.min(...times) - now);
      }
    };

    const probing = await new Promise<boolean>((resolve, reject) => {
      const start = (isProbe: boolean) => {
        signal?.removeEventListener('abort', abort);
        resolve(isProbe);
      };
      const queuedRequest = { bucket: currentBucket, start };
      const abort = () => {
        const index = current.queue.indexOf(queuedRequest);
        if (index !== -1) current.queue.splice(index, 1);
        signal?.removeEventListener('abort', abort);
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        pump();
      };
      current.queue.push(queuedRequest);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else pump();
    });

    try {
      signal?.throwIfAborted();
      const sent = Date.now();
      const response = await send(url, init);
      const method =
        init?.method ?? (input instanceof Request ? input.method : 'GET');
      void observe(upstream, method, response, queued, sent).catch(() => {});
      if (response.status === 429) {
        if (!currentBucket.attempt || probing) currentBucket.attempt++;
        currentBucket.until = Math.max(
          currentBucket.until,
          Date.now() +
            throttledRetryDelay(
              currentBucket.attempt,
              response.headers.get('Retry-After'),
            ),
        );
      } else if (probing) {
        currentBucket.attempt = 0;
        currentBucket.until = 0;
      }
      return response;
    } finally {
      current.active--;
      currentBucket.active--;
      pump();
    }
  };
}

export const fetcher = createThrottledFetcher();
