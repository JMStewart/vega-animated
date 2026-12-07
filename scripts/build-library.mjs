import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

await execAsync('pnpm exec tsc --project tsconfig.build.json');

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  external: ['vega'],
  format: 'esm',
  outfile: 'dist/index.js',
  platform: 'browser',
  sourcemap: true,
  target: 'es2022',
});

