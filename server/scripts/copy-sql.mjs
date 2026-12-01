/**
 * tsc only emits JavaScript. The migration and seed runners read .sql files
 * relative to dist/db, so copy those assets after compilation.
 */
import { cp, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const assetDirs = [
  ['src/db/migrations', 'dist/db/migrations'],
  ['src/db/seeds', 'dist/db/seeds'],
];

for (const [from, to] of assetDirs) {
  const source = join(serverRoot, from);
  const destination = join(serverRoot, to);
  await mkdir(destination, { recursive: true });
  await cp(source, destination, { recursive: true });
  console.log(`Copied ${from} -> ${to}`);
}
