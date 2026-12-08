import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HighlightEvent } from '@gravllift/halo-helpers/film-types';
import { buildEventFeed } from './event-feed';

const killer = { xuid: 'killer', gamertag: 'Killer', team: 0 };
const victim = { xuid: 'victim', team: 1 };
const kill = { timeMs: 2000, killer, victim, damageAssists: [] };
const medal = (xuid = killer.xuid, timeMs = 1000, id = 9): HighlightEvent => ({
  type: 'medal',
  xuid,
  gamertag: xuid,
  timeMs,
  isMedal: true,
  medalType: id,
  typeHint: 10,
});

test('attaches same-tick medals using the highlight clock without mutating kills', () => {
  const entries = buildEventFeed(
    [kill],
    [],
    [medal(), medal(), medal('killer', 1001, 10)],
    [killer],
    1000,
  );
  assert.equal(entries.length, 1);
  assert.deepEqual(
    entries[0].medals?.map((award) => award.id),
    [9, 10],
  );
  assert.equal(entries[0].medals?.[0].player, killer);
  assert.equal('medals' in kill, false);
});

test('keeps nearby, unrelated and ambiguous awards standalone', () => {
  for (const [kills, award] of [
    [[kill], medal('killer', 2034)],
    [[kill], medal('other', 2000)],
    [
      [kill, { ...kill, victim: { xuid: 'other', team: 1 } }],
      medal('killer', 2000),
    ],
  ] satisfies [(typeof kill)[], HighlightEvent][]) {
    const entries = buildEventFeed(kills, [], [award], [killer]);
    assert.equal(entries.length, kills.length + 1);
    assert.equal(entries.find((entry) => 'type' in entry)?.type, 'medal');
  }
});

test('attaches objective and assister medals and groups standalone awards by player', () => {
  const entries = buildEventFeed(
    [{ ...kill, damageAssists: [{ xuid: 'assist' }] }],
    [
      {
        type: 'objective',
        timeMs: 3000,
        action: 'captured the flag',
        player: killer,
      },
    ],
    [
      medal('assist', 2000),
      medal('killer', 3000),
      medal('other', 4000),
      medal('other', 4000, 10),
    ],
    [killer],
  );
  assert.equal(entries.length, 3);
  assert.deepEqual(
    entries.map((entry) => entry.medals?.length),
    [1, 1, 2],
  );
});

test('places a simultaneous Double Kill on the last kill row, not a death row', () => {
  const entries = buildEventFeed(
    [
      kill,
      { ...kill, victim: { xuid: 'other' } },
      { ...kill, killer: victim, victim: killer },
    ],
    [],
    [medal('killer', 2000, 0)],
    [killer],
  );
  assert.equal(entries.length, 3);
  assert.deepEqual(
    entries[1].medals?.map((award) => award.id),
    [0],
  );
  assert.equal(entries[0].medals, undefined);
  assert.equal(entries[2].medals, undefined);
});
