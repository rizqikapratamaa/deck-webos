#!/usr/bin/env node
// Derives every app icon from brand/mark.svg (ADR-0019): favicon.svg, favicon-32,
// apple-touch-icon-180, icon-192, icon-512 and a maskable 512 with an 80 % safe zone.
// Run `npm run icons` after changing the mark and commit the outputs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const mark = readFileSync(new URL('brand/mark.svg', root), 'utf8');
const pub = fileURLToPath(new URL('apps/web/public/', root));
mkdirSync(`${pub}icons`, { recursive: true });

const BG = '#0e1114';
const inner = mark.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

/** The mark on a background tile; `pad` is the share of the canvas left around the mark. */
const tile = (size, pad, radius) => {
  const m = size * (1 - 2 * pad);
  const o = size * pad;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<rect width="${size}" height="${size}" rx="${size * radius}" fill="${BG}"/>` +
      `<svg x="${o}" y="${o}" width="${m}" height="${m}" viewBox="0 0 64 64">${inner}</svg></svg>`,
  );
};

const png = (buf, file) => sharp(buf).png({ compressionLevel: 9 }).toFile(`${pub}icons/${file}`);

writeFileSync(`${pub}favicon.svg`, tile(64, 0.06, 0.22).toString());
await png(tile(32, 0.04, 0.2), 'favicon-32.png');
// iOS applies its own corner mask, so the touch icon is square.
await png(tile(180, 0.14, 0), 'apple-touch-icon-180.png');
await png(tile(192, 0.12, 0.22), 'icon-192.png');
await png(tile(512, 0.12, 0.22), 'icon-512.png');
// Maskable: full-bleed background, mark inside the central 80 % safe zone.
await png(tile(512, 0.2, 0), 'icon-maskable-512.png');
console.log('icons written to apps/web/public');
