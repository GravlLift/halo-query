import type { HaloInfiniteClient } from 'halo-infinite-api';

export type MedalMetadata = Awaited<
  ReturnType<HaloInfiniteClient['getMedalsMetadataFile']>
>;

export interface MedalAssets {
  imageUrl: string;
  columns: number;
  medals: Map<string, MedalMetadata['medals'][number]>;
}

export async function loadMedalAssets(
  client: Pick<HaloInfiniteClient, 'getMedalsMetadataFile' | 'getFilmChunk'>,
  signal: AbortSignal,
): Promise<MedalAssets> {
  const metadata = await client.getMedalsMetadataFile({ signal });
  const sprite = Object.values(metadata.sprites)
    .filter((sprite) => sprite.columns > 0 && sprite.size > 0)
    .sort((first, second) => first.size - second.size)[0];
  if (!sprite) throw new Error('Medal sprite metadata is unavailable');
  const url = new URL(
    sprite.path,
    'https://gamecms-hacs.svc.halowaypoint.com/hi/Waypoint/file/',
  );
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.halowaypoint.com'))
    throw new Error('Unexpected medal sprite host');
  const bytes = await client.getFilmChunk(url.href, '', { signal });
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  return {
    imageUrl: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })),
    columns: sprite.columns,
    medals: new Map(metadata.medals.map((medal) => [medal.name.value, medal])),
  };
}
