import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceMapLocation, symbolicate } from './symbolicate-stack.mjs';

test('resolves one-based browser positions against a source map', () => {
  const map = {
    version: 3,
    sources: ['src/example.tsx'],
    names: [],
    mappings: 'AAAA',
  };
  assert.deepEqual(symbolicate(map, 1, 1), {
    source: 'src/example.tsx',
    line: 1,
    column: 1,
    name: null,
  });
  assert.throws(() => symbolicate(map, 0, 1), /positive integers/);
  assert.throws(() => symbolicate(map, 2, 1), /No original position/);
});

test('preserves deployment query parameters when locating source maps', () => {
  assert.equal(
    sourceMapLocation('https://example.com/chunk.js?dpl=123'),
    'https://example.com/chunk.js.map?dpl=123',
  );
  assert.equal(sourceMapLocation('/tmp/chunk.js.map'), '/tmp/chunk.js.map');
});
