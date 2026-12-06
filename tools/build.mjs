// Bundles the browser client into dist/ with relative paths only.
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { build } from 'esbuild';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('public', 'dist', { recursive: true });
await build({ entryPoints: ['src/client/main.ts'], bundle: true, format: 'esm', target: 'es2022', minify: !process.argv.includes('--dev'), sourcemap: process.argv.includes('--dev'), outfile: 'dist/main.js', logLevel: 'warning' });
let total = 0;
for (const f of ['index.html', 'style.css', 'main.js']) total += (await stat(`dist/${f}`)).size;
console.log(`dist/ ready: ${(total / 1024).toFixed(0)} KB uncompressed`);
