import type { FilmCoordinatesData } from '@gravllift/halo-helpers/film-data';
import {
  GameVariantCategory,
  type MapObjective,
} from '@gravllift/halo-infinite-maps';
import type {
  MapVariantData,
  MapVariantObjective,
} from '@gravllift/libfilmshell-wasm';
import { normalizedPoint } from './film-space';

const modes: Partial<Record<number, string>> = {
  [GameVariantCategory.MultiplayerCtf]: 'capture_the_flag',
  [GameVariantCategory.MultiplayerKingOfTheHill]: 'king_of_the_hill',
  [GameVariantCategory.MultiplayerStrongholds]: 'strongholds',
  [GameVariantCategory.MultiplayerExtraction]: 'extraction',
  [GameVariantCategory.MultiplayerOddball]: 'oddball',
};

function roleFor(
  objective: MapVariantObjective,
  mode: string,
): string | undefined {
  switch (objective.kind) {
    case 'flag_spawn':
      return 'flag_spawn';
    case 'flag_plate':
      return 'flag_delivery';
    case 'ball_stand':
      return 'oddball_spawn';
    case 'zone':
      if (mode === 'king_of_the_hill') return 'hill';
      if (mode === 'strongholds') return 'strongholds_zone';
      if (mode === 'extraction') return 'extraction_zone';
  }
  return undefined;
}

export function projectMapVariantObjectives(
  map: MapVariantData,
  coordinates: FilmCoordinatesData | null,
  category: number,
): MapObjective[] | undefined {
  const mode = modes[category];
  if (!mode || !coordinates) return undefined;
  const objectives = map.objectives.filter((objective) =>
    objective.modes.includes(mode),
  );
  if (mode === 'king_of_the_hill')
    objectives.sort(
      (first, second) => (first.order ?? Infinity) - (second.order ?? Infinity),
    );
  const result: MapObjective[] = [];
  for (const objective of objectives) {
    const role = roleFor(objective, mode);
    const point = normalizedPoint(coordinates, {
      x: objective.position.x,
      y: objective.position.y,
    });
    if (
      !role ||
      !point ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y)
    )
      continue;
    const marker: MapObjective = {
      role,
      point: objective.kind !== 'zone',
      team: objective.team ?? -1,
      ...point,
    };
    if (!marker.point && objective.shape) {
      const { area, angle } = objective.shape;
      if ('cylinder' in area)
        marker.radius =
          area.cylinder.radius / Math.abs(coordinates.scale_y) / 32768;
      else {
        const horizontal = area.box.length / 2;
        const vertical = area.box.width / 2;
        const corners: [number, number][] = [
          [horizontal, vertical],
          [horizontal, -vertical],
          [-horizontal, -vertical],
          [-horizontal, vertical],
        ];
        marker.polygon = corners.map(([forward, side]): [number, number] => {
          const corner = normalizedPoint(coordinates, {
            x:
              objective.position.x +
              forward * Math.cos(angle) -
              side * Math.sin(angle),
            y:
              objective.position.y +
              forward * Math.sin(angle) +
              side * Math.cos(angle),
          });
          return [corner?.x ?? point.x, corner?.y ?? point.y];
        });
      }
    }
    result.push(marker);
  }
  return result.length ? result : undefined;
}
