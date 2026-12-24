jest.mock('./base-columns', () => ({
  columns: {
    'Match Id': { id: 0 },
    'Start Time': { id: 1 },
  },
}));

import {
  getInitialColumnPreset,
  getInitialCustomVisibleColumns,
  Preset,
} from './index';

it('uses URL presets as the initial column state', () => {
  expect(getInitialColumnPreset(Preset.Counterfactuals)).toBe(
    Preset.Counterfactuals,
  );
  expect(getInitialColumnPreset(1n)).toBe('Custom');
  expect(getInitialColumnPreset(undefined)).toBe(Preset.Default);
});

it('uses URL masks as the initial custom visible columns', () => {
  const visible = getInitialCustomVisibleColumns(1n);
  expect(visible).toContain('Match Id');
  expect(visible).not.toContain('Start Time');
  expect(getInitialCustomVisibleColumns(Preset.Counterfactuals)).not.toBe(
    getInitialCustomVisibleColumns(Preset.Default),
  );
});
