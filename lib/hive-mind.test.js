import { joinRoom } from 'trystero';
import {
  ensureJoin,
  leave,
  peerStatus$,
  selfId$,
} from '../../../libs/halo-helpers/src/hive-mind';

jest.mock('trystero', () => ({ joinRoom: jest.fn() }));

function makeRoom() {
  const actions = {};
  const handlers = {};
  const peers = {};
  const room = {
    makeAction: jest.fn((name) => {
      const action = {
        send: jest.fn().mockResolvedValue(undefined),
        onMessage: jest.fn((handler) => {
          action.message = handler;
        }),
        onReceiveProgress: jest.fn((handler) => {
          action.progress = handler;
        }),
      };
      actions[name] = action;
      return action;
    }),
    getSelf: jest.fn().mockResolvedValue({ peerId: 'self' }),
    getPeers: jest.fn(() => peers),
    onPeerJoin: jest.fn((handler) => {
      handlers.join = handler;
    }),
    onPeerLeave: jest.fn((handler) => {
      handlers.leave = handler;
    }),
    onError: jest.fn(),
    leave: jest.fn().mockResolvedValue(undefined),
  };
  return { room, actions, handlers, peers };
}

function makeLeaderboard() {
  return {
    addLeaderboardEntries: jest.fn().mockResolvedValue([]),
    getCurrentKnowledge: jest.fn().mockResolvedValue(new Map([['match', 2]])),
    getDeltaEntries: jest.fn().mockResolvedValue([{ matchId: 'new-match' }]),
    getAllEntries: jest.fn().mockResolvedValue([]),
  };
}

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  joinRoom.mockReset();
});

afterEach(async () => {
  await leave();
  jest.restoreAllMocks();
});

test('requests and exchanges entries with joined peers', async () => {
  const { room, actions, handlers, peers } = makeRoom();
  const leaderboard = makeLeaderboard();
  joinRoom.mockReturnValue(room);
  const ids = [];
  const statuses = [];
  const idSubscription = selfId$.subscribe((id) => ids.push(id));
  const statusSubscription = peerStatus$.subscribe((status) =>
    statuses.push(status),
  );

  await ensureJoin(leaderboard);
  expect(ids.at(-1)).toBe('self');
  peers.peer = {};
  handlers.join({ peerId: 'peer' });
  await Promise.resolve();
  await Promise.resolve();
  expect(actions.request.send).toHaveBeenCalledWith(
    { match: 2 },
    { target: 'peer' },
  );

  actions.sendCsrs.progress(0.5, { peerId: 'peer' });
  expect(statuses.at(-1)).toEqual({ peer: 0.5 });
  await actions.sendCsrs.message([{ matchId: 'received' }], { peerId: 'peer' });
  expect(leaderboard.addLeaderboardEntries).toHaveBeenCalledWith([
    { matchId: 'received' },
  ]);
  await actions.request.message({ match: 1 }, { peerId: 'peer' });
  expect(actions.sendCsrs.send).toHaveBeenCalledWith(
    [{ matchId: 'new-match' }],
    { target: 'peer' },
  );
  handlers.leave({ peerId: 'peer' });
  expect(statuses.at(-1)).toEqual({});

  idSubscription.unsubscribe();
  statusSubscription.unsubscribe();
});

test('waits for the previous room to leave before rejoining', async () => {
  const first = makeRoom();
  const second = makeRoom();
  let finishLeave;
  first.room.leave.mockReturnValue(
    new Promise((resolve) => {
      finishLeave = resolve;
    }),
  );
  joinRoom.mockReturnValueOnce(first.room).mockReturnValueOnce(second.room);
  const leaderboard = makeLeaderboard();

  await ensureJoin(leaderboard);
  const leaving = leave();
  const joining = ensureJoin(leaderboard);
  expect(joinRoom).toHaveBeenCalledTimes(1);
  finishLeave();
  await leaving;
  await joining;
  expect(joinRoom).toHaveBeenCalledTimes(2);
});

test('cancels a pending rejoin when the provider unmounts', async () => {
  const first = makeRoom();
  let finishLeave;
  first.room.leave.mockReturnValue(
    new Promise((resolve) => {
      finishLeave = resolve;
    }),
  );
  joinRoom.mockReturnValue(first.room);
  const leaderboard = makeLeaderboard();

  await ensureJoin(leaderboard);
  const leaving = leave();
  const joining = ensureJoin(leaderboard);
  const cancelled = leave();
  finishLeave();
  await Promise.all([leaving, joining, cancelled]);
  expect(joinRoom).toHaveBeenCalledTimes(1);
});

test('does not rejoin an empty room when the page becomes visible', async () => {
  const { room } = makeRoom();
  joinRoom.mockReturnValue(room);

  await ensureJoin(makeLeaderboard());
  window.dispatchEvent(new Event('visibilitychange'));
  expect(joinRoom).toHaveBeenCalledTimes(1);
  expect(room.leave).not.toHaveBeenCalled();
});
