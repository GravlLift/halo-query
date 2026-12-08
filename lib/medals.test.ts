import { loadMedalAssets } from './medals';

it('loads the smallest sprite with authentication and looks up medals by name, not sprite index', async () => {
  const signal = new AbortController().signal;
  const award = {
    spriteIndex: 64,
    nameId: 622331684,
    name: { value: 'Double Kill' },
  };
  const client = {
    getMedalsMetadataFile: jest.fn().mockResolvedValue({
      sprites: {
        large: { path: 'medals/large.png', size: 128, columns: 8 },
        small: { path: 'medals/small.png', size: 32, columns: 8 },
      },
      medals: [award],
    }),
    getFilmChunk: jest.fn().mockResolvedValue(new ArrayBuffer(4)),
  };
  const createObjectURL = jest.fn().mockReturnValue('blob:medals');
  const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectURL,
  });
  try {
    const assets = await loadMedalAssets(client, signal);
    expect(client.getMedalsMetadataFile).toHaveBeenCalledWith({ signal });
    expect(client.getFilmChunk).toHaveBeenCalledWith(
      'https://gamecms-hacs.svc.halowaypoint.com/hi/Waypoint/file/medals/small.png',
      '',
      { signal },
    );
    expect(assets.medals.get('Double Kill')).toBe(award);
    expect(assets.medals.has('64')).toBe(false);
    expect(assets.medals.has('622331684')).toBe(false);
    expect(assets.imageUrl).toBe('blob:medals');
    expect(assets.columns).toBe(8);
  } finally {
    if (original) Object.defineProperty(URL, 'createObjectURL', original);
    else Reflect.deleteProperty(URL, 'createObjectURL');
  }
});

it('does not send credentials to an unexpected sprite host', async () => {
  const client = {
    getMedalsMetadataFile: jest.fn().mockResolvedValue({
      sprites: {
        small: { path: 'https://example.com/medals.png', size: 32, columns: 8 },
      },
      medals: [],
    }),
    getFilmChunk: jest.fn(),
  };
  await expect(
    loadMedalAssets(client, new AbortController().signal),
  ).rejects.toThrow('Unexpected medal sprite host');
  expect(client.getFilmChunk).not.toHaveBeenCalled();
});
