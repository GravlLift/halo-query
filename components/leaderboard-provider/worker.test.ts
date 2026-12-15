const mockGetPlaylistEntriesCount = jest.fn();

jest.mock('../../lib/leaderboard', () => ({
  __esModule: true,
  default: { getPlaylistEntriesCount: mockGetPlaylistEntriesCount },
}));
jest.mock('../../lib/leaderboard/csr-storage/indexed-db-repository', () => ({
  closeDatabase: jest.fn(),
  getDatabaseFailureContext: jest.fn(() => ({
    operation: 'transaction',
    table: 'leaderboard',
    mode: 'r',
  })),
}));

it('preserves the error name and stack when reporting a worker failure', async () => {
  const addListener = jest.spyOn(globalThis, 'addEventListener');
  const postMessage = jest
    .spyOn(globalThis, 'postMessage')
    .mockImplementation(() => {});
  await import('./worker');
  const listener = addListener.mock.calls.find(
    ([type]) => type === 'message',
  )?.[1] as (event: unknown) => Promise<void>;
  const error = new TypeError('database failed');
  mockGetPlaylistEntriesCount.mockRejectedValueOnce(error);

  await listener({
    data: { callId: 123, fn: 'getPlaylistEntriesCount', args: ['private'] },
  });

  const response = postMessage.mock.calls[0][0];
  expect(response.callId).toBe(123);
  expect(response.databaseContext).toEqual({
    operation: 'transaction',
    table: 'leaderboard',
    mode: 'r',
  });
  expect(JSON.parse(response.error)).toEqual(
    expect.objectContaining({
      name: 'TypeError',
      message: error.message,
      stack: error.stack,
    }),
  );
  expect(JSON.stringify(response)).not.toContain('private');

  mockGetPlaylistEntriesCount.mockRejectedValueOnce(null);
  await listener({
    data: { callId: 456, fn: 'getPlaylistEntriesCount', args: [] },
  });
  expect(postMessage.mock.calls[1][0].callId).toBe(456);
  expect(JSON.parse(postMessage.mock.calls[1][0].error)).toBeNull();
  addListener.mockRestore();
  postMessage.mockRestore();
});
