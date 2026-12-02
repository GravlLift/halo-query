import type { MediaSource } from './media-source-picker';
import { parseTwitchVideoUrl } from './twitch';

export const MAX_MEDIA_ITEMS = 4;

export interface SavedMediaItem {
  source:
    | {
        kind: 'file';
        name: string;
        size: number;
        lastModified: number;
        type: string;
      }
    | { kind: 'twitch'; url: string };
  offsetSec: number;
  audible: boolean;
}

export interface MediaConfiguration {
  version: 1;
  matchId: string;
  volume: number;
  items: SavedMediaItem[];
}

export function saveMediaSource(source: MediaSource): SavedMediaItem['source'] {
  if (source.kind === 'file') {
    const { name, size, lastModified, type } = source.file;
    return { kind: 'file', name, size, lastModified, type };
  }
  const url = new URL(`https://www.twitch.tv/videos/${source.video.id}`);
  if (source.video.startSec !== undefined)
    url.searchParams.set('t', `${source.video.startSec}s`);
  return { kind: 'twitch', url: url.toString() };
}

export function parseMediaConfiguration(
  text: string,
  matchId: string,
): MediaConfiguration {
  const data: unknown = JSON.parse(text);
  if (
    typeof data !== 'object' ||
    data === null ||
    !('version' in data) ||
    data.version !== 1 ||
    !('matchId' in data) ||
    typeof data.matchId !== 'string' ||
    !('volume' in data) ||
    typeof data.volume !== 'number' ||
    !Number.isFinite(data.volume) ||
    data.volume < 0 ||
    data.volume > 1 ||
    !('items' in data) ||
    !Array.isArray(data.items) ||
    data.items.length > MAX_MEDIA_ITEMS
  )
    throw new Error('Invalid or unsupported media configuration.');
  if (data.matchId !== matchId)
    throw new Error('This media configuration belongs to a different match.');

  const items = data.items.map((item: unknown): SavedMediaItem => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('offsetSec' in item) ||
      typeof item.offsetSec !== 'number' ||
      !Number.isFinite(item.offsetSec) ||
      !('audible' in item) ||
      typeof item.audible !== 'boolean' ||
      !('source' in item) ||
      typeof item.source !== 'object' ||
      item.source === null ||
      !('kind' in item.source)
    )
      throw new Error('Invalid media item in configuration.');
    const source = item.source;
    if (
      source.kind === 'twitch' &&
      'url' in source &&
      typeof source.url === 'string' &&
      parseTwitchVideoUrl(source.url)
    )
      return {
        source: { kind: 'twitch', url: source.url },
        offsetSec: item.offsetSec,
        audible: item.audible,
      };
    if (
      source.kind === 'file' &&
      'name' in source &&
      typeof source.name === 'string' &&
      source.name.length > 0 &&
      'size' in source &&
      typeof source.size === 'number' &&
      Number.isSafeInteger(source.size) &&
      source.size >= 0 &&
      'lastModified' in source &&
      typeof source.lastModified === 'number' &&
      Number.isSafeInteger(source.lastModified) &&
      source.lastModified >= 0 &&
      'type' in source &&
      typeof source.type === 'string'
    )
      return {
        source: {
          kind: 'file',
          name: source.name,
          size: source.size,
          lastModified: source.lastModified,
          type: source.type,
        },
        offsetSec: item.offsetSec,
        audible: item.audible,
      };
    throw new Error('Invalid media source in configuration.');
  });
  return { version: 1, matchId: data.matchId, volume: data.volume, items };
}

export function resolveMediaSources(
  configuration: MediaConfiguration,
  files: File[],
): (MediaSource | undefined)[] {
  return configuration.items.map(({ source }) => {
    if (source.kind === 'twitch') {
      const video = parseTwitchVideoUrl(source.url);
      return video ? { kind: 'twitch', video } : undefined;
    }
    const file = files.find(
      (candidate) =>
        candidate.name === source.name && candidate.size === source.size,
    );
    return file ? { kind: 'file', file } : undefined;
  });
}
