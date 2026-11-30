// Bundles the app into ONE self-contained HTML file (dist/index.html), also copied to
// ./index.html so GitHub Pages can serve the repo root. Run: npm run build
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const r = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  minify: process.argv.includes('--minify'),
  write: false,
  target: ['es2020'],
  loader: { '.json': 'json' },
  legalComments: 'none',
});
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/ui/styles.css', 'utf8');
const html = readFileSync('src/ui/template.html', 'utf8')
  .replace('/*__CSS__*/', () => css)
  .replace('/*__JS__*/', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', html);
writeFileSync('index.html', html);
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB`);
