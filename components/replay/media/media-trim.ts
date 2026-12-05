import { matchMediaRange } from './media-timing';
import {
  type MediaConfiguration,
  saveMediaSource,
} from './media-configuration';
import type { MediaSource } from './media-source-picker';

export interface TrimmedMedia {
  file: File;
  offsetSec: number;
}

export class LosslessTrimUnavailable extends Error {}

export async function trimMediaFile(
  file: File,
  offsetSec: number,
  matchDurationMs: number,
  target: import('mediabunny').Target,
  finish: () => Promise<File>,
  onProgress?: (progress: number) => void,
  copyMode: 'forced' | 'preferred' = 'forced',
): Promise<TrimmedMedia | undefined> {
  const {
    ALL_FORMATS,
    BlobSource,
    Input,
    Output,
    Conversion,
    Mp4OutputFormat,
    MovOutputFormat,
    WebMOutputFormat,
    Mp3OutputFormat,
    WavOutputFormat,
    OggOutputFormat,
    FlacOutputFormat,
    AdtsOutputFormat,
    EncodedPacketSink,
  } = await import('mediabunny');
  const extension = file.name.toLowerCase().split('.').pop();
  const format =
    extension === 'mp4' || extension === 'm4a'
      ? new Mp4OutputFormat()
      : extension === 'mov'
        ? new MovOutputFormat()
        : extension === 'webm'
          ? new WebMOutputFormat()
          : extension === 'mkv'
            ? new Mp4OutputFormat()
            : extension === 'mp3'
              ? new Mp3OutputFormat()
              : extension === 'wav'
                ? new WavOutputFormat()
                : extension === 'ogg' ||
                    extension === 'oga' ||
                    extension === 'opus'
                  ? new OggOutputFormat()
                  : extension === 'flac'
                    ? new FlacOutputFormat()
                    : extension === 'aac'
                      ? new AdtsOutputFormat()
                      : undefined;
  if (!format) throw new Error('Unsupported media format');
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });
  try {
    const duration = await input.computeDuration();
    const range = matchMediaRange(offsetSec, matchDurationMs, duration);
    if (!range) throw new Error('Recording does not overlap the match');
    if (range.start === 0 && range.end >= duration) return undefined;
    let start = range.start;
    if (extension === 'wav' && start > 0) {
      const audio = await input.getPrimaryAudioTrack();
      if (!audio) throw new Error('Audio track is unavailable');
      const packet = await new EncodedPacketSink(audio).getKeyPacket(start);
      if (!packet || packet.timestamp < 0 || packet.timestamp > start)
        throw new Error('Cannot determine an audio packet boundary');
      start = packet.timestamp;
    }
    const output = new Output({ format, target });
    const conversion = await Conversion.init({
      input,
      output,
      trim: { start, end: range.end },
      copy: { mode: copyMode, boundaryPolicy: 'expand', shiftTolerance: 0 },
      showWarnings: false,
    });
    if (!conversion.isValid || conversion.discardedTracks.length > 0)
      throw new LosslessTrimUnavailable(
        copyMode === 'forced'
          ? 'Lossless trimming requires transcoding'
          : 'Trimming would discard a track',
      );
    if (onProgress) conversion.onProgress = onProgress;
    try {
      await conversion.execute();
    } catch (error) {
      await output.cancel().catch(() => undefined);
      throw error;
    }
    const result = await finish();
    if (extension === 'mkv') {
      const hasVideo = (await input.getVideoTracks()).length > 0;
      return {
        file: new File(
          [result],
          file.name.replace(/\.mkv$/i, hasVideo ? '.mp4' : '.m4a'),
          {
            type: hasVideo ? 'video/mp4' : 'audio/mp4',
            lastModified: file.lastModified,
          },
        ),
        offsetSec: offsetSec - start,
      };
    }
    return { file: result, offsetSec: offsetSec - start };
  } finally {
    input.dispose();
  }
}

export async function prepareMediaForExport(
  configuration: MediaConfiguration,
  sources: MediaSource[],
  matchDurationMs: number,
  onProgress?: (completed: number, total: number) => void,
  onWarning?: (message: string) => void,
): Promise<{
  configuration: MediaConfiguration;
  sources: MediaSource[];
  dispose: () => Promise<void>;
}> {
  const preparedSources = [...sources];
  const preparedItems = configuration.items.map((item) => ({ ...item }));
  const files = sources.flatMap((source, index) =>
    source.kind === 'file' ? [{ source, index }] : [],
  );
  if (files.length === 0)
    return { configuration, sources, dispose: async () => {} };
  const cleanup: (() => Promise<void>)[] = [];
  const dispose = async () => {
    await Promise.all(cleanup.map((remove) => remove().catch(() => undefined)));
  };
  try {
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.storage?.getDirectory !== 'function'
    ) {
      onWarning?.(
        'Temporary browser storage is unavailable; recordings were exported without trimming.',
      );
      return { configuration, sources, dispose };
    }
    let root: FileSystemDirectoryHandle;
    try {
      root = await navigator.storage.getDirectory();
    } catch {
      onWarning?.(
        'Temporary browser storage is unavailable; recordings were exported without trimming.',
      );
      return { configuration, sources, dispose };
    }
    const { StreamTarget } = await import('mediabunny');
    for (const [position, { source, index }] of files.entries()) {
      const saved = preparedItems[index];
      onProgress?.(position, files.length);
      const name = `halo-query-trim-${crypto.randomUUID()}`;
      let writable: FileSystemWritableFileStream | undefined;
      let created = false;
      try {
        const handle = await root.getFileHandle(name, { create: true });
        created = true;
        writable = await handle.createWritable();
        const finish = async () => {
          const temporary = await handle.getFile();
          return new File([temporary], source.file.name, {
            type: source.file.type,
            lastModified: source.file.lastModified,
          });
        };
        let result: TrimmedMedia | undefined;
        try {
          result = await trimMediaFile(
            source.file,
            saved.offsetSec,
            matchDurationMs,
            new StreamTarget(writable),
            finish,
            (progress) => onProgress?.(position + progress, files.length),
          );
        } catch (error: unknown) {
          if (!(error instanceof LosslessTrimUnavailable)) throw error;
          await writable.abort();
          writable = await handle.createWritable();
          result = await trimMediaFile(
            source.file,
            saved.offsetSec,
            matchDurationMs,
            new StreamTarget(writable),
            finish,
            (progress) => onProgress?.(position + progress, files.length),
            'preferred',
          );
          if (result)
            onWarning?.(
              `${source.file.name}: lossless trimming was unavailable, so the recording was re-encoded.`,
            );
        }
        if (result) {
          preparedSources[index] = { kind: 'file', file: result.file };
          preparedItems[index] = {
            ...saved,
            source: saveMediaSource(preparedSources[index]),
            offsetSec: result.offsetSec,
          };
          cleanup.push(() => root.removeEntry(name));
          created = false;
        } else {
          await writable.abort().catch(() => undefined);
        }
      } catch (error: unknown) {
        await writable?.abort().catch(() => undefined);
        onWarning?.(
          `${source.file.name}: ${error instanceof Error ? error.message : 'Unable to trim recording'}. Exporting the original.`,
        );
      } finally {
        if (created) await root.removeEntry(name).catch(() => undefined);
      }
      onProgress?.(position + 1, files.length);
    }
    return {
      configuration: { ...configuration, items: preparedItems },
      sources: preparedSources,
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
