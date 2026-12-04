import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GameVariantCategory,
  filmPlaneBoundsFor,
  type MapObjective,
} from '@gravllift/halo-infinite-maps';
import { parseMapVariant } from '@gravllift/libfilmshell-wasm/node';
import type { MapVariantData } from '@gravllift/libfilmshell-wasm';
import { projectMapVariantObjectives } from './map-variant';
import { loadMapVariantBytes } from './map-variant-assets';

const coordinates = {
  source: 'level_box',
  scale_x: 1 / 32768,
  scale_y: 2 / 32768,
  offset_x: 10,
  offset_y: -20,
  spawn_fit: null,
};
const map: MapVariantData = {
  level: '054c5f41',
  objectives: [
    {
      kind: 'flag_spawn',
      modes: ['capture_the_flag'],
      position: { x: 9.5, y: -19.5 },
      team: 0,
      object: 0,
    },
    {
      kind: 'flag_spawn',
      modes: ['capture_the_flag'],
      position: { x: 9.25, y: -18.5 },
      team: 1,
      object: 1,
    },
    {
      kind: 'zone',
      modes: ['strongholds', 'king_of_the_hill'],
      position: { x: 9.5, y: -19 },
      team: 0,
      object: 2,
      order: 2,
      shape: { area: { box: { length: 0.4, width: 0.2 } }, angle: Math.PI / 2 },
    },
    {
      kind: 'zone',
      modes: ['king_of_the_hill'],
      position: { x: 9.5, y: -19 },
      object: 3,
      order: 1,
      shape: { area: { cylinder: { radius: 0.2 } }, angle: 0 },
    },
  ],
};

describe('map variant objectives', () => {
  it('normalizes world flag positions without a catalog map ID', () => {
    assert.deepEqual(
      projectMapVariantObjectives(
        map,
        coordinates,
        GameVariantCategory.MultiplayerCtf,
      ),
      [
        { role: 'flag_spawn', point: true, team: 0, x: 0.25, y: 0.5 },
        { role: 'flag_spawn', point: true, team: 1, x: 0.75, y: 0.75 },
      ],
    );
  });
  it('transforms rotated box corners and orders hills by their plates', () => {
    const hills = projectMapVariantObjectives(
      map,
      coordinates,
      GameVariantCategory.MultiplayerKingOfTheHill,
    );
    assert.equal(hills?.[0].radius, 0.1);
    const expected = [
      [0.6, 0.6],
      [0.6, 0.4],
      [0.4, 0.4],
      [0.4, 0.6],
    ];
    hills?.[1].polygon?.forEach((corner, index) => {
      assert.ok(Math.abs(corner[0] - expected[index][0]) < 1e-10);
      assert.ok(Math.abs(corner[1] - expected[index][1]) < 1e-10);
    });
    assert.equal(hills?.[1].polygon?.length, 4);
    assert.equal(
      projectMapVariantObjectives(
        map,
        coordinates,
        GameVariantCategory.MultiplayerStrongholds,
      )?.length,
      1,
    );
  });
  it('does not invent objectives for missing calibration, unsupported modes or empty variants', () => {
    assert.equal(projectMapVariantObjectives(map, null, 15), undefined);
    assert.equal(
      projectMapVariantObjectives(map, { ...coordinates, scale_x: 0 }, 15),
      undefined,
    );
    assert.equal(projectMapVariantObjectives(map, coordinates, -1), undefined);
    assert.equal(
      projectMapVariantObjectives({ ...map, objectives: [] }, coordinates, 15),
      undefined,
    );
  });
});

describe('versioned map variant download', () => {
  const asset = {
    AssetId: 'ranked-map',
    VersionId: 'version-1',
    Files: {
      Prefix: 'https://example.test/',
      FileRelativePaths: ['canvas.mvar', 'map.mvar'],
    },
  };
  it('caches exact versions and downloads map.mvar rather than the shared canvas', async () => {
    const responses = new Map<string, Response>();
    const cache = {
      open: async () => ({
        match: async (key: string) => responses.get(key)?.clone(),
        put: async (key: string, response: Response) => {
          responses.set(key, response);
        },
      }),
    };
    let downloads = 0;
    const fetchAsset = async () => {
      throw new Error('Metadata already supplied');
    };
    const fetchFile = async (prefix: string, file: string) => {
      assert.equal(prefix, asset.Files.Prefix);
      assert.equal(file, 'map.mvar');
      downloads++;
      return new Uint8Array([downloads]).buffer;
    };
    assert.deepEqual(
      await loadMapVariantBytes(asset, fetchAsset, fetchFile, undefined, cache),
      new Uint8Array([1]).buffer,
    );
    assert.deepEqual(
      await loadMapVariantBytes(asset, fetchAsset, fetchFile, undefined, cache),
      new Uint8Array([1]).buffer,
    );
    await loadMapVariantBytes(
      { ...asset, VersionId: 'version-2' },
      fetchAsset,
      fetchFile,
      undefined,
      cache,
    );
    assert.equal(downloads, 2);
  });
  it('fetches concrete version metadata when files are not enriched', async () => {
    const bytes = new Uint8Array([7]).buffer;
    assert.equal(
      await loadMapVariantBytes(
        { AssetId: asset.AssetId, VersionId: asset.VersionId },
        async (id, version) => {
          assert.equal(id, asset.AssetId);
          assert.equal(version, asset.VersionId);
          return asset;
        },
        async () => bytes,
        undefined,
        undefined,
      ),
      bytes,
    );
  });
  it('accepts a single level-named variant when map.mvar is absent', async () => {
    const bytes = new Uint8Array([9]).buffer;
    const studioAsset = {
      ...asset,
      Files: { ...asset.Files, FileRelativePaths: ['ctf_bazaar.mvar'] },
    };
    assert.equal(
      await loadMapVariantBytes(
        studioAsset,
        async () => studioAsset,
        async (_prefix, file) => {
          assert.equal(file, 'ctf_bazaar.mvar');
          return bytes;
        },
      ),
      bytes,
    );
  });
  it('rejects mismatched versions and propagates cancellation', async () => {
    await assert.rejects(
      loadMapVariantBytes(
        { AssetId: asset.AssetId, VersionId: asset.VersionId },
        async () => ({ ...asset, VersionId: 'wrong' }),
        async () => new ArrayBuffer(1),
      ),
      /does not match/,
    );
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(
      loadMapVariantBytes(
        asset,
        async () => asset,
        async () => new ArrayBuffer(1),
        abort.signal,
      ),
      { name: 'AbortError' },
    );
  });
  it('works without persistent storage and never requests the latest unspecified version', async () => {
    const brokenCache = {
      open: async () => {
        throw new Error('Storage unavailable');
      },
    };
    assert.equal(
      (
        await loadMapVariantBytes(
          asset,
          async () => asset,
          async () => new ArrayBuffer(1),
          undefined,
          brokenCache,
        )
      )?.byteLength,
      1,
    );
    assert.equal(
      await loadMapVariantBytes(
        { AssetId: asset.AssetId },
        async () => {
          throw new Error('Must not fetch latest');
        },
        async () => new ArrayBuffer(1),
      ),
      undefined,
    );
    assert.equal(
      await loadMapVariantBytes(
        {
          ...asset,
          Files: {
            ...asset.Files,
            FileRelativePaths: ['canvas.mvar', 'other.mvar'],
          },
        },
        async () => asset,
        async () => {
          throw new Error('Must not choose an ambiguous variant');
        },
      ),
      undefined,
    );
  });
});

describe(
  'real map variants against retired catalog references',
  {
    skip: process.env.HALO_TEST_MAP_VARIANTS !== '1',
  },
  () => {
    const cases: {
      name: string;
      asset: string;
      version: string;
      category: number;
      expected: MapObjective[];
    }[] = [
      {
        name: 'Origin CTF',
        asset: '46a8319c-2c63-46ee-9382-788906dcb049',
        version: '82e20c0a-ca3d-450a-a797-f5ed277a7dc2',
        category: GameVariantCategory.MultiplayerCtf,
        expected: [
          {
            role: 'flag_delivery',
            point: true,
            team: 0,
            x: 0.46473086169080313,
            y: 0.500819815699485,
          },
          {
            role: 'flag_delivery',
            point: true,
            team: 1,
            x: 0.5338996397344196,
            y: 0.500819815699485,
          },
          {
            role: 'flag_delivery',
            point: true,
            team: 0,
            x: 0.46473086169080313,
            y: 0.5008087886677753,
          },
          {
            role: 'flag_delivery',
            point: true,
            team: 1,
            x: 0.5338996397344196,
            y: 0.5008087886677753,
          },
          {
            role: 'flag_spawn',
            point: true,
            team: 0,
            x: 0.46473086169080313,
            y: 0.5008087886677753,
          },
          {
            role: 'flag_spawn',
            point: true,
            team: 1,
            x: 0.5338996397344196,
            y: 0.5008087886677753,
          },
        ],
      },
      {
        name: 'Bazaar CTF',
        asset: '298d5036-cd43-47b3-a4bd-31e127566593',
        version: '5546a6ec-841d-4955-be7a-5f32c3ac0428',
        category: GameVariantCategory.MultiplayerCtf,
        expected: [
          {
            role: 'flag_delivery',
            point: true,
            team: 1,
            x: 0.8246883278150541,
            y: 0.256764514967011,
          },
          {
            role: 'flag_delivery',
            point: true,
            team: 0,
            x: 0.8640338967604354,
            y: 0.25676025495544424,
          },
          {
            role: 'flag_spawn',
            point: true,
            team: 1,
            x: 0.8246883278150541,
            y: 0.256764514967011,
          },
          {
            role: 'flag_spawn',
            point: true,
            team: 0,
            x: 0.8640338967604354,
            y: 0.25676025495544424,
          },
          {
            role: 'flag_spawn',
            point: true,
            team: -1,
            x: 0.8444378524056877,
            y: 0.2584933696611973,
          },
        ],
      },
      {
        name: 'Live Fire Strongholds',
        asset: '309253f8-7a75-48ff-83e1-e7fb3db2ac47',
        version: '86a644f0-5063-40b8-b601-ce361439da72',
        category: GameVariantCategory.MultiplayerStrongholds,
        expected: [
          {
            role: 'strongholds_zone',
            point: false,
            team: 0,
            x: 0.6119346026802561,
            y: 0.7448557209695906,
            polygon: [
              [0.6498894746221786, 0.794562043627945],
              [0.6498894746221786, 0.6951493983112362],
              [0.5739797307383335, 0.6951493983112362],
              [0.5739797307383335, 0.794562043627945],
            ],
          },
          {
            role: 'strongholds_zone',
            point: false,
            team: -1,
            x: 0.47316210214260157,
            y: 0.4939720734826286,
            radius: 0.049341333524499376,
          },
          {
            role: 'strongholds_zone',
            point: false,
            team: 1,
            x: 0.22628147469037088,
            y: 0.6319580796004578,
            polygon: [
              [0.257910534641973, 0.6672385925283119],
              [0.257910534641973, 0.5966775666726037],
              [0.1946524147387687, 0.5966775666726037],
              [0.1946524147387687, 0.6672385925283119],
            ],
          },
        ],
      },
    ];
    for (const fixture of cases)
      it(fixture.name, async (context) => {
        const bytes = await loadMapVariantBytes(
          { AssetId: fixture.asset, VersionId: fixture.version },
          async (asset, version) => {
            const response = await fetch(
              `https://discovery-infiniteugc.svc.halowaypoint.com/hi/Maps/${asset}/versions/${version}`,
            );
            assert.equal(response.status, 200);
            return response.json();
          },
          async (prefix, file) => {
            const response = await fetch(`${prefix}${file}`);
            assert.equal(response.status, 200);
            return response.arrayBuffer();
          },
        );
        assert.ok(bytes);
        const decoded = await parseMapVariant(bytes);
        const bounds = filmPlaneBoundsFor(fixture.asset);
        assert.ok(bounds);
        const spanX = bounds.maxX - bounds.minX;
        const spanY = bounds.maxY - bounds.minY;
        const calibration = {
          source: 'catalog_comparison',
          scale_x: (spanY * 10) / 32768,
          scale_y: (spanX * 10) / 32768,
          offset_x: -bounds.minY * 10,
          offset_y: bounds.minX * 10,
          spawn_fit: null,
        };
        const actual = projectMapVariantObjectives(
          decoded,
          calibration,
          fixture.category,
        );
        assert.ok(actual?.length);
        const expected = fixture.expected;
        assert.ok(expected.length);
        let maximumError = 0;
        for (const marker of actual) {
          const ranked = expected
            .filter(
              (candidate) =>
                candidate.role === marker.role &&
                candidate.team === marker.team,
            )
            .map((candidate) => ({
              candidate,
              distance: Math.hypot(
                (candidate.x - marker.x) * spanX,
                (candidate.y - marker.y) * spanY,
              ),
            }))
            .sort((first, second) => first.distance - second.distance);
          const nearest = ranked[0];
          assert.ok(
            nearest,
            `Missing catalog match for ${marker.role}, team ${marker.team}`,
          );
          maximumError = Math.max(maximumError, nearest.distance);
          assert.ok(
            nearest.distance < 0.02,
            `${marker.role} team ${marker.team}: ${nearest.distance} map units`,
          );
          if (marker.polygon) {
            assert.equal(
              nearest.candidate.polygon?.length,
              marker.polygon.length,
            );
            for (const [horizontal, vertical] of marker.polygon) {
              const distances = nearest.candidate.polygon?.map(([x, y]) =>
                Math.hypot((horizontal - x) * spanX, (vertical - y) * spanY),
              );
              assert.ok(
                distances && Math.min(...distances) < 0.02,
                'Zone footprint differs from catalog',
              );
            }
          }
          if (marker.radius !== undefined) {
            assert.ok(nearest.candidate.radius !== undefined);
            assert.ok(
              Math.abs(marker.radius - nearest.candidate.radius) * spanX < 0.02,
            );
          }
        }
        for (const marker of expected)
          assert.ok(
            actual.some(
              (candidate) =>
                candidate.role === marker.role &&
                candidate.team === marker.team &&
                Math.hypot(
                  (candidate.x - marker.x) * spanX,
                  (candidate.y - marker.y) * spanY,
                ) < 0.02,
            ),
            `Missing decoded ${marker.role}, team ${marker.team}`,
          );
        context.diagnostic(
          `${actual.length} decoded / ${expected.length} catalog objectives; maximum center error ${maximumError.toFixed(6)} map units`,
        );
      });
  },
);
