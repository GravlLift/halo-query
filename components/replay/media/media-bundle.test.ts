/** @jest-environment node */
import {
  createMediaBundle,
  readMediaBundle,
  streamMediaBundle,
} from './media-bundle';
import {
  type MediaConfiguration,
  saveMediaSource,
} from './media-configuration';
import type { MediaSource } from './media-source-picker';
import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js';

describe('self-contained media bundles', () => {
  const recording = new File(['checksum-payload-87654321'], 'recording.mp4', {
    type: 'video/mp4',
    lastModified: 123,
  });
  const configuration: MediaConfiguration = {
    version: 1,
    matchId: 'match',
    volume: 0.5,
    items: [
      {
        source: saveMediaSource({ kind: 'file', file: recording }),
        offsetSec: 10,
        audible: true,
      },
    ],
  };
  const makeArchive = async (
    entries: { name: string; blob: Blob; level?: number }[],
  ) => {
    const writer = new ZipWriter(new BlobWriter('application/zip'), {
      useWebWorkers: false,
    });
    for (const entry of entries)
      await writer.add(entry.name, new BlobReader(entry.blob), {
        level: entry.level ?? 0,
      });
    return writer.close();
  };

  it('restores video and audio bytes and metadata without any session files, including duplicate names', async () => {
    const video = new File([new Uint8Array([0, 1, 255, 42])], 'recording.mp4', {
      type: 'video/mp4',
      lastModified: 123,
    });
    const audio = new File([new Uint8Array([8, 9, 10])], 'recording.mp4', {
      type: 'audio/mpeg',
      lastModified: 456,
    });
    const sources: MediaSource[] = [
      { kind: 'file', file: video },
      { kind: 'file', file: audio },
      { kind: 'twitch', video: { id: '123', startSec: 90 } },
    ];
    const configuration: MediaConfiguration = {
      version: 1,
      matchId: 'match',
      volume: 0.35,
      items: sources.map((source, index) => ({
        source: saveMediaSource(source),
        offsetSec: index - 3.5,
        audible: index === 1,
      })),
    };
    const progress = jest.fn();
    const bundle = await createMediaBundle(configuration, sources, progress);
    const updates = progress.mock.calls.map(([update]) => update);
    expect(updates[0].completedBytes).toBe(0);
    expect(
      updates.some((update) => update.completedBytes > 0 && !update.finalizing),
    ).toBe(true);
    expect(updates.at(-1)).toEqual({
      completedBytes: updates[0].totalBytes,
      totalBytes: updates[0].totalBytes,
      finalizing: true,
    });
    expect(
      updates.every(
        (update, index) =>
          index === 0 ||
          update.completedBytes >= updates[index - 1].completedBytes,
      ),
    ).toBe(true);
    expect(bundle.type).toBe('application/zip');
    const importProgress = jest.fn();
    const restored = await readMediaBundle(
      bundle,
      'match',
      undefined,
      importProgress,
    );
    const importUpdates = importProgress.mock.calls.map(([update]) => update);
    expect(importUpdates[0].completedBytes).toBe(0);
    expect(
      importUpdates.some(
        (update) => update.sourceName === video.name && update.totalBytes > 0,
      ),
    ).toBe(true);
    expect(
      importUpdates.every(
        (update, index) =>
          index === 0 ||
          update.completedBytes >= importUpdates[index - 1].completedBytes,
      ),
    ).toBe(true);
    expect(importUpdates.at(-1).completedBytes).toBe(
      importUpdates.at(-1).totalBytes,
    );
    expect(restored.configuration).toEqual(configuration);
    for (const [index, original] of [video, audio].entries()) {
      const source = restored.sources[index];
      if (source.kind !== 'file') throw new Error('Missing recording.');
      expect(source.file.name).toBe(original.name);
      expect(source.file.lastModified).toBe(original.lastModified);
      expect(source.file.type).toBe(original.type);
      expect(new Uint8Array(await source.file.arrayBuffer())).toEqual(
        new Uint8Array(await original.arrayBuffer()),
      );
    }
    expect(restored.sources[2]).toEqual(sources[2]);
    await expect(readMediaBundle(bundle, 'another-match')).rejects.toThrow(
      'different match',
    );
  });

  it('streams ZIP bytes before completion and leaves committing the destination to the caller', async () => {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const close = jest.fn();
    const destination = new WritableStream<Uint8Array>({
      write(chunk) {
        chunks.push(new Uint8Array(chunk));
      },
      close,
    });
    let receivedBeforeFinalizing = false;
    await streamMediaBundle(
      configuration,
      [{ kind: 'file', file: recording }],
      destination,
      (progress) => {
        if (progress.finalizing) receivedBeforeFinalizing = chunks.length > 0;
      },
    );
    expect(receivedBeforeFinalizing).toBe(true);
    expect(close).not.toHaveBeenCalled();
    await destination.close();
    expect(close).toHaveBeenCalledTimes(1);
    const restored = await readMediaBundle(new Blob(chunks), 'match');
    expect(restored.configuration).toEqual(configuration);
    const source = restored.sources[0];
    if (source.kind !== 'file') throw new Error('Missing recording.');
    expect(await source.file.text()).toBe(await recording.text());
  });

  it('releases the destination after generation fails so the caller can abort without committing', async () => {
    const close = jest.fn();
    const abort = jest.fn();
    const destination = new WritableStream<Uint8Array>({
      write() {},
      close,
      abort,
    });
    await expect(
      streamMediaBundle(
        configuration,
        [{ kind: 'twitch', video: { id: '123' } }],
        destination,
      ),
    ).rejects.toThrow('current sources');
    expect(destination.locked).toBe(false);
    await destination.abort();
    expect(abort).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  it('aborts while resolving recording slices without returning partial media', async () => {
    const archive = await createMediaBundle(configuration, [
      { kind: 'file', file: recording },
    ]);
    const controller = new AbortController();
    await expect(
      readMediaBundle(archive, 'match', controller.signal, (progress) => {
        if (progress.sourceName === recording.name) controller.abort();
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      readMediaBundle(archive, 'match', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects incomplete archives and unexpected entries', async () => {
    const manifest = {
      name: 'configuration.json',
      blob: new Blob([JSON.stringify(configuration)]),
    };
    const media = { name: 'media/0', blob: recording };
    await expect(
      readMediaBundle(await makeArchive([media]), 'match'),
    ).rejects.toThrow('configuration');
    await expect(
      readMediaBundle(await makeArchive([manifest]), 'match'),
    ).rejects.toThrow('missing or unexpected');
    await expect(
      readMediaBundle(
        await makeArchive([
          manifest,
          media,
          { name: '../unexpected', blob: new Blob(['x']) },
        ]),
        'match',
      ),
    ).rejects.toThrow('Unsafe filename');
    await expect(
      readMediaBundle(
        await makeArchive([
          manifest,
          media,
          { name: 'unexpected', blob: new Blob(['x']) },
        ]),
        'match',
      ),
    ).rejects.toThrow('missing or unexpected');
    await expect(
      readMediaBundle(
        await makeArchive([
          manifest,
          { ...media, blob: new Blob(['wrong size']) },
        ]),
        'match',
      ),
    ).rejects.toThrow('recording');
    await expect(
      readMediaBundle(new Blob(['not a zip']), 'match'),
    ).rejects.toThrow();
  });

  it('does not scan recording checksums during lazy import', async () => {
    const archive = await createMediaBundle(configuration, [
      { kind: 'file', file: recording },
    ]);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const payload = new TextEncoder().encode(await recording.text());
    const offset = bytes.findIndex((_, index) =>
      payload.every((value, position) => bytes[index + position] === value),
    );
    expect(offset).toBeGreaterThan(-1);
    bytes[offset] ^= 1;
    const restored = await readMediaBundle(new Blob([bytes]), 'match');
    const source = restored.sources[0];
    if (source.kind !== 'file') throw new Error('Missing recording.');
    const content = new Uint8Array(await source.file.arrayBuffer());
    expect(content[0]).toBe(payload[0] ^ 1);
  });

  it('still verifies the manifest checksum and rejects compressed recordings', async () => {
    const archive = await createMediaBundle(configuration, [
      { kind: 'file', file: recording },
    ]);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const payload = new TextEncoder().encode(JSON.stringify(configuration));
    const offset = bytes.findIndex((_, index) =>
      payload.every((value, position) => bytes[index + position] === value),
    );
    expect(offset).toBeGreaterThan(-1);
    bytes[offset] ^= 1;
    await expect(readMediaBundle(new Blob([bytes]), 'match')).rejects.toThrow();
    const compressed = await makeArchive([
      {
        name: 'configuration.json',
        blob: new Blob([JSON.stringify(configuration)]),
      },
      { name: 'media/0', blob: recording, level: 1 },
    ]);
    await expect(readMediaBundle(compressed, 'match')).rejects.toThrow(
      'recording',
    );
  });

  it('restores recordings larger than the old JSON size limit', async () => {
    const file = new File([new Uint8Array(2 * 1024 * 1024)], 'large.wav', {
      type: 'audio/wav',
      lastModified: 789,
    });
    const config: MediaConfiguration = {
      ...configuration,
      items: [
        {
          source: saveMediaSource({ kind: 'file', file }),
          offsetSec: 0,
          audible: false,
        },
      ],
    };
    const archive = await createMediaBundle(config, [{ kind: 'file', file }]);
    let bytesRead = 0;
    const arrayBuffer = Blob.prototype.arrayBuffer;
    const reads = jest
      .spyOn(Blob.prototype, 'arrayBuffer')
      .mockImplementation(function (this: Blob) {
        bytesRead += this.size;
        return arrayBuffer.call(this);
      });
    let restored;
    try {
      restored = await readMediaBundle(archive, 'match');
      expect(bytesRead).toBeLessThan(128 * 1024);
    } finally {
      reads.mockRestore();
    }
    const source = restored.sources[0];
    if (source.kind !== 'file') throw new Error('Missing recording.');
    expect(source.file.size).toBe(file.size);
    expect(source.file.type).toBe('audio/wav');
  });
});
