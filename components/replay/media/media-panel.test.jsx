import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { MediaPanel } from './media-panel';
import { MediaItem } from './media-item';
import { useMediaSync } from './use-media-sync';
import { bindFileMediaTiming, FileMediaItem } from './file-media-item';
import * as mediaItemFrame from './media-item-frame';
import { setTimingsrc } from 'timingsrc';
import { useMediaOffset } from './use-media-offset';
import { parseMediaConfiguration, resolveMediaSources, saveMediaSource } from './media-configuration';
import { createMediaBundle, readMediaBundle, streamMediaBundle } from './media-bundle';
import { toaster } from '../../ui/toaster';
import cssesc from 'cssesc';
import { prepareMediaForExport } from './media-trim';
import { MediaExportActivity } from './media-export-activity';
import { TwitchMediaItem } from './twitch-media-item';
import * as twitch from './twitch';

jest.mock('../../ui/toaster', () => ({ toaster: { create: jest.fn() } }));
jest.mock('./media-item', () => ({ MediaItem: jest.fn(() => null) }));
jest.mock('./media-trim', () => ({
  prepareMediaForExport: jest.fn(async (configuration, sources) => ({ configuration, sources, dispose: async () => {} })),
}));
jest.mock('./media-bundle', () => ({
  ...jest.requireActual('./media-bundle'),
  createMediaBundle: jest.fn(async (configuration) => new Blob([JSON.stringify(configuration)], { type: 'application/zip' })),
  readMediaBundle: jest.fn(),
  streamMediaBundle: jest.fn(),
}));
async function addMedia(container, count = 1, realTimers = false) {
  for (let index = 0; index < count; index++) {
    await act(async () => container.querySelector('[aria-label="Add media"]').click());
    if (!realTimers) await act(async () => jest.advanceTimersByTimeAsync(50));
    const input = document.querySelector('[aria-label="Media or configuration files"]');
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['media'], 'test.mp4', { type: 'video/mp4', lastModified: 123 })] });
    await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })));
    if (!realTimers) await act(async () => jest.advanceTimersByTimeAsync(50));
  }
}

describe('media configuration validation', () => {
  const configuration = {
    version: 1, matchId: 'match', volume: 0.5,
    items: [{ source: { kind: 'twitch', url: 'https://www.twitch.tv/videos/123?t=90s' }, offsetSec: -12.34, audible: true }],
  };

  it('round trips file references and Twitch URL timestamps', () => {
    const file = new File(['media'], 'test.mp4', { type: 'video/mp4', lastModified: 123 });
    const saved = {
      ...configuration,
      items: [configuration.items[0], { source: saveMediaSource({ kind: 'file', file }), offsetSec: 50, audible: false }],
    };
    const parsed = parseMediaConfiguration(JSON.stringify(saved), 'match');
    expect(parsed).toEqual(saved);
    expect(resolveMediaSources(parsed, [file])).toEqual([
      { kind: 'twitch', video: { id: '123', startSec: 90 } }, { kind: 'file', file },
    ]);
    expect(resolveMediaSources(parsed, [new File(['wrong size'], 'test.mp4')])[1]).toBeUndefined();
    expect(saveMediaSource({ kind: 'twitch', video: { id: '123', startSec: 90 } })).toEqual(configuration.items[0].source);
  });

  it.each([
    null,
    { ...configuration, version: 2 },
    { ...configuration, volume: 1.5 },
    { ...configuration, items: [{ ...configuration.items[0], offsetSec: null }] },
    { ...configuration, items: [{ ...configuration.items[0], audible: 'true' }] },
    { ...configuration, items: [{ ...configuration.items[0], source: { kind: 'twitch', url: 'https://example.com/videos/123' } }] },
    { ...configuration, items: [{ ...configuration.items[0], source: { kind: 'file', name: 'x', size: -1, lastModified: 1, type: '' } }] },
  ])('rejects invalid configuration %j', (invalid) => {
    expect(() => parseMediaConfiguration(JSON.stringify(invalid), 'match')).toThrow();
  });

  it('rejects another match and malformed JSON', () => {
    expect(() => parseMediaConfiguration(JSON.stringify(configuration), 'another-match')).toThrow('different match');
    expect(() => parseMediaConfiguration('{', 'match')).toThrow();
  });

  it('accepts configurations with more than four media items', () => {
    const expanded = { ...configuration, items: Array(5).fill(configuration.items[0]) };
    expect(parseMediaConfiguration(JSON.stringify(expanded), 'match').items).toHaveLength(5);
  });
});

describe('media audio hover card', () => {
  let container;
  let root;
  let originalScrollTo;
  let originalCSS;
  let originalSaveFilePicker;

  beforeEach(() => {
    jest.useFakeTimers();
    MediaItem.mockClear();
    createMediaBundle.mockClear();
    readMediaBundle.mockReset();
    streamMediaBundle.mockReset();
    prepareMediaForExport.mockClear();
    originalSaveFilePicker = window.showSaveFilePicker;
    delete window.showSaveFilePicker;
    toaster.create.mockClear();
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    originalCSS = globalThis.CSS;
    globalThis.CSS = { ...originalCSS, escape: (value) => cssesc(value, { isIdentifier: true }) };
    originalScrollTo = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = jest.fn();
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.useRealTimers();
    HTMLElement.prototype.scrollTo = originalScrollTo;
    globalThis.CSS = originalCSS;
    if (originalSaveFilePicker === undefined) delete window.showSaveFilePicker;
    else window.showSaveFilePicker = originalSaveFilePicker;
    delete globalThis.ResizeObserver;
  });

  it('leaves the Twitch embed accessible before and after the player is ready', async () => {
    const listeners = {};
    class Player {
      static READY = 'ready';
      static SEEK = 'seek';
      static PLAYING = 'playing';
      static PAUSE = 'pause';
      constructor(element) {
        element.appendChild(document.createElement('iframe'));
      }
      addEventListener(event, callback) { listeners[event] = callback; }
      getCurrentTime() { return 0; }
      getDuration() { return 100; }
      isPaused() { return true; }
      setVolume() {}
      setMuted() {}
      pause() {}
      play() {}
      seek() {}
    }
    const loadPlayer = jest.spyOn(twitch, 'loadTwitchPlayer').mockResolvedValue(Player);
    const fetchInfo = jest.spyOn(twitch, 'fetchTwitchVideoInfo').mockResolvedValue(undefined);
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><TwitchMediaItem
        video={{ id: '123' }} matchId="twitch-test" matchStartMs={0} matchDurationMs={0}
        onRemove={() => {}} dragHandleProps={{}} clock={{ current: 0 }} timeMs={0}
        playing={false} speed={2} waiting={false} aligning={false} volume={1}
      /></ChakraProvider>));
      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      expect(iframe.parentElement.parentElement.children).toHaveLength(1);
      expect(container.textContent).not.toContain('Aligning to match...');
      expect(container.textContent).not.toContain('Twitch videos only follow 1x playback.');
      await act(async () => listeners.ready());
      expect(iframe.parentElement.parentElement.children).toHaveLength(1);
      const notice = Array.from(container.querySelectorAll('p')).find((element) => element.textContent === 'Twitch videos only follow 1x playback.');
      expect(notice).toBeDefined();
      expect(getComputedStyle(notice.parentElement).pointerEvents).toBe('none');
    } finally {
      loadPlayer.mockRestore();
      fetchInfo.mockRestore();
      localStorage.removeItem('halo-query:media-offset:twitch-test:twitch:123');
    }
  });

  it('accepts multiple recordings dropped on Add Media without altering its click behavior', async () => {
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    const button = container.querySelector('[aria-label="Add media"]');
    const files = [new File(['video'], 'one.mp4', { type: 'video/mp4' }), new File(['audio'], 'two.mp3', { type: 'audio/mpeg' })];
    const transfer = { types: ['Files'], files, dropEffect: 'none' };
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(over, 'dataTransfer', { value: transfer });
    await act(async () => button.dispatchEvent(over));
    expect(over.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe('copy');
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: transfer });
    await act(async () => button.dispatchEvent(drop));
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(drop.defaultPrevented).toBe(true);
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.source.file)).toEqual(files);
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
    await act(async () => button.click());
    await act(async () => jest.advanceTimersByTimeAsync(50));
    expect(document.querySelector('[aria-label="Twitch VOD URL"]')).not.toBeNull();
  });

  it('imports a dropped configuration with the existing import flow', async () => {
    const configuration = {
      version: 1, matchId: 'match', volume: 0.4,
      items: [{ source: { kind: 'twitch', url: 'https://twitch.tv/videos/123' }, offsetSec: 7, audible: true }],
    };
    readMediaBundle.mockResolvedValueOnce({ configuration, sources: [{ kind: 'twitch', video: { id: '123' } }] });
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    const button = container.querySelector('[aria-label="Add media"]');
    const file = new File(['zip'], 'config.zip', { type: 'application/zip' });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [file] } });
    await act(async () => button.dispatchEvent(drop));
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(drop.defaultPrevented).toBe(true);
    expect(readMediaBundle).toHaveBeenCalledWith(file, 'match', expect.any(AbortSignal), expect.any(Function));
    expect(MediaItem.mock.calls.at(-1)[0]).toMatchObject({ source: { kind: 'twitch', video: { id: '123' } }, initialOffsetSec: 7, volume: 0.4 });
  });

  it('handles a dropped recording only once in React Strict Mode', async () => {
    MediaItem.mockImplementation(({ source }) => <div data-recording={source.file?.name} />);
    try {
      await act(async () => root.render(<React.StrictMode><ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
      /></ChakraProvider></React.StrictMode>));
      const drop = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [new File(['video'], 'once.mp4', { type: 'video/mp4' })] } });
      await act(async () => container.querySelector('[aria-label="Add media"]').dispatchEvent(drop));
      await act(async () => jest.advanceTimersByTimeAsync(100));
      expect(container.querySelectorAll('[data-recording="once.mp4"]')).toHaveLength(1);
    } finally { MediaItem.mockImplementation(() => null); }
  });

  it('relinks a recording dropped together with a legacy configuration', async () => {
    const recording = new File(['video'], 'recording.MP4', { lastModified: 123 });
    const source = { kind: 'file', file: recording };
    const configuration = { version: 1, matchId: 'match', volume: 0.7, items: [{ source: saveMediaSource(source), offsetSec: -3, audible: true }] };
    const json = new File(['json'], 'configuration.JSON');
    json.text = async () => JSON.stringify(configuration);
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [json, recording] } });
    await act(async () => container.querySelector('[aria-label="Add media"]').dispatchEvent(drop));
    await act(async () => jest.advanceTimersByTimeAsync(100));
    const imported = MediaItem.mock.calls.at(-1)[0];
    expect(imported.source.file).toBe(recording);
    expect(imported.initialOffsetSec).toBe(-3);
    expect(imported.volume).toBe(0.7);
    expect(readMediaBundle).not.toHaveBeenCalled();
  });

  it.each([
    [[new File(['bad'], 'notes.txt', { type: 'text/plain' })], 'Select video, audio'],
    [Array.from({ length: 6 }, (_, index) => new File(['video'], `${index}.mp4`, { type: 'video/mp4' })), 'up to 5 files'],
    [[new File(['zip'], 'one.zip'), new File(['zip'], 'two.zip')], 'one media configuration'],
  ])('shows a picker error for an invalid file drop', async (files, message) => {
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files } });
    await act(async () => container.querySelector('[aria-label="Add media"]').dispatchEvent(drop));
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(document.querySelector('[role="alert"]').textContent).toContain(message);
    expect(document.querySelector('[aria-label="Media or configuration files"]')).not.toBeNull();
    expect(MediaItem).not.toHaveBeenCalled();
  });

  it('ignores text and internal reorder drags on Add Media', async () => {
    MediaItem.mockImplementation(({ dragHandleProps }) => <button {...dragHandleProps}>Media</button>);
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
      /></ChakraProvider>));
      const button = container.querySelector('[aria-label="Add media"]');
      const textOver = new Event('dragover', { bubbles: true, cancelable: true });
      Object.defineProperty(textOver, 'dataTransfer', { value: { types: ['text/plain'], files: [] } });
      await act(async () => button.dispatchEvent(textOver));
      expect(textOver.defaultPrevented).toBe(false);
      await addMedia(container);
      await act(async () => jest.advanceTimersByTimeAsync(100));
      const handle = container.querySelector('[draggable="true"]');
      const start = new Event('dragstart', { bubbles: true, cancelable: true });
      Object.defineProperty(start, 'dataTransfer', { value: { setData: jest.fn(), effectAllowed: '' } });
      await act(async () => handle.dispatchEvent(start));
      const over = new Event('dragover', { bubbles: true, cancelable: true });
      Object.defineProperty(over, 'dataTransfer', { value: { types: ['Files'], files: [] } });
      await act(async () => button.dispatchEvent(over));
      expect(over.defaultPrevented).toBe(false);
      const drop = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [new File(['x'], 'extra.mp4')] } });
      await act(async () => button.dispatchEvent(drop));
      expect(drop.defaultPrevented).toBe(false);
      expect(container.querySelectorAll('[draggable="true"]')).toHaveLength(1);
      expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
    } finally { MediaItem.mockImplementation(() => null); }
  });

  it('exports a media bundle and restores it in a fresh session without relinking', async () => {
    jest.useRealTimers();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    let downloaded;
    URL.createObjectURL = jest.fn((blob) => { downloaded = blob; return 'blob:configuration'; });
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const props = {
      clock: { current: 0 }, timeMs: 0, playing: false, speed: 1,
      waiting: false, aligning: false, onAligningChange: jest.fn(),
      match: { MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }, matchDurationMs: 100000,
    };
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel {...props} /></ChakraProvider>));
      await addMedia(container, 2, true);
      let items = MediaItem.mock.calls.slice(-2).map(([item]) => item);
      expect(container.querySelector('[aria-label="Export media configuration"]').disabled).toBe(true);
      await act(async () => { items[0].onOffsetChange(12.34); items[1].onOffsetChange(-45.67); });
      items = MediaItem.mock.calls.slice(-2).map(([item]) => item);
      await act(async () => items[0].dragHandleProps.onKeyDown({ key: 'ArrowDown', preventDefault() {} }));
      await act(async () => container.querySelector('[aria-label="Mute media"]').click());
      jest.useFakeTimers();
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(click).toHaveBeenCalledTimes(1);
      expect(click.mock.instances[0].download).toBe('2024-01-01 00:00 - match.zip');
      await act(async () => jest.advanceTimersByTime(1000));
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:configuration');
      jest.useRealTimers();
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsText(downloaded);
      });
      const configuration = parseMediaConfiguration(text, 'match');
      expect(createMediaBundle).toHaveBeenCalledWith(configuration, items.map((item) => item.source).reverse(), expect.any(Function));
      expect(configuration.volume).toBe(0);
      expect(configuration.items.map(({ offsetSec, audible }) => ({ offsetSec, audible }))).toEqual([
        { offsetSec: -45.67, audible: false }, { offsetSec: 12.34, audible: true },
      ]);
      await act(async () => { items[0].onRemove(); items[1].onRemove(); });
      await act(async () => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel {...props} /></ChakraProvider>));
      expect(container.querySelector('[aria-label="Import media configuration"]')).toBeNull();
      await act(async () => container.querySelector('[aria-label="Add media"]').click());
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
      expect(document.querySelector('[aria-label="Configuration file"]')).toBeNull();
      const input = document.querySelector('[aria-label="Media or configuration files"]');
      const file = new File([downloaded], 'configuration.zip', { type: 'application/zip' });
      const recordings = configuration.items.map(({ source }) => ({ kind: 'file', file: new File(['media'], source.name, { type: source.type, lastModified: source.lastModified }) }));
      readMediaBundle.mockResolvedValueOnce({ configuration, sources: recordings });
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })));
      expect(document.querySelectorAll('[aria-label="Recording test.mp4"]')).toHaveLength(0);
      expect(Array.from(document.querySelectorAll('button')).some((button) => button.textContent === 'Replace Media')).toBe(false);
      expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
      items = MediaItem.mock.calls.slice(-2).map(([item]) => item);
      expect(items.map((item) => item.initialOffsetSec)).toEqual([-45.67, 12.34]);
      expect(items.map((item) => item.source.file)).toEqual(recordings.map((source) => source.file));
      expect(items.map((item) => item.volume)).toEqual([0, 0]);
      await act(async () => container.querySelector('[aria-label="Unmute media"]').click());
      expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([0, 1]);
      expect(props.onAligningChange).toHaveBeenCalledWith(false);
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('shows import progress, cancels the reader, ignores late results, and allows retry', async () => {
    let signal;
    let reportProgress;
    let complete;
    const configuration = {
      version: 1, matchId: 'match', volume: 0.5,
      items: [{ source: { kind: 'twitch', url: 'https://www.twitch.tv/videos/123' }, offsetSec: 10, audible: true }],
    };
    const restored = { configuration, sources: [{ kind: 'twitch', video: { id: '123' } }] };
    readMediaBundle.mockImplementationOnce((_, __, abortSignal, onProgress) => {
      signal = abortSignal;
      reportProgress = onProgress;
      return new Promise((resolve) => { complete = resolve; });
    });
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    await addMedia(container);
    const previous = MediaItem.mock.calls.at(-1)[0].source.file;
    await act(async () => container.querySelector('[aria-label="Add media"]').click());
    await act(async () => jest.advanceTimersByTimeAsync(50));
    const select = async () => {
      const input = document.querySelector('[aria-label="Media or configuration files"]');
      Object.defineProperty(input, 'files', { configurable: true, value: [new File(['archive'], 'configuration.zip')] });
      await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })));
      await act(async () => jest.advanceTimersByTimeAsync(50));
    };
    await select();
    expect(document.querySelector('[aria-label="Media import progress"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Media or configuration files"]')).toBeNull();
    expect(document.querySelector('[aria-label="Twitch VOD URL"]')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(100);
      reportProgress({ completedBytes: 5 * 1024 ** 2, totalBytes: 10 * 1024 ** 2, sourceName: 'recording.mp4' });
    });
    expect(document.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('50');
    expect(document.body.textContent).toContain('5.0 / 10.0 MB');
    expect(document.body.textContent).toContain('recording.mp4');
    await act(async () => document.querySelector('[aria-label="Cancel media import"]').click());
    expect(signal.aborted).toBe(true);
    expect(document.querySelector('[aria-label="Media import progress"]')).toBeNull();
    expect(document.querySelector('[aria-label="Media or configuration files"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Twitch VOD URL"]')).not.toBeNull();
    await act(async () => {
      reportProgress({ completedBytes: 10 * 1024 ** 2, totalBytes: 10 * 1024 ** 2, sourceName: '' });
      complete(restored);
    });
    expect(Array.from(document.querySelectorAll('button')).some((button) => button.textContent === 'Replace Media')).toBe(false);
    expect(MediaItem.mock.calls.at(-1)[0].source.file).toBe(previous);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    readMediaBundle.mockResolvedValueOnce(restored);
    await select();
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(MediaItem.mock.calls.at(-1)[0]).toMatchObject({ source: { kind: 'twitch', video: { id: '123' } }, initialOffsetSec: 10 });
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
  });

  it('exports prepared trim metadata and cleans up temporary media, then reuses the cached ZIP', async () => {
    const trimmed = new File(['clip'], 'test.mp4', { type: 'video/mp4', lastModified: 123 });
    const dispose = jest.fn(async () => {});
    prepareMediaForExport.mockImplementationOnce(async (configuration, sources, duration, onProgress) => {
      expect(duration).toBe(100000);
      expect(sources[0].file.size).toBe(5);
      onProgress(0.5, 1);
      return {
        configuration: { ...configuration, items: [{ ...configuration.items[0], source: saveMediaSource({ kind: 'file', file: trimmed }), offsetSec: 0 }] },
        sources: [{ kind: 'file', file: trimmed }], dispose,
      };
    });
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:trimmed');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={100000}
      /></ChakraProvider>));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(10));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(createMediaBundle).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ offsetSec: 0, source: expect.objectContaining({ size: 4 }) })] }), [{ kind: 'file', file: trimmed }], expect.any(Function));
      expect(dispose).toHaveBeenCalledTimes(1);
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(prepareMediaForExport).toHaveBeenCalledTimes(1);
      expect(createMediaBundle).toHaveBeenCalledTimes(1);
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('cleans prepared media if ZIP creation fails', async () => {
    const dispose = jest.fn(async () => {});
    prepareMediaForExport.mockImplementationOnce(async (configuration, sources) => ({ configuration, sources, dispose }));
    createMediaBundle.mockRejectedValueOnce(new Error('ZIP write failed'));
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={100000}
    /></ChakraProvider>));
    await addMedia(container);
    await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(10));
    await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(toaster.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', description: 'ZIP write failed' }));
    expect(container.querySelector('[aria-label="Export media configuration"]').disabled).toBe(false);
  });

  it('reuses a generated download after cancellation and invalidates on offset changes', async () => {
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:cached');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
      /></ChakraProvider>));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(2));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(createMediaBundle).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledTimes(2);
      expect(URL.createObjectURL.mock.calls[0][0]).toBe(URL.createObjectURL.mock.calls[1][0]);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(3));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(createMediaBundle).toHaveBeenCalledTimes(2);
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('invalidates cached exports on media, order, volume, match, and panel changes', async () => {
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:cached');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const props = {
      clock: { current: 0 }, timeMs: 0, playing: false, speed: 1, waiting: false,
      aligning: false, onAligningChange: () => {},
      match: { MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }, matchDurationMs: 0,
    };
    const render = (next) => root.render(<ChakraProvider value={defaultSystem}><MediaPanel {...next} /></ChakraProvider>);
    const exportMedia = async () => act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
    try {
      await act(async () => render(props));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
      await exportMedia();
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(1));
      await exportMedia();
      expect(createMediaBundle).toHaveBeenCalledTimes(2);
      await act(async () => {
        container.querySelector('[aria-label="Mute media"]').dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
        await jest.advanceTimersByTimeAsync(100);
      });
      await act(async () => {
        document.querySelector('[aria-label="Audio source"]').click();
        await jest.advanceTimersByTimeAsync(50);
      });
      await act(async () => {
        document.querySelector('[role="option"][data-value="1"]').click();
        await jest.advanceTimersByTimeAsync(50);
      });
      await exportMedia();
      expect(createMediaBundle).toHaveBeenCalledTimes(3);
      let items = MediaItem.mock.calls.slice(-2).map(([item]) => item);
      await act(async () => items[0].dragHandleProps.onKeyDown({ key: 'ArrowDown', preventDefault() {} }));
      await exportMedia();
      expect(createMediaBundle).toHaveBeenCalledTimes(4);
      await act(async () => container.querySelector('[aria-label="Mute media"]').click());
      await exportMedia();
      expect(createMediaBundle).toHaveBeenCalledTimes(5);
      items = MediaItem.mock.calls.slice(-2).map(([item]) => item);
      await act(async () => items[0].onRemove());
      await exportMedia();
      expect(createMediaBundle).toHaveBeenCalledTimes(6);
      await act(async () => render({ ...props, match: { ...props.match, MatchId: 'next-match' } }));
      await exportMedia();
      expect(createMediaBundle).toHaveBeenCalledTimes(7);
      await act(async () => root.unmount());
      root = createRoot(container);
      await act(async () => render(props));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
      await exportMedia();
      expect(createMediaBundle).toHaveBeenCalledTimes(8);
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('does not cache an export when offsets change during generation', async () => {
    let finish;
    createMediaBundle.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:cached');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
      /></ChakraProvider>));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(2));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(3));
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(2));
      await act(async () => finish(new Blob(['old'])));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(createMediaBundle).toHaveBeenCalledTimes(2);
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('shows export progress in the floating control and failures in a toast', async () => {
    let reportProgress;
    let fail;
    createMediaBundle.mockImplementationOnce((_, __, onProgress) => {
      reportProgress = onProgress;
      return new Promise((_, reject) => { fail = reject; });
    });
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaExportActivity /><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    await addMedia(container);
    await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
    await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
    expect(container.querySelector('[aria-label="Export media configuration"]').disabled).toBe(true);
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(100);
      reportProgress({ completedBytes: 5 * 1024 ** 2, totalBytes: 10 * 1024 ** 2, finalizing: false });
    });
    expect(container.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('50');
    expect(container.textContent).toContain('5.0 / 10.0 MB');
    await act(async () => reportProgress({ completedBytes: 10 * 1024 ** 2, totalBytes: 10 * 1024 ** 2, finalizing: true }));
    expect(container.textContent).toContain('Finalizing');
    await act(async () => fail(new Error('Disk read failed')));
    expect(toaster.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', title: 'Media export failed', description: 'Disk read failed' }));
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.querySelector('[aria-label="Export media configuration"]').disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('uses only the download dialog in the VS Code integrated browser', async () => {
    const userAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 Code/1.149.0 Chrome/150.0.0.0 Electron/43.8.13 Safari/537.36' });
    window.showSaveFilePicker = jest.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:integrated');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
      /></ChakraProvider>));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(window.showSaveFilePicker).not.toHaveBeenCalled();
      expect(createMediaBundle).toHaveBeenCalledTimes(1);
      expect(streamMediaBundle).not.toHaveBeenCalled();
      expect(click).toHaveBeenCalledTimes(1);
      expect(click.mock.instances[0].download).toBe('2024-01-01 00:00 - match.zip');
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    } finally {
      if (userAgent) Object.defineProperty(navigator, 'userAgent', userAgent);
      else Reflect.deleteProperty(navigator, 'userAgent');
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it.each(['success', 'cancel', 'write error'])('handles direct-to-file export: %s', async (outcome) => {
    const destination = { close: jest.fn(async () => {}), abort: jest.fn(async () => {}) };
    const picker = jest.fn(async () => ({ createWritable: async () => destination, getFile: async () => new File(['saved'], 'saved.zip') }));
    window.showSaveFilePicker = picker;
    if (outcome === 'cancel') picker.mockRejectedValueOnce(new DOMException('User cancelled', 'AbortError'));
    streamMediaBundle.mockImplementationOnce(async (_, __, ___, onProgress) => {
      onProgress({ completedBytes: 5, totalBytes: 5, finalizing: true });
      if (outcome === 'write error') throw new Error('Disk full');
    });
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    await addMedia(container);
    const source = MediaItem.mock.calls.at(-1)[0].source;
    await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
    await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: '2024-01-01 00:00 - match.zip' }));
    expect(createMediaBundle).not.toHaveBeenCalled();
    if (outcome === 'cancel') {
      expect(streamMediaBundle).not.toHaveBeenCalled();
      expect(toaster.create).not.toHaveBeenCalled();
    } else {
      expect(streamMediaBundle).toHaveBeenCalledWith(expect.objectContaining({ matchId: 'match' }), [source], destination, expect.any(Function));
      if (outcome === 'success') {
        expect(destination.close).toHaveBeenCalledTimes(1);
        expect(destination.abort).not.toHaveBeenCalled();
        expect(toaster.create).not.toHaveBeenCalled();
      } else {
        expect(destination.abort).toHaveBeenCalledTimes(1);
        expect(destination.close).not.toHaveBeenCalled();
        expect(toaster.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', description: 'Disk full' }));
      }
    }
    expect(container.querySelector('[aria-label="Export media configuration"]').disabled).toBe(false);
  });

  it('reuses the completed streamed file without generating another archive', async () => {
    const saved = new File(['saved archive'], 'saved.zip', { type: 'application/zip' });
    const destination = { close: jest.fn(async () => {}), abort: jest.fn(async () => {}) };
    const getFile = jest.fn(async () => saved);
    window.showSaveFilePicker = jest.fn(async () => ({ createWritable: async () => destination, getFile }));
    streamMediaBundle.mockResolvedValueOnce(undefined);
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:saved');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
      /></ChakraProvider>));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(getFile).toHaveBeenCalledTimes(1);
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(streamMediaBundle).toHaveBeenCalledTimes(1);
      expect(createMediaBundle).not.toHaveBeenCalled();
      expect(window.showSaveFilePicker).toHaveBeenCalledTimes(1);
      expect(URL.createObjectURL).toHaveBeenCalledWith(saved);
      expect(click).toHaveBeenCalledTimes(1);
      await act(async () => jest.advanceTimersByTimeAsync(1000));
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it.each([
    ['picker', 'NotAllowedError'],
    ['picker', 'SecurityError'],
    ['writable', 'NotAllowedError'],
    ['writable', 'SecurityError'],
    ['writable', 'NotSupportedError'],
  ])('falls back to download when %s throws %s', async (stage, name) => {
    const denied = new DOMException('Operation denied by browser policy', name);
    const createWritable = jest.fn(async () => { throw denied; });
    window.showSaveFilePicker = jest.fn(async () => {
      if (stage === 'picker') throw denied;
      return { createWritable };
    });
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:fallback');
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
        clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
        aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
      /></ChakraProvider>));
      await addMedia(container);
      await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
      await act(async () => container.querySelector('[aria-label="Export media configuration"]').click());
      expect(createMediaBundle).toHaveBeenCalledTimes(1);
      expect(streamMediaBundle).not.toHaveBeenCalled();
      expect(click).toHaveBeenCalledTimes(1);
      expect(click.mock.instances[0].download).toBe('2024-01-01 00:00 - match.zip');
      expect(toaster.create).not.toHaveBeenCalled();
      expect(container.querySelector('[aria-label="Export media configuration"]').disabled).toBe(false);
      await act(async () => jest.advanceTimersByTimeAsync(1000));
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fallback');
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('imports at the media limit with all audio disabled without enabling the first source', async () => {
    const configuration = {
      version: 1, matchId: 'match', volume: 0.35,
      items: [{ source: { kind: 'twitch', url: 'https://www.twitch.tv/videos/123?t=90s' }, offsetSec: 20, audible: false }],
    };
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    await addMedia(container, 4);
    expect(container.querySelector('[aria-label="Add media"]').disabled).toBe(false);
    await act(async () => container.querySelector('[aria-label="Add media"]').click());
    await act(async () => jest.advanceTimersByTimeAsync(50));
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    const input = document.querySelector('[aria-label="Media or configuration files"]');
    const file = new File(['config'], 'configuration', { type: 'application/json' });
    file.text = async () => JSON.stringify(configuration);
    Object.defineProperty(input, 'files', { value: [file] });
    await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })));
    await act(async () => jest.advanceTimersByTimeAsync(50));
    expect(MediaItem.mock.calls.at(-1)[0]).toMatchObject({
      source: { kind: 'twitch', video: { id: '123', startSec: 90 } }, initialOffsetSec: 20, volume: 0,
    });
  });

  it('routes mixed file selections to import and allows retrying invalid configurations', async () => {
    const recording = new File(['media'], 'test.mp4', { type: 'video/mp4', lastModified: 123 });
    const configuration = {
      version: 1, matchId: 'match', volume: 0.5,
      items: [{ source: saveMediaSource({ kind: 'file', file: recording }), offsetSec: -3, audible: true }],
    };
    const configFile = new File(['config'], 'CONFIG.JSON');
    configFile.text = async () => JSON.stringify(configuration);
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    await act(async () => container.querySelector('[aria-label="Add media"]').click());
    await act(async () => jest.advanceTimersByTimeAsync(50));
    const input = document.querySelector('[aria-label="Media or configuration files"]');
    expect(input.accept).toContain('.json');
    const select = async (files) => {
      const input = document.querySelector('[aria-label="Media or configuration files"]');
      Object.defineProperty(input, 'files', { configurable: true, value: files });
      await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })));
      await act(async () => jest.advanceTimersByTimeAsync(50));
    };
    await select([configFile, new File(['config'], 'second.json'), recording]);
    expect(document.querySelector('[role="alert"]').textContent).toContain('one media configuration');
    expect(MediaItem).not.toHaveBeenCalled();
    const invalid = new File(['invalid'], 'invalid.json');
    invalid.text = async () => '{';
    await select([invalid]);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Media or configuration files"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Twitch VOD URL"]')).not.toBeNull();
    expect(MediaItem).not.toHaveBeenCalled();
    await select([configFile, recording]);
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('[aria-label="Recording test.mp4"]')).toBeNull();
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
    const imported = MediaItem.mock.calls.at(-1)[0];
    expect(imported.source.kind).toBe('file');
    expect(imported.source.file).toBe(recording);
    expect(imported.initialOffsetSec).toBe(-3);
    expect(imported.volume).toBe(0.5);
  });

  it('waits for missing legacy recordings then imports automatically after relinking', async () => {
    const recording = new File(['media'], 'original.mp4', { type: 'video/mp4', lastModified: 123 });
    const configuration = {
      version: 1, matchId: 'match', volume: 0.5,
      items: [{ source: saveMediaSource({ kind: 'file', file: recording }), offsetSec: -3, audible: true }],
    };
    await act(async () => root.render(<ChakraProvider value={defaultSystem}><MediaPanel
      clock={{ current: 0 }} timeMs={0} playing={false} speed={1} waiting={false}
      aligning={false} onAligningChange={() => {}} match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }} matchDurationMs={0}
    /></ChakraProvider>));
    await act(async () => container.querySelector('[aria-label="Add media"]').click());
    await act(async () => jest.advanceTimersByTimeAsync(50));
    const input = document.querySelector('[aria-label="Media or configuration files"]');
    const file = new File(['config'], 'configuration.json');
    file.text = async () => JSON.stringify(configuration);
    Object.defineProperty(input, 'files', { value: [file] });
    await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })));
    await act(async () => jest.advanceTimersByTimeAsync(50));
    expect(MediaItem).not.toHaveBeenCalled();
    const relink = document.querySelector('[aria-label="Recording original.mp4"]');
    expect(relink).not.toBeNull();
    Object.defineProperty(relink, 'files', { configurable: true, value: [new File(['wrong'], 'wrong.mp4')] });
    await act(async () => relink.dispatchEvent(new Event('change', { bubbles: true })));
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(MediaItem).not.toHaveBeenCalled();
    Object.defineProperty(relink, 'files', { configurable: true, value: [recording] });
    await act(async () => relink.dispatchEvent(new Event('change', { bubbles: true })));
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(MediaItem.mock.calls.at(-1)[0].source.file).toBe(recording);
    expect(MediaItem.mock.calls.at(-1)[0].initialOffsetSec).toBe(-3);
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
  });

  it('restores imported offsets instead of storage or automatic alignment and reports edits', async () => {
    localStorage.setItem('imported-offset', '99');
    const onOffsetChange = jest.fn();
    const fallback = jest.fn(() => 88);
    let controls;
    const Offset = () => {
      controls = useMediaOffset('imported-offset', { initialOffsetSec: -12.34, onOffsetChange });
      return null;
    };
    try {
      await act(async () => root.render(<Offset />));
      expect(controls.offset).toBe(-12.34);
      await act(async () => controls.restoreOrApply(fallback));
      expect(fallback).not.toHaveBeenCalled();
      expect(controls.offset).toBe(-12.34);
      await act(async () => controls.onOffsetInput({ value: '5.67', valueAsNumber: 5.67 }));
      expect(onOffsetChange).toHaveBeenLastCalledWith(5.67);
      expect(localStorage.getItem('imported-offset')).toBe('5.67');
    } finally {
      localStorage.removeItem('imported-offset');
    }
  });

  it('reorders media with drag and keyboard without changing the audible source', async () => {
    MediaItem.mockImplementation(({ dragHandleProps, volume }) => (
      <button {...dragHandleProps} data-volume={volume}>Media</button>
    ));
    try {
      await act(async () => root.render(
        <ChakraProvider value={defaultSystem}>
          <MediaPanel
            clock={{ current: 0 }} timeMs={0} playing={false} speed={1}
            waiting={false} aligning={false} onAligningChange={() => {}}
            match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }}
            matchDurationMs={0}
          />
        </ChakraProvider>,
      ));
      await addMedia(container, 3);
      const handles = Array.from(container.querySelectorAll('[draggable="true"]'));
      expect(handles).toHaveLength(3);
      const dataTransfer = { effectAllowed: '', setData: jest.fn() };
      const dragStart = new Event('dragstart', { bubbles: true });
      Object.defineProperty(dragStart, 'dataTransfer', { value: dataTransfer });
      await act(async () => {
        handles[0].dispatchEvent(dragStart);
        handles[2].parentElement.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
        handles[2].parentElement.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
      });
      expect(Array.from(container.querySelectorAll('[draggable="true"]')))
        .toEqual(handles);
      expect(handles.map((handle) => handle.parentElement.style.order))
        .toEqual(['2', '0', '1']);
      expect(handles[0].dataset.volume).toBe('1');
      await act(async () => handles[0].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
      ));
      expect(handles.map((handle) => handle.parentElement.style.order))
        .toEqual(['1', '0', '2']);
      expect(handles[0].dataset.volume).toBe('1');
    } finally {
      MediaItem.mockImplementation(() => null);
    }
  });

  it('stays open while the pointer moves from the trigger into the card', async () => {
    await act(async () => {
      root.render(
        <ChakraProvider value={defaultSystem}>
          <MediaPanel
            clock={{ current: 0 }}
            timeMs={0}
            playing={false}
            speed={1}
            waiting={false}
            aligning={false}
            onAligningChange={() => {}}
            match={{ MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } }}
            matchDurationMs={0}
          />
        </ChakraProvider>,
      );
    });
    await addMedia(container, 2);
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([1, 0]);
    const trigger = container.querySelector('[aria-label="Mute media"]');
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
    const card = document.querySelector('[data-scope="hover-card"][data-part="content"]');
    expect(card.dataset.state).toBe('open');
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
    });
    await act(async () => {
      jest.advanceTimersByTime(400);
      card.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(card.dataset.state).toBe('open');
    const sourceTrigger = document.querySelector('[aria-label="Audio source"]');
    await act(async () => {
      sourceTrigger.click();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
    expect(sourceTrigger.getAttribute('aria-expanded')).toBe('true');
    const secondSource = card.querySelector('[role="option"][data-value="1"]');
    expect(secondSource).not.toBeNull();
    await act(async () => {
      secondSource.click();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
    expect(Array.from(card.querySelector('select').selectedOptions, (option) => option.value)).toEqual(['0', '1']);
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([1, 1]);
    await act(async () => trigger.click());
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([0, 0]);
    await act(async () => trigger.click());
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([1, 1]);
    expect(sourceTrigger.getAttribute('aria-expanded')).toBe('true');
    const firstSource = card.querySelector('[role="option"][data-value="0"]');
    await act(async () => {
      firstSource.click();
      await jest.advanceTimersByTimeAsync(50);
    });
    expect(Array.from(card.querySelector('select').selectedOptions, (option) => option.value)).toEqual(['1']);
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([0, 1]);
    await act(async () => {
      card.querySelector('[role="option"][data-value="1"]').click();
      await jest.advanceTimersByTimeAsync(50);
    });
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([0, 0]);
    await addMedia(container);
    expect(MediaItem.mock.calls.slice(-3).map(([item]) => item.volume)).toEqual([0, 0, 0]);
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
      await jest.advanceTimersByTimeAsync(50);
      if (sourceTrigger.getAttribute('aria-expanded') !== 'true') sourceTrigger.click();
      await jest.advanceTimersByTimeAsync(50);
    });
    await act(async () => {
      card.querySelector('[role="option"][data-value="1"]').click();
      await jest.advanceTimersByTimeAsync(50);
    });
    const [firstItem] = MediaItem.mock.calls.slice(-3).map(([item]) => item);
    await act(async () => {
      firstItem.onRemove();
      await jest.advanceTimersByTimeAsync(50);
    });
    expect(MediaItem.mock.calls.slice(-2).map(([item]) => item.volume)).toEqual([1, 0]);
    expect(card.querySelector('[role="option"][data-value="1"]').getAttribute('aria-selected')).toBe('true');
    await act(async () => {
      sourceTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(card.dataset.state).toBe('open');
    await act(async () => {
      card.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(700);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
    expect(card.dataset.state).toBe('closed');

  });

  it('logs seek commands, drift, cadence, and reported seek completion', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const clock = { current: 2000 };
    const player = {
      getCurrentTime: () => 0,
      getDuration: () => 100,
      isPaused: () => false,
      isSeeking: () => false,
      play: jest.fn(),
      pause: jest.fn(),
      seek: jest.fn(),
      getRate: () => 1,
      setRate: jest.fn(),
      setVolume: jest.fn(),
    };
    let onSeeked;
    const Sync = ({ timeMs }) => {
      ({ onPlayerSeeked: onSeeked } = useMediaSync({
        player, sourceLabel: 'video.mp4', clock, timeMs, playing: true,
        speed: 1, waiting: false, aligning: false, volume: 1, offset: 0,
        onUserOffset: () => {},
      }));
      return null;
    };
    try {
      await act(async () => root.render(<Sync timeMs={2000} />));
      expect(player.seek).toHaveBeenCalledWith(2);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('video.mp4'),
        expect.objectContaining({
          trigger: 'state/time update', currentSec: 0, targetSec: 2,
          driftSec: 2, previousSeekMs: null, playerPaused: false,
        }),
      );
      await act(async () => jest.advanceTimersByTime(300));
      await act(async () => onSeeked());
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('seeked event'),
        expect.objectContaining({ programmatic: true, sinceCommandMs: 300 }),
      );
      clock.current = 3000;
      await act(async () => root.render(<Sync timeMs={3000} />));
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('drift 3.000s'),
        expect.objectContaining({ previousSeekMs: 300, targetSec: 3 }),
      );
    } finally {
      log.mockRestore();
    }
  });

  it('does not retarget an HTML media element while a seek is in progress', async () => {
    const media = document.createElement('video');
    let position = 0;
    let seeking = false;
    const seeks = jest.fn((next) => { position = next; seeking = true; });
    Object.defineProperties(media, {
      currentTime: { get: () => position, set: seeks },
      duration: { get: () => 100 },
      seeking: { get: () => seeking },
      paused: { get: () => false },
    });
    media.play = jest.fn(() => Promise.resolve());
    media.pause = jest.fn();
    const start = Date.now();
    const timing = new EventTarget();
    timing.query = () => ({ position: 10 + (Date.now() - start) / 1000, velocity: 1, acceleration: 0, timestamp: Date.now() / 1000 });
    const detach = bindFileMediaTiming(media, timing, 0, setTimingsrc);
    try {
      await act(async () => jest.advanceTimersByTimeAsync(5000));
      expect(seeks).toHaveBeenCalledTimes(1);
      seeking = false;
      await act(async () => jest.advanceTimersByTimeAsync(100));
      expect(seeks).toHaveBeenCalledTimes(2);
      await act(async () => jest.advanceTimersByTimeAsync(5000));
      expect(seeks).toHaveBeenCalledTimes(2);
      seeking = false;
      await act(async () => jest.advanceTimersByTimeAsync(100));
      expect(seeks).toHaveBeenCalledTimes(2);
    } finally {
      detach();
    }
  });

  it('shares the replay clock and updates it on playback changes and paused seeks', async () => {
    const clock = { current: 10000 };
    const props = {
      clock, timeMs: 10000, playing: false, speed: 1, waiting: false,
      aligning: false, onAligningChange: () => {},
      match: { MatchId: 'match', MatchInfo: { StartTime: '2024-01-01', UgcGameVariant: {}, MapVariant: {} } },
      matchDurationMs: 100000,
    };
    const render = (next) => root.render(
      <ChakraProvider value={defaultSystem}><MediaPanel {...next} /></ChakraProvider>,
    );
    await act(async () => render(props));
    await addMedia(container, 2);
    const items = MediaItem.mock.calls.slice(-2).map(([item]) => item);
    expect(items[0].timingObject).toBe(items[1].timingObject);
    const timing = items[0].timingObject;
    expect(timing.query()).toMatchObject({ position: 10, velocity: 0 });
    const update = jest.spyOn(timing, 'update');
    await act(async () => render({ ...props, playing: true }));
    expect(timing.query().velocity).toBe(1);
    update.mockClear();
    await act(async () => render({ ...props, playing: true, timeMs: 10010 }));
    expect(update).not.toHaveBeenCalled();
    await act(async () => render({ ...props, playing: true, speed: 2 }));
    expect(timing.query().velocity).toBe(2);
    await act(async () => render({ ...props, playing: true, waiting: true }));
    expect(timing.query().velocity).toBe(0);
    clock.current = 12000;
    await act(async () => render({ ...props, timeMs: 12000 }));
    expect(timing.query()).toMatchObject({ position: 12, velocity: 0 });
    update.mockRestore();
  });

  it('applies offsets and media boundaries while paused and detaches cleanly', () => {
    const media = document.createElement('video');
    let position = 0;
    let replayPosition = 10;
    const seeks = jest.fn((next) => { position = next; });
    Object.defineProperties(media, {
      currentTime: { get: () => position, set: seeks },
      duration: { get: () => 100 },
      seeking: { get: () => false },
      paused: { get: () => true },
    });
    media.pause = jest.fn();
    const timing = new EventTarget();
    timing.query = () => ({ position: replayPosition, velocity: 0, acceleration: 0, timestamp: 0 });
    const detach = bindFileMediaTiming(media, timing, 5, setTimingsrc);
    expect(position).toBe(15);
    replayPosition = 98;
    timing.dispatchEvent(new Event('change'));
    expect(position).toBe(100);
    replayPosition = -10;
    timing.dispatchEvent(new Event('change'));
    expect(position).toBe(0);
    detach();
    seeks.mockClear();
    replayPosition = 20;
    timing.dispatchEvent(new Event('change'));
    expect(seeks).not.toHaveBeenCalled();
  });

  it('detaches during manual alignment and uses the user scrub as the offset', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const frame = jest.spyOn(mediaItemFrame, 'MediaItemFrame');
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    const pause = HTMLMediaElement.prototype.pause;
    URL.createObjectURL = jest.fn(() => 'blob:test');
    URL.revokeObjectURL = jest.fn();
    HTMLMediaElement.prototype.pause = jest.fn();
    const storageKey = 'halo-query:media-offset:match:clip.mp4:4:1';
    const saved = localStorage.getItem(storageKey);
    localStorage.setItem(storageKey, '0');
    const file = new File(['data'], 'clip.mp4', { type: 'video/mp4', lastModified: 1 });
    const timing = new EventTarget();
    timing.query = () => ({ position: 10, velocity: 0, acceleration: 0, timestamp: 0 });
    const props = {
      file, timingObject: timing, matchId: 'match', matchStartMs: 0,
      matchDurationMs: 100000, onRemove: () => {}, clock: { current: 10000 },
      timeMs: 10000, playing: false, speed: 1, waiting: false, aligning: false,
      volume: 1,
    };
    const render = (next) => root.render(
      <ChakraProvider value={defaultSystem}><FileMediaItem {...next} /></ChakraProvider>,
    );
    try {
      await act(async () => render(props));
      const video = container.querySelector('video');
      Object.defineProperty(video, 'duration', { value: 100 });
      await act(async () => video.dispatchEvent(new Event('loadedmetadata', { bubbles: true })));
      await act(async () => render({ ...props, aligning: true }));
      await act(async () => {
        video.currentTime = 20;
        video.dispatchEvent(new Event('seeking', { bubbles: true }));
        video.dispatchEvent(new Event('seeked', { bubbles: true }));
      });
      await act(async () => {
        container.querySelector('button[aria-label^="Options for"]').click();
      });
      expect(Number(document.querySelector('input').value)).toBe(10);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('clip.mp4'),
        expect.objectContaining({ targetSec: 20, replaySec: 10, aligning: true }),
      );
      const input = document.querySelector('input');
      await act(async () => {
        frame.mock.calls.at(-1)[0].onOffsetInput({ value: '12', valueAsNumber: 12 });
      });
      expect(Number(input.value)).toBe(12);
      expect(video.currentTime).toBe(22);
      await act(async () => {
        video.dispatchEvent(new Event('seeking', { bubbles: true }));
        video.dispatchEvent(new Event('seeked', { bubbles: true }));
      });
      expect(Number(input.value)).toBe(12);
      await act(async () => {
        frame.mock.calls.at(-1)[0].onOffsetInput({ value: '13', valueAsNumber: 13 });
        frame.mock.calls.at(-1)[0].onOffsetInput({ value: '14', valueAsNumber: 14 });
      });
      expect(video.currentTime).toBe(24);
      await act(async () => {
        video.dispatchEvent(new Event('seeking', { bubbles: true }));
        video.dispatchEvent(new Event('seeked', { bubbles: true }));
      });
      expect(Number(input.value)).toBe(14);
      await act(async () => {
        frame.mock.calls.at(-1)[0].onOffsetInput({ value: '200', valueAsNumber: 200 });
      });
      expect(video.currentTime).toBe(100);
      await act(async () => {
        video.dispatchEvent(new Event('seeking', { bubbles: true }));
        video.dispatchEvent(new Event('seeked', { bubbles: true }));
        video.dispatchEvent(new Event('timeupdate', { bubbles: true }));
      });
      expect(Number(input.value)).toBe(200);
      await act(async () => {
        video.currentTime = 22;
        video.dispatchEvent(new Event('seeking', { bubbles: true }));
        video.dispatchEvent(new Event('seeked', { bubbles: true }));
      });
      expect(Number(input.value)).toBe(12);
      await act(async () => render(props));
      expect(video.currentTime).toBe(22);
    } finally {
      await act(async () => root.render(null));
      if (saved === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, saved);
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      HTMLMediaElement.prototype.pause = pause;
      frame.mockRestore();
      log.mockRestore();
    }
  });
});