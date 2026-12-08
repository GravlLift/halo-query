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
  const maximumEventLagTicks = 1;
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
    const matches: { entry: EventFeedEntry; lagTicks: number }[] = [];
    for (const entry of entries) {
      const eventTick = tickAt(entry.timeMs);
      const lagTicks = tick - eventTick;
      if (lagTicks < 0 || lagTicks > maximumEventLagTicks) continue;
      if (
        lagTicks === 1 &&
        ('type' in entry || entry.killer?.xuid !== player.xuid)
      )
        continue;
      const matchesPlayer = multikill
        ? !('type' in entry) && entry.killer?.xuid === player.xuid
        : 'type' in entry
          ? entry.player?.xuid === player.xuid
          : entry.killer?.xuid === player.xuid ||
            entry.victim?.xuid === player.xuid ||
            entry.damageAssists.some((assist) => assist.xuid === player.xuid);
      if (matchesPlayer) matches.push({ entry, lagTicks });
    }
    const nearestLag = Math.min(...matches.map((match) => match.lagTicks));
    const nearestMatches = matches.filter(
      (match) => match.lagTicks === nearestLag,
    );
    const entry = multikill
      ? nearestMatches.at(-1)?.entry
      : nearestMatches.length === 1
        ? nearestMatches[0].entry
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
