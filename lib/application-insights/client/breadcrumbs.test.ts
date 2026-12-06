import { BreadcrumbBuffer } from './breadcrumbs';

describe('BreadcrumbBuffer', () => {
  afterEach(() => jest.useRealTimers());

  it('records only sanitized, allowlisted context', () => {
    const buffer = new BreadcrumbBuffer();
    buffer.route('/players/SecretGamertag');
    buffer.route('/matches/secret-match-id');
    buffer.route('/private/secret');
    buffer.action('UserLogout');
    buffer.action('secret action');
    buffer.dependency(
      'GET https://example.com/secret?token=secret',
      429,
      'https://example.com/matches/secret/skill?token=secret',
    );
    const snapshot = buffer.snapshot();
    expect(snapshot).not.toContain('secret');
    expect(JSON.parse(snapshot)).toEqual([
      expect.objectContaining({ kind: 'route', detail: 'player' }),
      expect.objectContaining({ kind: 'route', detail: 'match-detail' }),
      expect.objectContaining({ kind: 'route', detail: 'other' }),
      expect.objectContaining({ kind: 'action', detail: 'UserLogout' }),
      expect.objectContaining({
        kind: 'dependency',
        detail: 'GET',
        status: 429,
        category: 'match-skill',
      }),
    ]);
  });

  it('bounds the number and age of entries', () => {
    jest.useFakeTimers();
    jest.setSystemTime(0);
    const buffer = new BreadcrumbBuffer();
    for (let index = 0; index < 35; index++) buffer.route('/');
    expect(JSON.parse(buffer.snapshot())).toHaveLength(30);
    jest.setSystemTime(10 * 60 * 1000 + 1);
    expect(JSON.parse(buffer.snapshot())).toEqual([]);
  });
});
