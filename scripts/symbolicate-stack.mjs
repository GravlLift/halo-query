import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';

export function sourceMapLocation(asset) {
  if (/^https?:\/\//i.test(asset)) {
    const url = new URL(asset);
    if (!url.pathname.endsWith('.map')) url.pathname += '.map';
    return url.href;
  }
  return asset.endsWith('.map') ? asset : `${asset}.map`;
}

export function symbolicate(map, line, column) {
  if (
    !Number.isSafeInteger(line) ||
    line < 1 ||
    !Number.isSafeInteger(column) ||
    column < 1
  ) {
    throw new Error('Line and column must be positive integers');
  }
  const position = originalPositionFor(new TraceMap(map), {
    line,
    column: column - 1,
  });
  if (
    position.source === null ||
    position.line === null ||
    position.column === null
  ) {
    throw new Error('No original position found in the source map');
  }
  return { ...position, column: position.column + 1 };
}

async function main() {
  const [asset, line, column] = process.argv.slice(2);
  if (!asset || !line || !column) {
    throw new Error(
      'Usage: symbolicate-stack <asset.js or asset.js.map> <line> <column>',
    );
  }
  const location = sourceMapLocation(asset);
  let contents;
  if (/^https?:\/\//i.test(location)) {
    const response = await fetch(location);
    if (!response.ok)
      throw new Error(`Source map request failed: ${response.status}`);
    contents = await response.text();
  } else {
    contents = await readFile(location, 'utf8');
  }
  console.log(
    JSON.stringify(
      symbolicate(JSON.parse(contents), Number(line), Number(column)),
      null,
      2,
    ),
  );
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
