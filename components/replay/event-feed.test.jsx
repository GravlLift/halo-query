import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EventFeed } from './event-feed';

const mockNames = jest.fn();

jest.mock('@chakra-ui/react', () => {
  const React = require('react');
  const component = React.forwardRef(
    ({ children, as, onClick, onScroll, ...props }, ref) =>
      React.createElement(
        as || 'div',
        {
          ref,
          onClick,
          onScroll,
          'data-feed-index': props['data-feed-index'],
          'aria-current': props['aria-current'],
          'aria-label': props['aria-label'],
        },
        children,
      ),
  );
  return {
    Box: component,
    Flex: component,
    Text: ({ children, color, as }) => {
      if (typeof children === 'string' && children.startsWith('Victim'))
        mockNames(children, color);
      return React.createElement(as || 'div', {}, children);
    },
  };
});

async function setup() {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    'IS_REACT_ACT_ENVIRONMENT',
  );
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    configurable: true,
    value: true,
  });
  const container = document.createElement('div');
  const root = createRoot(container);
  const entries = Array.from({ length: 167 }, (_, index) => ({
    timeMs: (index + 1) * 100,
    killer: { xuid: `killer${index}`, gamertag: `Killer${index}`, team: 0 },
    victim: { xuid: `victim${index}`, gamertag: `Victim${index}`, team: 1 },
    damageAssists: [],
  }));
  const onSeek = jest.fn();
  const render = (
    timeMs,
    teamColors = ['blue', 'red'],
    seek = onSeek,
    medalAssets,
  ) =>
    act(async () =>
      root.render(
        <EventFeed
          entries={entries}
          timeMs={timeMs}
          teamColors={teamColors}
          visible
          medalAssets={medalAssets}
          onSeek={seek}
        />,
      ),
    );
  await render(0);
  return {
    container,
    entries,
    onSeek,
    render,
    cleanup() {
      act(() => root.unmount());
      if (previous)
        Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previous);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    },
  };
}

it('rerenders only changed rows as playback advances through a full kill feed', async () => {
  const feed = await setup();
  try {
    mockNames.mockClear();
    await feed.render(50);
    expect(mockNames).not.toHaveBeenCalled();
    await feed.render(150);
    expect(mockNames.mock.calls.map(([name]) => name)).toEqual(['Victim0']);
    mockNames.mockClear();
    await feed.render(250);
    expect(mockNames.mock.calls.map(([name]) => name)).toEqual([
      'Victim0',
      'Victim1',
    ]);
    expect(
      feed.container
        .querySelector('[aria-current="true"]')
        .getAttribute('data-feed-index'),
    ).toBe('1');
    mockNames.mockClear();
    await feed.render(275);
    expect(mockNames).not.toHaveBeenCalled();
  } finally {
    feed.cleanup();
  }
});

it('preserves seeks and refreshes rows when callbacks or team colors change', async () => {
  const feed = await setup();
  try {
    await feed.render(150);
    act(() => feed.container.querySelector('[data-feed-index="5"]').click());
    expect(feed.onSeek).toHaveBeenLastCalledWith(600);
    const replacement = jest.fn();
    mockNames.mockClear();
    await feed.render(150, ['blue', 'orange'], replacement);
    expect(mockNames).toHaveBeenCalledWith('Victim5', 'orange');
    act(() => feed.container.querySelector('[data-feed-index="5"]').click());
    expect(replacement).toHaveBeenLastCalledWith(600);
  } finally {
    feed.cleanup();
  }
});

it('highlights all events at the active timestamp without grouping nearby events', async () => {
  const feed = await setup();
  try {
    feed.entries.splice(
      2,
      0,
      { type: 'objective', timeMs: 200, action: 'returned the flag' },
      { type: 'objective', timeMs: 250, action: 'grabbed the flag' },
    );
    await feed.render(200);
    expect(
      Array.from(feed.container.querySelectorAll('[aria-current="true"]')).map(
        (row) => row.getAttribute('data-feed-index'),
      ),
    ).toEqual(['1', '2']);
    for (const index of [1, 2]) {
      act(() =>
        feed.container.querySelector(`[data-feed-index="${index}"]`).click(),
      );
      expect(feed.onSeek).toHaveBeenLastCalledWith(200);
    }
    await feed.render(250);
    expect(
      Array.from(feed.container.querySelectorAll('[aria-current="true"]')).map(
        (row) => row.getAttribute('data-feed-index'),
      ),
    ).toEqual(['3']);
  } finally {
    feed.cleanup();
  }
});

it('renders objective events alongside kills and seeks to them', async () => {
  const feed = await setup();
  try {
    feed.entries.splice(
      1,
      0,
      {
        type: 'objective',
        timeMs: 125,
        action: 'grabbed the oddball',
        player: { xuid: 'p', gamertag: 'Carrier', team: 0 },
      },
      { type: 'objective', timeMs: 140, action: 'captured a zone', team: 1 },
    );
    await feed.render(150);
    expect(feed.container.textContent).toContain('Carrier grabbed the oddball');
    expect(feed.container.textContent).toContain('Cobra captured a zone');
    expect(feed.container.textContent).toContain('Killer0');
    act(() => feed.container.querySelector('[data-feed-index="1"]').click());
    expect(feed.onSeek).toHaveBeenLastCalledWith(125);
  } finally {
    feed.cleanup();
  }
});

it('renders cropped medal icons on event and standalone rows with recipient tooltips', async () => {
  const feed = await setup();
  try {
    const player = feed.entries[0].killer;
    feed.entries[0].medals = [
      { id: 0, name: 'Double Kill', player },
      { id: 140, name: 'Shot Caller', player },
    ];
    feed.entries.splice(1, 0, {
      type: 'medal',
      timeMs: 125,
      player,
      medals: [{ id: 999, player }],
    });
    const assets = {
      imageUrl: 'blob:medals',
      columns: 16,
      medals: new Map([
        [
          'Double Kill',
          {
            spriteIndex: 64,
            name: { value: 'Double Kill' },
            description: { value: 'Kill two enemies in quick succession.' },
          },
        ],
        [
          'Shot Caller',
          {
            spriteIndex: 148,
            name: { value: 'Shot Caller' },
            description: { value: 'Headshot an enemy moments after marking them.' },
          },
        ],
        [
          'Pancake',
          {
            spriteIndex: 109,
            name: { value: 'Pancake' },
            description: { value: 'Flatten an enemy with a vehicle.' },
          },
        ],
      ]),
    };
    await feed.render(150, ['blue', 'red'], feed.onSeek, assets);
    const icon = feed.container.querySelector(
      '[aria-label="Killer0: Double Kill"]',
    );
    expect(icon.style.backgroundImage).toContain('blob:medals');
    expect(icon.style.backgroundPosition).toBe('0px -96px');
    expect(icon.style.backgroundSize).toBe('384px auto');
    expect(icon.title).toContain('Kill two enemies');
    const shotCaller = feed.container.querySelector('[aria-label="Killer0: Shot Caller"]');
    expect(shotCaller.style.backgroundPosition).toBe('-96px -216px');
    expect(feed.container.querySelector('[aria-label="Killer0: Pancake"]')).toBeNull();
    expect(
      icon.closest('[data-feed-index]').getAttribute('data-feed-index'),
    ).toBe('0');
    const unknown = feed.container.querySelector(
      '[aria-label="Killer0: Medal 999"]',
    );
    expect(unknown.querySelector('svg')).not.toBeNull();
    act(() => unknown.closest('button').click());
    expect(feed.onSeek).toHaveBeenLastCalledWith(125);
    await feed.render(150, ['blue', 'red'], feed.onSeek, {
      ...assets,
      imageUrl: 'blob:new',
    });
    expect(
      feed.container.querySelector('[aria-label="Killer0: Double Kill"]').style
        .backgroundImage,
    ).toContain('blob:new');
  } finally {
    feed.cleanup();
  }
});
