import type { FetchFunction } from 'halo-infinite-api';
import { throttledRetryDelay } from '@gravllift/halo-helpers';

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
): FetchFunction {
  const hosts = new Map<
    string,
    {
      active: number;
      until: number;
      attempt: number;
      queue: Array<() => void>;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();

  return async (input, init) => {
    const url = remapUrlForProxy(getUrl(input));
    const host = new URL(getUrl(input)).host;
    let state = hosts.get(host);
    if (!state) {
      state = { active: 0, until: 0, attempt: 0, queue: [] };
      hosts.set(host, state);
    }
    const current = state;
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    if (current.queue.length >= 128) {
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': '30', 'Cache-Control': 'no-store' },
      });
    }

    const pump = () => {
      if (current.timer) clearTimeout(current.timer);
      current.timer = undefined;
      if (!current.queue.length || current.active >= 4) return;
      const delay = current.until - Date.now();
      if (delay > 0) {
        current.timer = setTimeout(pump, delay);
        return;
      }
      while (current.active < 4 && current.queue.length) {
        current.active++;
        current.queue.shift()?.();
      }
    };

    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener('abort', abort);
        resolve();
      };
      const abort = () => {
        const index = current.queue.indexOf(start);
        if (index !== -1) current.queue.splice(index, 1);
        signal?.removeEventListener('abort', abort);
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        pump();
      };
      current.queue.push(start);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else pump();
    });

    try {
      signal?.throwIfAborted();
      const response = await send(url, init);
      if (response.status === 429) {
        if (current.until <= Date.now()) current.attempt++;
        current.until = Math.max(
          current.until,
          Date.now() +
            throttledRetryDelay(
              current.attempt,
              response.headers.get('Retry-After'),
            ),
        );
      } else if (response.ok && current.until <= Date.now()) {
        current.attempt = 0;
      }
      return response;
    } finally {
      current.active--;
      pump();
    }
  };
}

export const fetcher = createThrottledFetcher();
