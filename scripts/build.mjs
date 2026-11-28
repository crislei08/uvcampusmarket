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
  // Supabase is plain HTTPS (fetch), so nothing needs to be kept external.
  external: ['node:*'],
  logLevel: 'info',
});
