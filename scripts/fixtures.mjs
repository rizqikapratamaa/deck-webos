#!/usr/bin/env node
// Generates the sample images used by the fake host and the E2E suite (no third-party assets).
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = fileURLToPath(new URL('../test-fixtures/images/', import.meta.url));
mkdirSync(out, { recursive: true });

const svg = (w, h, a, b, label) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 4}" fill="none" stroke="#fff" stroke-width="8"/>
  <text x="24" y="${h - 24}" font-family="sans-serif" font-size="32" fill="#fff">${label}</text></svg>`);

await sharp(svg(1600, 1000, '#1d3557', '#457b9d', 'landscape'))
  .jpeg({ quality: 80 })
  .toFile(`${out}landscape.jpg`);
await sharp(svg(800, 1200, '#2a9d8f', '#e9c46a', 'portrait'))
  .png()
  .toFile(`${out}portrait.png`);
await sharp(svg(640, 640, '#6d597a', '#e56b6f', 'square'))
  .webp({ quality: 80 })
  .toFile(`${out}square.webp`);
await sharp(svg(320, 200, '#264653', '#f4a261', 'small'))
  .gif()
  .toFile(`${out}small.gif`);
writeFileSync(
  `${out}vector.svg`,
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" rx="24" fill="#3a86ff"/><script>alert(1)</script></svg>\n',
);
// An HTML polyglot with an image extension: must never be served inline.
writeFileSync(`${out}not-really.png`, '<html><script>alert(1)</script></html>\n');
// HEIC placeholder bytes: the viewer must show "no preview, download".
writeFileSync(
  `${out}phone.heic`,
  Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(64, 7)]),
);
console.log(`fixtures written to ${out}`);
