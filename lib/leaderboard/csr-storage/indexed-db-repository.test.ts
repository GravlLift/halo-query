const mockTransaction = jest.fn();
const mockDatabase = {
  version: jest.fn(() => ({ stores: () => ({ upgrade: jest.fn() }) })),
  open: jest.fn(),
  isOpen: jest.fn(() => true),
  transaction: mockTransaction,
};

jest.mock('dexie', () => ({
  __esModule: true,
  default: jest.fn(() => mockDatabase),
}));
jest.mock('@gravllift/halo-helpers', () => ({
  LeaderboardEntryKeys: {},
  entryIsValid: jest.fn(),
}));
jest.mock('../../application-insights/client', () => ({
  appInsights: { trackException: jest.fn() },
}));

it('retains transaction context without changing the rejected error', async () => {
  mockDatabase.open.mockResolvedValue(mockDatabase);
  const { transaction, getDatabaseFailureContext } =
    await import('./indexed-db-repository');
  const error = new Error('transaction failed');
  mockTransaction.mockRejectedValueOnce(error);

  await expect(
    transaction('r', { name: 'leaderboard' } as never, () => undefined),
  ).rejects.toBe(error);
  expect(getDatabaseFailureContext(error)).toEqual({
    operation: 'transaction',
    phase: 'transaction',
    table: 'leaderboard',
    mode: 'r',
  });
  expect(Object.keys(error)).toEqual([]);

  mockDatabase.isOpen.mockReturnValueOnce(false);
  const openError = Object.assign(new Error('private device detail'), {
    name: 'UnknownError',
  });
  mockDatabase.open.mockRejectedValueOnce(openError);
  await expect(
    transaction('r', { name: 'leaderboard' } as never, () => undefined),
  ).rejects.toBe(openError);
  expect(getDatabaseFailureContext(openError)).toEqual({
    operation: 'open',
    phase: 'database-open',
    table: 'none',
    mode: 'none',
  });
});
