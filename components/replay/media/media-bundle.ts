import {
  type MediaConfiguration,
  parseMediaConfiguration,
} from './media-configuration';
import type { MediaSource } from './media-source-picker';
import { parseTwitchVideoUrl } from './twitch';
import type { ZipWriter } from '@zip.js/zip.js';

const MANIFEST = 'configuration.json';
const MAX_MANIFEST_BYTES = 1024 * 1024;

export interface MediaExportProgress {
  completedBytes: number;
  totalBytes: number;
  finalizing: boolean;
}

export interface MediaImportProgress {
  completedBytes: number;
  totalBytes: number;
  sourceName: string;
}

export const isMediaBundle = (file: File) =>
  file.name.toLowerCase().endsWith('.zip') ||
  file.type === 'application/zip' ||
  file.type === 'application/x-zip-compressed';

export async function createMediaBundle(
  configuration: MediaConfiguration,
  sources: MediaSource[],
  onProgress?: (progress: MediaExportProgress) => void,
): Promise<Blob> {
  const { ZipWriter, BlobWriter } = await import('@zip.js/zip.js');
  return writeMediaBundle(
    configuration,
    sources,
    new ZipWriter(new BlobWriter('application/zip'), {
      level: 0,
      zip64: true,
      useWebWorkers: false,
    }),
    onProgress,
  );
}

export async function streamMediaBundle(
  configuration: MediaConfiguration,
  sources: MediaSource[],
  destination: WritableStream<Uint8Array>,
  onProgress?: (progress: MediaExportProgress) => void,
): Promise<void> {
  const { ZipWriter } = await import('@zip.js/zip.js');
  await writeMediaBundle(
    configuration,
    sources,
    new ZipWriter(destination, {
      level: 0,
      zip64: true,
      useWebWorkers: false,
      preventClose: true,
    }),
    onProgress,
  );
}

async function writeMediaBundle<Result>(
  configuration: MediaConfiguration,
  sources: MediaSource[],
  writer: ZipWriter<Result>,
  onProgress?: (progress: MediaExportProgress) => void,
): Promise<Result> {
  if (sources.length !== configuration.items.length)
    throw new Error('Media configuration does not match the current sources.');
  const manifest = new Blob([JSON.stringify(configuration)]);
  const totalBytes =
    manifest.size +
    sources.reduce(
      (total, source) =>
        total + (source.kind === 'file' ? source.file.size : 0),
      0,
    );
  let completedBytes = 0;
  onProgress?.({ completedBytes, totalBytes, finalizing: false });
  const { BlobReader } = await import('@zip.js/zip.js');
  try {
    await writer.add(MANIFEST, new BlobReader(manifest), {
      onprogress: (loaded) =>
        onProgress?.({
          completedBytes: completedBytes + loaded,
          totalBytes,
          finalizing: false,
        }),
    });
    completedBytes += manifest.size;
    for (const [index, source] of sources.entries()) {
      const saved = configuration.items[index].source;
      if (source.kind !== saved.kind)
        throw new Error(
          'Media configuration does not match the current sources.',
        );
      if (source.kind !== 'file' || saved.kind !== 'file') continue;
      if (source.file.name !== saved.name || source.file.size !== saved.size)
        throw new Error(
          'Media configuration does not match the current recordings.',
        );
      await writer.add(`media/${index}`, new BlobReader(source.file), {
        onprogress: (loaded) =>
          onProgress?.({
            completedBytes: completedBytes + loaded,
            totalBytes,
            finalizing: false,
          }),
      });
      completedBytes += source.file.size;
    }
    onProgress?.({ completedBytes, totalBytes, finalizing: true });
    return await writer.close();
  } catch (error) {
    await writer.close().catch(() => undefined);
    throw error;
  }
}

export async function readMediaBundle(
  file: Blob,
  matchId: string,
  signal?: AbortSignal,
  onProgress?: (progress: MediaImportProgress) => void,
): Promise<{
  configuration: MediaConfiguration;
  sources: MediaSource[];
}> {
  signal?.throwIfAborted();
  onProgress?.({ completedBytes: 0, totalBytes: 0, sourceName: MANIFEST });
  const { ZipReader, BlobReader, BlobWriter } = await import('@zip.js/zip.js');
  signal?.throwIfAborted();
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  try {
    const entries = await reader.getEntries();
    signal?.throwIfAborted();
    if (new Set(entries.map((entry) => entry.filename)).size !== entries.length)
      throw new Error('Invalid media bundle entries.');
    const manifest = entries.find((entry) => entry.filename === MANIFEST);
    if (
      !manifest ||
      manifest.directory ||
      manifest.uncompressedSize > MAX_MANIFEST_BYTES ||
      manifest.compressionMethod !== 0
    )
      throw new Error('Invalid or missing media bundle configuration.');
    const manifestBlob = await manifest.getData(new BlobWriter(), {
      checkSignature: true,
      signal,
      onprogress: (loaded) =>
        onProgress?.({
          completedBytes: loaded,
          totalBytes: 0,
          sourceName: MANIFEST,
        }),
    });
    const configuration = parseMediaConfiguration(
      await manifestBlob.text(),
      matchId,
    );
    const totalBytes =
      manifest.uncompressedSize +
      configuration.items.reduce(
        (total, { source }) =>
          total + (source.kind === 'file' ? source.size : 0),
        0,
      );
    let completedBytes = manifest.uncompressedSize;
    const expectedNames = new Set([MANIFEST]);
    configuration.items.forEach(({ source }, index) => {
      if (source.kind === 'file') expectedNames.add(`media/${index}`);
    });
    if (
      entries.length !== expectedNames.size ||
      entries.some((entry) => !expectedNames.has(entry.filename))
    )
      throw new Error(
        'Media bundle contains missing or unexpected recordings.',
      );
    const sources: MediaSource[] = [];
    for (const [index, { source }] of configuration.items.entries()) {
      signal?.throwIfAborted();
      if (source.kind === 'twitch') {
        const video = parseTwitchVideoUrl(source.url);
        if (!video) throw new Error('Invalid Twitch source in media bundle.');
        sources.push({ kind: 'twitch', video });
        continue;
      }
      const entry = entries.find(
        (candidate) => candidate.filename === `media/${index}`,
      );
      if (
        !entry ||
        entry.directory ||
        entry.uncompressedSize !== source.size ||
        entry.compressedSize !== source.size ||
        entry.uncompressedSize > file.size ||
        entry.encrypted ||
        entry.compressionMethod !== 0
      )
        throw new Error(`Invalid or missing recording: ${source.name}.`);
      await entry.getData(new BlobWriter(), {
        checkOverlappingEntryOnly: true,
        checkLocalDirectory: true,
        signal,
      });
      signal?.throwIfAborted();
      const dataOffset = entry.localDirectory?.dataOffset;
      if (
        dataOffset === undefined ||
        !Number.isSafeInteger(dataOffset) ||
        dataOffset < 0 ||
        dataOffset + source.size > file.size
      )
        throw new Error(`Invalid recording range: ${source.name}.`);
      const blob = file.slice(
        dataOffset,
        dataOffset + source.size,
        source.type,
      );
      completedBytes += source.size;
      onProgress?.({ completedBytes, totalBytes, sourceName: source.name });
      if (blob.size !== source.size)
        throw new Error(`Invalid recording size: ${source.name}.`);
      sources.push({
        kind: 'file',
        file: new File([blob], source.name, {
          type: source.type,
          lastModified: source.lastModified,
        }),
      });
    }
    signal?.throwIfAborted();
    onProgress?.({ completedBytes, totalBytes, sourceName: '' });
    return { configuration, sources };
  } finally {
    await reader.close();
  }
}
