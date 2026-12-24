import { retryAfterMilliseconds } from '@gravllift/halo-helpers';
import { RelyingParty, XboxAuthenticationClient } from 'halo-infinite-api';
import { appInsights } from '../application-insights/client';
import {
  telemetryLevel,
  TelemetryLevel,
} from '../application-insights/telemetry-level';
import { tokenPersister } from '../token-persisters/client';

function category(path: string) {
  if (/\/players\/[^/]+\/matches$/i.test(path)) return 'match-history';
  if (path.endsWith('/matches/count')) return 'match-count';
  if (path.endsWith('/matches-privacy')) return 'match-privacy';
  if (path.endsWith('/servicerecord')) return 'service-record';
  if (path.endsWith('/csrs')) return 'csr';
  if (path.endsWith('/skill')) return 'match-skill';
  if (path.endsWith('/stats')) return 'match-stats';
  if (/\/users(?:\/|$)/.test(path)) return 'profile';
  if (path.endsWith('/spartan-token')) return 'spartan-token';
  return 'other';
}

function relationship(url: URL, caller?: string) {
  if (!caller) return 'unknown';
  const targets = ['players', 'xuids']
    .flatMap((name) => url.searchParams.getAll(name))
    .flatMap((value) => value.split(','));
  const player = /\/(?:players|users)\/([^/]+)/i.exec(url.pathname)?.[1];
  if (player) targets.push(decodeURIComponent(player));
  const ids = targets.map((target) =>
    /^\d+$/.test(target) ? target : /^xuid\((\d+)\)$/i.exec(target)?.[1],
  );
  if (!ids.length || ids.includes(undefined)) return 'unknown';
  if (!ids.includes(caller)) return 'other';
  return ids.every((id) => id === caller) ? 'self' : 'mixed';
}

export async function currentXuid() {
  const ticket = await tokenPersister.load<{
    DisplayClaims: { xui: { xid?: string }[] };
  }>(XboxAuthenticationClient.xstsTicketName(RelyingParty.Xbox));
  return ticket?.DisplayClaims?.xui?.[0]?.xid;
}

export function createWaypointObserver() {
  const episodes = new Map<
    string,
    { first: number; last: number; count: number; caller?: string }
  >();
  const sources = ['halo-query', 'upstream', 'unknown'];
  return async (
    url: URL,
    method: string,
    response: Response,
    queued: number,
    sent: number,
  ) => {
    if (
      telemetryLevel < TelemetryLevel.FailuresOnly ||
      !url.hostname.endsWith('.halowaypoint.com')
    )
      return;
    if (response.status !== 429 && (!response.ok || !episodes.size)) return;
    const now = Date.now();
    for (const [key, episode] of episodes) {
      if (now - episode.first > 600_000) episodes.delete(key);
    }
    const key = `${method.toUpperCase()}:${url.href}`;
    if (
      response.ok &&
      !sources.some((origin) => episodes.has(`${origin}:${key}`))
    )
      return;
    const caller = await currentXuid().catch(() => undefined);
    const outcome = response.headers.get('x-haloquery-ratelimit-outcome');
    const source =
      outcome === 'blocked'
        ? 'halo-query'
        : outcome && ['allowed', 'would-block', 'unavailable'].includes(outcome)
          ? 'upstream'
          : 'unknown';
    const properties = {
      endpoint: category(url.pathname),
      relationship: relationship(url, caller),
      source,
    };
    const measurements = { queueMs: sent - queued, networkMs: now - sent };
    if (response.status === 429) {
      const header = response.headers.get('retry-after');
      const delay = retryAfterMilliseconds(header, now);
      const usable =
        delay !== undefined && Number.isFinite(delay) && delay >= 0;
      const episodeKey = `${source}:${key}`;
      let episode = episodes.get(episodeKey);
      if (!episode || episode.caller !== caller) {
        if (episodes.size >= 128)
          episodes.delete(episodes.keys().next().value ?? '');
        episode = { first: now, last: now, count: 0, caller };
        episodes.set(episodeKey, episode);
      }
      episode.last = now;
      episode.count++;
      appInsights.trackEvent({
        name: 'WaypointThrottled',
        properties: {
          ...properties,
          retryAfter:
            header === null ? 'missing' : usable ? 'usable' : 'invalid',
        },
        measurements: {
          ...measurements,
          ...(usable ? { retryAfterMs: delay } : {}),
        },
      });
    } else {
      for (const origin of sources) {
        const episodeKey = `${origin}:${key}`;
        const episode = episodes.get(episodeKey);
        if (!episode || episode.caller !== caller || sent < episode.last)
          continue;
        episodes.delete(episodeKey);
        appInsights.trackEvent({
          name: 'WaypointRecovered',
          properties: { ...properties, source: origin },
          measurements: {
            ...measurements,
            recoveryMs: now - episode.first,
            throttledResponses: episode.count,
          },
        });
      }
    }
  };
}
