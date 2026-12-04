// Turns the Vite build (dist/index.html) into dist/artifact.html for publishing as a claude.ai Artifact.
// The Artifact host adds its own <!doctype>, <html>, <head> and <body>, so the page keeps only its
// title, metadata, font and asset tags plus the #root mount point. Asset paths stay relative ("assets/…").
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
const html = readFileSync(join(dist, 'index.html'), 'utf8');

const pick = (pattern) => html.match(pattern)?.[0] ?? '';
const all = (pattern) => [...html.matchAll(new RegExp(pattern, 'g'))].map((m) => m[0]);
const relative = (tag) => tag.replace(/(src|href)="\.?\//g, '$1="');

const page = [
  pick(/<title>[^<]*<\/title>/),
  pick(/<meta name="description"[^>]*>/),
  pick(/<meta name="theme-color"[^>]*>/),
  ...all(/<link rel="preconnect"[^>]*>/),
  ...all(/<link href="https:\/\/fonts\.googleapis\.com[^>]*>/),
  ...all(/<script type="module"[^>]*><\/script>/).map(relative),
  // Same-origin stylesheet, so no CORS mode
  ...all(/<link rel="stylesheet"[^>]*>/).map((tag) => relative(tag).replace(/\s+crossorigin/, '')),
  ...all(/<link rel="modulepreload"[^>]*>/).map(relative),
  '<div id="root"></div>',
]
  .filter(Boolean)
  .join('\n');

writeFileSync(join(dist, 'artifact.html'), `${page}\n`);

const assets = readdirSync(join(dist, 'assets'));
console.log(`dist/artifact.html written; publish it with these files:\n${assets.map((a) => `  assets/${a}`).join('\n')}`);
