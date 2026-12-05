/** @jest-environment node */
import { BufferTarget } from 'mediabunny';
import {
  LosslessTrimUnavailable,
  prepareMediaForExport,
  trimMediaFile,
} from './media-trim';
import { spawnSync } from 'node:child_process';
import { createMediaBundle, readMediaBundle } from './media-bundle';
import {
  type MediaConfiguration,
  saveMediaSource,
} from './media-configuration';
import type { MediaSource } from './media-source-picker';

function makeWave() {
  const sampleRate = 8000;
  const samples = sampleRate * 8;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      bytes[offset + index] = value.charCodeAt(index);
  };
  writeText(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index++)
    view.setInt16(44 + index * 2, Math.floor(index / sampleRate) * 1000, true);
  return new File([bytes], 'recording.wav', {
    type: 'audio/wav',
    lastModified: 123,
  });
}

it('losslessly trims WAV media to the match and adjusts its offset', async () => {
  const original = makeWave();
  const target = new BufferTarget();
  const trimmed = await trimMediaFile(original, 2, 3000, target, async () => {
    if (!target.buffer) throw new Error('Missing output');
    return new File([target.buffer], original.name, {
      type: original.type,
      lastModified: original.lastModified,
    });
  });
  expect(trimmed?.offsetSec).toBeGreaterThanOrEqual(0);
  expect(trimmed?.file.size).toBeLessThan(original.size);
  if (!trimmed) throw new Error('Missing trimmed file');
  const { Input, ALL_FORMATS, BlobSource } = await import('mediabunny');
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(trimmed.file),
  });
  try {
    const duration = await input.computeDuration();
    expect(duration).toBeGreaterThanOrEqual(3 + trimmed.offsetSec);
    expect(duration).toBeLessThan(3 + trimmed.offsetSec + 0.2);
  } finally {
    input.dispose();
  }
  const bytes = new Uint8Array(await trimmed.file.arrayBuffer());
  const marker = bytes.findIndex(
    (_, index) =>
      String.fromCharCode(...bytes.slice(index, index + 4)) === 'data',
  );
  expect(marker).toBeGreaterThan(0);
  const view = new DataView(bytes.buffer);
  const sample = Math.floor(trimmed.offsetSec * 8000) + 10;
  expect(view.getInt16(marker + 8 + sample * 2, true)).toBe(2000);
});

const ffmpegAvailable =
  spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
(ffmpegAvailable ? it : it.skip)(
  'losslessly trims H.264/AAC without losing match-time video frames',
  async () => {
    const generated = spawnSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=128x72:rate=10:duration=8',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=8',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-g',
        '20',
        '-c:a',
        'aac',
        '-shortest',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        'pipe:1',
      ],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    expect(generated.status).toBe(0);
    const original = new File(
      [new Uint8Array(generated.stdout)],
      'recording.mp4',
      { type: 'video/mp4', lastModified: 123 },
    );
    const target = new BufferTarget();
    const trimmed = await trimMediaFile(
      original,
      3.2,
      3000,
      target,
      async () => {
        if (!target.buffer) throw new Error('Missing output');
        return new File([target.buffer], original.name, {
          type: original.type,
          lastModified: original.lastModified,
        });
      },
    );
    expect(trimmed).toBeDefined();
    if (!trimmed) throw new Error('Missing trimmed file');
    expect(trimmed.file.size).toBeLessThan(original.size);
    const probeFrame = async (file: File, time: number) =>
      spawnSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-i',
          'pipe:0',
          '-ss',
          String(time),
          '-map',
          '0:v:0',
          '-an',
          '-frames:v',
          '1',
          '-f',
          'framemd5',
          'pipe:1',
        ],
        {
          input: Buffer.from(await file.arrayBuffer()),
          maxBuffer: 8 * 1024 * 1024,
        },
      );
    const sourceFrame = await probeFrame(original, 3.2);
    const trimmedFrame = await probeFrame(trimmed.file, trimmed.offsetSec);
    expect(sourceFrame.status).toBe(0);
    expect(trimmedFrame.status).toBe(0);
    const hash = (output: Buffer) =>
      output.toString().trim().split('\n').at(-1)?.split(',').at(-1)?.trim();
    expect(hash(trimmedFrame.stdout)).toEqual(hash(sourceFrame.stdout));
    const probeAudio = async (file: File, time: number) =>
      spawnSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-i',
          'pipe:0',
          '-ss',
          String(time),
          '-t',
          '0.1',
          '-map',
          '0:a:0',
          '-f',
          's16le',
          'pipe:1',
        ],
        {
          input: Buffer.from(await file.arrayBuffer()),
          maxBuffer: 8 * 1024 * 1024,
        },
      );
    const sourceAudio = await probeAudio(original, 3.2);
    const trimmedAudio = await probeAudio(trimmed.file, trimmed.offsetSec);
    expect(sourceAudio.status).toBe(0);
    expect(trimmedAudio.status).toBe(0);
    expect(trimmedAudio.stdout.length).toBe(sourceAudio.stdout.length);
    let totalDifference = 0;
    for (let index = 0; index < sourceAudio.stdout.length; index += 2)
      totalDifference += Math.abs(
        sourceAudio.stdout.readInt16LE(index) -
          trimmedAudio.stdout.readInt16LE(index),
      );
    expect(totalDifference / (sourceAudio.stdout.length / 2)).toBeLessThan(2);
    const { Input, ALL_FORMATS, BlobSource } = await import('mediabunny');
    const input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(trimmed.file),
    });
    try {
      expect(await input.getPrimaryAudioTrack()).not.toBeNull();
    } finally {
      input.dispose();
    }
  },
);

(ffmpegAvailable ? it : it.skip)(
  'remuxes trimmed H.264/AAC MKV as MP4 while preserving frame and audio timing',
  async () => {
    const generated = spawnSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=128x72:rate=30:duration=8',
        '-f',
        'lavfi',
        '-i',
        'anoisesrc=color=white:amplitude=0.25:sample_rate=48000:duration=8:seed=123',
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-map',
        '1:a:0',
        '-map',
        '1:a:0',
        '-map',
        '1:a:0',
        '-map',
        '1:a:0',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-bf',
        '2',
        '-g',
        '60',
        '-c:a',
        'aac',
        '-shortest',
        '-f',
        'matroska',
        'pipe:1',
      ],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    expect(generated.status).toBe(0);
    const original = new File(
      [new Uint8Array(generated.stdout)],
      'recording.mkv',
      { type: 'video/x-matroska', lastModified: 123 },
    );
    const target = new BufferTarget();
    const trimmed = await trimMediaFile(
      original,
      3.2,
      3000,
      target,
      async () => {
        if (!target.buffer) throw new Error('Missing output');
        return new File([target.buffer], original.name, {
          type: original.type,
          lastModified: original.lastModified,
        });
      },
    );
    expect(trimmed).toBeDefined();
    if (!trimmed) throw new Error('Missing trimmed file');
    expect(trimmed.file.name).toBe('recording.mp4');
    expect(trimmed.file.type).toBe('video/mp4');
    expect(trimmed.file.lastModified).toBe(123);
    expect(trimmed.file.size).toBeLessThan(original.size);
    const { Input, ALL_FORMATS, BlobSource } = await import('mediabunny');
    const imported = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(trimmed.file),
    });
    try {
      expect(await imported.getVideoTracks()).toHaveLength(1);
      expect(await imported.getAudioTracks()).toHaveLength(5);
    } finally {
      imported.dispose();
    }
    const probe = async (
      file: File,
      time: number,
      stream: string,
      format: string,
    ) =>
      spawnSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-i',
          'pipe:0',
          '-ss',
          String(time),
          '-map',
          stream,
          ...(format === 'framemd5' ? ['-frames:v', '1'] : ['-t', '0.1']),
          '-f',
          format,
          'pipe:1',
        ],
        {
          input: Buffer.from(await file.arrayBuffer()),
          maxBuffer: 8 * 1024 * 1024,
        },
      );
    const hash = (output: Buffer) =>
      output.toString().trim().split('\n').at(-1)?.split(',').at(-1)?.trim();
    const sourceFrame = await probe(original, 3.2, '0:v:0', 'framemd5');
    const trimmedFrame = await probe(
      trimmed.file,
      trimmed.offsetSec,
      '0:v:0',
      'framemd5',
    );
    expect(sourceFrame.status).toBe(0);
    expect(trimmedFrame.status).toBe(0);
    expect(hash(trimmedFrame.stdout)).toEqual(hash(sourceFrame.stdout));
    const sourceAudio = await probe(original, 3.2, '0:a:0', 's16le');
    const trimmedAudio = await probe(
      trimmed.file,
      trimmed.offsetSec,
      '0:a:0',
      's16le',
    );
    expect(sourceAudio.status).toBe(0);
    expect(trimmedAudio.status).toBe(0);
    expect(trimmedAudio.stdout.length).toBe(sourceAudio.stdout.length);
    let best = { shift: 0, error: Infinity };
    for (let shift = -1500; shift <= 1500; shift++) {
      let error = 0;
      for (let sample = 1500; sample < 3300; sample += 4)
        error += Math.abs(
          sourceAudio.stdout.readInt16LE(sample * 2) -
            trimmedAudio.stdout.readInt16LE((sample + shift) * 2),
        );
      if (error < best.error) best = { shift, error };
    }
    expect(Math.abs(best.shift)).toBeLessThanOrEqual(48);
    expect(best.error / 450).toBeLessThan(2);
    const source: MediaSource = { kind: 'file', file: trimmed.file };
    const configuration: MediaConfiguration = {
      version: 1,
      matchId: 'match',
      volume: 1,
      items: [
        {
          source: saveMediaSource(source),
          offsetSec: trimmed.offsetSec,
          audible: true,
        },
      ],
    };
    const importedBundle = await readMediaBundle(
      await createMediaBundle(configuration, [source]),
      'match',
    );
    const importedSource = importedBundle.sources[0];
    if (importedSource.kind !== 'file') throw new Error('Missing recording');
    expect(importedSource.file.name).toBe('recording.mp4');
    expect(importedSource.file.type).toBe('video/mp4');
    expect(importedBundle.configuration.items[0].offsetSec).toBe(
      trimmed.offsetSec,
    );
  },
);

it('prepares trimmed recordings, preserves unsupported sources and cleans temporary files', async () => {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const root = {
    getFileHandle: async (name: string) => {
      files.set(name, new Uint8Array());
      return {
        createWritable: async () =>
          new WritableStream<{ position: number; data: Uint8Array }>({
            write(chunk) {
              const previous = files.get(name);
              if (!previous) throw new Error('Missing temporary file');
              const result = new Uint8Array(
                Math.max(previous.length, chunk.position + chunk.data.length),
              );
              result.set(previous);
              result.set(chunk.data, chunk.position);
              files.set(name, result);
            },
          }),
        getFile: async () =>
          new File([files.get(name) ?? new Uint8Array()], name),
      };
    },
    removeEntry: async (name: string) => {
      files.delete(name);
    },
  };
  const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { getDirectory: async () => root },
  });
  const original = makeWave();
  const unsupported = new File(['unknown'], 'unsupported.dat', {
    lastModified: 1,
  });
  const generatedMp3 = ffmpegAvailable
    ? spawnSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:sample_rate=48000:duration=8',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '96k',
          '-f',
          'mp3',
          'pipe:1',
        ],
        { maxBuffer: 8 * 1024 * 1024 },
      )
    : undefined;
  if (generatedMp3) expect(generatedMp3.status).toBe(0);
  const mp3: MediaSource | undefined = generatedMp3
    ? {
        kind: 'file',
        file: new File([new Uint8Array(generatedMp3.stdout)], 'recording.mp3', {
          type: 'audio/mpeg',
        }),
      }
    : undefined;
  const sources: MediaSource[] = [
    { kind: 'file', file: original },
    { kind: 'file', file: unsupported },
    { kind: 'file', file: original },
    { kind: 'twitch', video: { id: '123', startSec: 90 } },
    ...(mp3 ? [mp3] : []),
  ];
  const configuration: MediaConfiguration = {
    version: 1,
    matchId: 'match',
    volume: 0.5,
    items: sources.map((source, index) => ({
      source: saveMediaSource(source),
      offsetSec: index === 0 ? 2 : index === 2 ? 99 : index === 4 ? 2.013 : 0,
      audible: index === 0,
    })),
  };
  const warnings: string[] = [];
  try {
    const prepared = await prepareMediaForExport(
      configuration,
      sources,
      3000,
      undefined,
      (warning) => warnings.push(warning),
    );
    const trimmed = prepared.sources[0];
    if (trimmed.kind !== 'file') throw new Error('Missing recording');
    expect(trimmed.file.size).toBeLessThan(original.size);
    expect(prepared.configuration.items[0].offsetSec).toBeGreaterThanOrEqual(0);
    expect(prepared.configuration.items[0].offsetSec).toBeLessThan(0.3);
    expect(prepared.configuration.items[0].source).toEqual(
      saveMediaSource(trimmed),
    );
    expect(prepared.sources[1]).toBe(sources[1]);
    expect(prepared.sources[2]).toBe(sources[2]);
    expect(prepared.sources[3]).toBe(sources[3]);
    if (mp3) {
      expect(prepared.sources[4]).toBe(mp3);
      expect(warnings.join(' ')).toContain('recording.mp3');
      expect(prepared.configuration.items[4].offsetSec).toBe(2.013);
    }
    expect(warnings.join(' ')).toContain('unsupported.dat');
    expect(warnings.join(' ')).toContain('does not overlap');
    expect(files.size).toBe(1);
    const archive = await createMediaBundle(
      prepared.configuration,
      prepared.sources,
    );
    await prepared.dispose();
    expect(files.size).toBe(0);
    const imported = await readMediaBundle(archive, 'match');
    expect(imported.configuration).toEqual(prepared.configuration);
    expect(imported.sources[0].kind).toBe('file');
  } finally {
    if (originalStorage)
      Object.defineProperty(navigator, 'storage', originalStorage);
    else Reflect.deleteProperty(navigator, 'storage');
  }
});

it('preserves originals and reports unavailable temporary storage', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: {
      getDirectory: async () => {
        throw new Error('Denied');
      },
    },
  });
  const file = makeWave();
  const source: MediaSource = { kind: 'file', file };
  const configuration: MediaConfiguration = {
    version: 1,
    matchId: 'match',
    volume: 1,
    items: [{ source: saveMediaSource(source), offsetSec: 2, audible: true }],
  };
  const warnings: string[] = [];
  try {
    const result = await prepareMediaForExport(
      configuration,
      [source],
      3000,
      undefined,
      (warning) => warnings.push(warning),
    );
    expect(result.sources[0]).toBe(source);
    expect(result.configuration).toBe(configuration);
    expect(warnings.join(' ')).toContain('unavailable');
    await result.dispose();
  } finally {
    if (originalStorage)
      Object.defineProperty(navigator, 'storage', originalStorage);
    else Reflect.deleteProperty(navigator, 'storage');
  }
});

it('retains a negative offset when an audio recording starts after the match', async () => {
  const original = makeWave();
  const target = new BufferTarget();
  const trimmed = await trimMediaFile(original, -2, 6000, target, async () => {
    if (!target.buffer) throw new Error('Missing output');
    return new File([target.buffer], original.name, {
      type: original.type,
      lastModified: original.lastModified,
    });
  });
  expect(trimmed?.offsetSec).toBe(-2);
  if (!trimmed) throw new Error('Missing trimmed file');
  const { Input, ALL_FORMATS, BlobSource } = await import('mediabunny');
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(trimmed.file),
  });
  try {
    const duration = await input.computeDuration();
    expect(duration).toBeGreaterThanOrEqual(4);
    expect(duration).toBeLessThan(4.2);
  } finally {
    input.dispose();
  }
});

(ffmpegAvailable ? it : it.skip)(
  'reports when an MP3 cut cannot preserve its packet timing losslessly',
  async () => {
    const generated = spawnSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=8',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '96k',
        '-f',
        'mp3',
        'pipe:1',
      ],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    expect(generated.status).toBe(0);
    const file = new File([new Uint8Array(generated.stdout)], 'recording.mp3', {
      type: 'audio/mpeg',
    });
    const target = new BufferTarget();
    await expect(
      trimMediaFile(file, 2.013, 3000, target, async () => {
        if (!target.buffer) throw new Error('Missing output');
        return new File([target.buffer], file.name, { type: file.type });
      }),
    ).rejects.toBeInstanceOf(LosslessTrimUnavailable);
  },
);
