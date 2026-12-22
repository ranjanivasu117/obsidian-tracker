import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
const common = { bundle: true, minify: true, format: 'iife', target: 'es2021', jsx: 'automatic', jsxImportSource: 'preact', legalComments: 'none' };
const font = 'node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2';

const previewSeed = process.argv[2];
if (!previewSeed) {
  await build({ ...common, entryPoints: ['src/entry-live.js'], outfile: 'docs/app.js' });
  for (const f of ['index.html', 'style.css', 'icon.svg', 'manifest.webmanifest']) await copyFile(`src/${f}`, `docs/${f}`);
  await copyFile(font, 'docs/instrument-sans.woff2');
  // A content hash on each file makes browsers fetch a new release at once instead of a cached copy.
  let html = await readFile('src/index.html', 'utf8');
  for (const f of ['style.css', 'config.js', 'app.js']) {
    const hash = createHash('sha256').update(await readFile(`docs/${f}`)).digest('hex').slice(0, 10);
    html = html.replace(`"${f}"`, `"${f}?v=${hash}"`);
  }
  await writeFile('docs/index.html', html);
  await writeFile('docs/.nojekyll', '');
} else {
  // node build.mjs <seed.json> <out.html>: one self-contained page with in-memory data.
  const out = await build({ ...common, entryPoints: ['src/entry-preview.js'], write: false });
  const js = out.outputFiles[0].text.replaceAll('</script', '<\\/script');
  const css = (await readFile('src/style.css', 'utf8')).replace('./instrument-sans.woff2', `data:font/woff2;base64,${(await readFile(font)).toString('base64')}`);
  const seed = JSON.stringify(JSON.parse(await readFile(previewSeed, 'utf8'))).replaceAll('<', '\\u003c');
  await writeFile(process.argv[3], `<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Obsidian tracker preview</title>
<meta name="claude:search" content="A weekly project tracker for a small team. People move between weeks, record progress per project, tag a person in charge on each next step and see their own actions. Black, navy, blue and yellow corporate layout, cards on phones, table on desktop. Design preview: edits are not saved.">
<style>${css}</style></head><body><div id="app"></div>
<script type="application/json" id="seed-data">${seed}</script><script>${js}</script></body></html>`);
}
