// Regenerates PNG icons from public/icon.svg
import sharp from 'sharp'; import { readFileSync } from 'node:fs';
const p = 'apps/web/public/', svg = readFileSync(p + 'icon.svg', 'utf8');
for (const [n, s] of [['icon-192', 192], ['icon-512', 512]]) await sharp(Buffer.from(svg), { density: 300 }).resize(s).png().toFile(`${p}${n}.png`);
const square = svg.replace('rx="116"', '').replace('viewBox="0 0 512 512"', 'viewBox="-60 -60 632 632"').replace('<rect width="512" height="512"', '<rect x="-60" y="-60" width="632" height="632"');
for (const [n, s] of [['icon-maskable', 512], ['apple-icon', 180]]) await sharp(Buffer.from(square), { density: 300 }).resize(s).png().toFile(`${p}${n}.png`);
