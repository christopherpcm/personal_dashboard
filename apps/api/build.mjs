// esbuild bundle for the runtime image (plan.md §13): one self-contained
// ESM file; migrations + web dist are copied alongside by the Dockerfile.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});

console.log('[build] apps/api bundled -> dist/index.js');
