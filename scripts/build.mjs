// Bundles the Worker into dist/index.js for the Freebuff Sites manifest.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.js'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  conditions: ['workerd', 'worker', 'browser'],
  // pg is loaded lazily by src/lib/postgres.js, only where DATABASE_URL is set,
  // so the Worker bundle keeps it as a deferred import.
  external: ['node:*', 'pg'],
  logLevel: 'info',
});
