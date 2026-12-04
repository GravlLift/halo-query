interface MapAssetReference {
  AssetId: string;
  VersionId?: string;
  Files?: { Prefix: string; FileRelativePaths: string[] };
}

interface MapVariantCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}

export async function loadMapVariantBytes(
  asset: MapAssetReference,
  fetchAsset: (
    assetId: string,
    versionId: string,
  ) => Promise<MapAssetReference>,
  fetchFile: (prefix: string, file: string) => Promise<ArrayBuffer>,
  signal?: AbortSignal,
  cacheStorage:
    | { open(name: string): Promise<MapVariantCache> }
    | undefined = globalThis.caches,
): Promise<ArrayBuffer | undefined> {
  if (!asset.VersionId) return undefined;
  signal?.throwIfAborted();
  const key = `https://halo-query.invalid/map-variants/${encodeURIComponent(asset.AssetId)}/${encodeURIComponent(asset.VersionId)}`;
  let cache: MapVariantCache | undefined;
  try {
    cache = await cacheStorage?.open('halo-query-map-variants-v1');
    const cached = await cache?.match(key);
    if (cached) {
      const bytes = await cached.arrayBuffer();
      signal?.throwIfAborted();
      return bytes;
    }
  } catch {
    signal?.throwIfAborted();
  }
  const metadata = asset.Files
    ? asset
    : await fetchAsset(asset.AssetId, asset.VersionId);
  signal?.throwIfAborted();
  if (
    metadata.AssetId !== asset.AssetId ||
    metadata.VersionId !== asset.VersionId
  )
    throw new Error('Map asset response does not match the requested version');
  const variants =
    metadata.Files?.FileRelativePaths.filter((path) =>
      path.endsWith('.mvar'),
    ) ?? [];
  const file =
    variants.find((path) => path === 'map.mvar') ??
    (variants.length === 1 ? variants[0] : undefined);
  if (!file || !metadata.Files) return undefined;
  const bytes = await fetchFile(metadata.Files.Prefix, file);
  signal?.throwIfAborted();
  if (!bytes.byteLength) return undefined;
  try {
    await cache?.put(key, new Response(bytes));
  } catch {
    signal?.throwIfAborted();
  }
  return bytes;
}
