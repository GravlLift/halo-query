import type { HighlightEvent } from '@gravllift/halo-helpers/film-types';
import type { ObjectiveFeedEntry } from '../film-objectives';
import type { KillFeedEntry, KillFeedPlayer } from './kill-feed';

export interface FeedMedal {
  id: number;
  name?: string;
  player: KillFeedPlayer;
}

export type EventFeedEntry = (
  | KillFeedEntry
  | ObjectiveFeedEntry
  | { type: 'medal'; timeMs: number; player: KillFeedPlayer }
) & { medals?: FeedMedal[] };

export function buildEventFeed(
  kills: readonly KillFeedEntry[],
  objectives: readonly ObjectiveFeedEntry[],
  highlights: readonly HighlightEvent[],
  players: readonly KillFeedPlayer[],
  highlightClockOffsetMs = 0,
  medalNames: Readonly<Record<number, string>> = {},
): EventFeedEntry[] {
  const entries: EventFeedEntry[] = [...kills, ...objectives];
  const tickAt = (timeMs: number) => Math.round((timeMs * 60) / 1000);
  const seen = new Set<string>();
  for (const highlight of highlights) {
    if (!highlight.isMedal) continue;
    const timeMs = highlight.timeMs + highlightClockOffsetMs;
    const tick = tickAt(timeMs);
    const key = `${tick}:${highlight.xuid}:${highlight.medalType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const player = players.find((player) => player.xuid === highlight.xuid) ?? {
      xuid: highlight.xuid,
      gamertag: highlight.gamertag,
    };
    const medal = {
      id: highlight.medalType,
      name: medalNames[highlight.medalType],
      player,
    };
    const multikill = highlight.medalType >= 0 && highlight.medalType <= 8;
    const matches = entries.filter((entry) => {
      if (tickAt(entry.timeMs) !== tick) return false;
      if (multikill)
        return !('type' in entry) && entry.killer?.xuid === player.xuid;
      if ('type' in entry) return entry.player?.xuid === player.xuid;
      return (
        entry.killer?.xuid === player.xuid ||
        entry.victim?.xuid === player.xuid ||
        entry.damageAssists.some((assist) => assist.xuid === player.xuid)
      );
    });
    const entry = multikill
      ? matches.at(-1)
      : matches.length === 1
        ? matches[0]
        : undefined;
    if (entry) {
      entries[entries.indexOf(entry)] = {
        ...entry,
        medals: [...(entry.medals ?? []), medal],
      };
    } else {
      entries.push({ type: 'medal', timeMs, player, medals: [medal] });
    }
  }
  return entries.sort((first, second) => first.timeMs - second.timeMs);
}
