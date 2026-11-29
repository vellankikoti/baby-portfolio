#!/usr/bin/env node
/**
 * Generates license-free, synthetic "demo photos" into uploads/photos/ so the template
 * builds and looks alive before you add real memories. Delete them whenever you like:
 *   rm uploads/photos/demo-*
 *
 * Each image gets a real EXIF DateTimeOriginal (plus a fake GPS tag to prove the pipeline
 * strips it). A few are intentionally blurry, dark, or low-res so you can see the
 * quality-highlighting engine at work.
 */
import sharp from 'sharp';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';

const OUT = path.resolve('uploads/photos');
await mkdir(OUT, { recursive: true });
for (const f of await readdir(OUT)) if (f.startsWith('demo-')) await unlink(path.join(OUT, f));

const { birthDate } = JSON.parse(await readFile(path.resolve('src/config/baby.config.json'), 'utf8'));
const [by, bm, bd] = birthDate.split('-').map(Number);

let seed = 20250612;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];

const PALETTES = [
  ['#FBD9C4', '#F4A988', '#E07A5F', '#FFF4EA'], // peach morning
  ['#DDE8E0', '#A9C5B4', '#6F9A84', '#F6FBF7'], // sage
  ['#D6E4F0', '#9DBAD5', '#5A7FA8', '#F4F8FC'], // sky
  ['#F7E7B4', '#F2C46D', '#D99A3E', '#FFFBEF'], // golden hour
  ['#EAD7E8', '#CDA6C9', '#9C6E9A', '#FBF5FA'], // lilac dusk
  ['#1B2238', '#3A4A75', '#E9C46A', '#0D1222'], // night light
];

const SHAPES = ['ARC', 'ORB', 'BLOCKS', 'HILLS'];

function scene(w, h, pal, kind) {
  const [a, b, c, d] = pal;
  const bokeh = Array.from({ length: 14 }, () => {
    const r = (0.03 + rnd() * 0.09) * w;
    return `<circle cx="${rnd() * w}" cy="${rnd() * h * 0.7}" r="${r}" fill="${pick([d, a, '#ffffff'])}" opacity="${0.12 + rnd() * 0.3}"/>`;
  }).join('');
  const subject = {
    ARC: `<ellipse cx="${w * 0.5}" cy="${h * 0.78}" rx="${w * 0.36}" ry="${h * 0.2}" fill="${c}" opacity=".85"/>
          <circle cx="${w * 0.5}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.17}" fill="${d}"/>
          <circle cx="${w * 0.5}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.17}" fill="url(#shine)"/>`,
    ORB: `<circle cx="${w * (0.35 + rnd() * 0.3)}" cy="${h * 0.45}" r="${Math.min(w, h) * 0.28}" fill="${c}"/>
          <circle cx="${w * 0.62}" cy="${h * 0.62}" r="${Math.min(w, h) * 0.12}" fill="${b}"/>`,
    BLOCKS: [0, 1, 2].map((i) => `<rect x="${w * (0.2 + i * 0.21)}" y="${h * (0.55 - i * 0.07)}" width="${w * 0.18}" height="${w * 0.18}" rx="${w * 0.02}" fill="${[c, b, d][i]}" transform="rotate(${(rnd() - 0.5) * 14} ${w * (0.29 + i * 0.21)} ${h * 0.6})"/>`).join(''),
    HILLS: `<path d="M0 ${h * 0.7} Q ${w * 0.3} ${h * 0.5} ${w * 0.6} ${h * 0.68} T ${w} ${h * 0.6} V ${h} H 0Z" fill="${b}"/>
            <path d="M0 ${h * 0.82} Q ${w * 0.4} ${h * 0.68} ${w} ${h * 0.8} V ${h} H 0Z" fill="${c}"/>
            <circle cx="${w * 0.74}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.09}" fill="${d}"/>`,
  }[kind];
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="${rnd() > 0.5 ? 1 : 0.3}" y2="1">
        <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/>
      </linearGradient>
      <radialGradient id="shine" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="${Math.floor(rnd() * 999)}"/><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 .09 0"/></filter>
    </defs>
    <rect width="100%" height="100%" fill="url(#bg)"/>
    ${bokeh}
    ${subject}
    <rect width="100%" height="100%" filter="url(#grain)"/>
  </svg>`);
}

const exifDate = (d) => `${d.getFullYear()}:${String(d.getMonth() + 1).padStart(2, '0')}:${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
const fileDate = (d) => exifDate(d).replace(/:/g, '').replace(' ', '_');

const birth = new Date(by, bm - 1, bd);
const span = Math.floor((Date.now() - birth) / 864e5);
const RATIOS = [[3, 2], [2, 3], [4, 5], [1, 1], [3, 2], [4, 3]];
let made = 0;

// Spread ~46 shots from a few weeks before birth to "today", denser in the newborn months.
for (let dayOffset = -24; dayOffset < span; ) {
  const d = new Date(birth);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(7 + Math.floor(rnd() * 12), Math.floor(rnd() * 60));
  const [rw, rh] = pick(RATIOS);
  const lowRes = rnd() < 0.08;
  const long = lowRes ? 720 : 2400;
  const w = rw >= rh ? long : Math.round((long * rw) / rh);
  const h = rw >= rh ? Math.round((long * rh) / rw) : long;
  const pal = dayOffset > 300 && rnd() < 0.25 ? PALETTES[5] : pick(PALETTES.slice(0, 5));

  let img = sharp(scene(w, h, pal, pick(SHAPES))).flatten({ background: '#ffffff' });
  const flaw = rnd();
  if (flaw < 0.12) img = img.blur(9); // camera shake
  else if (flaw < 0.2) img = img.modulate({ brightness: 0.32 }); // underexposed
  else if (flaw < 0.26) img = img.linear(0.35, 150); // washed-out / low contrast
  else img = img.sharpen({ sigma: 1.1 });

  const name = `demo-IMG_${fileDate(d)}.jpg`;
  await img
    .jpeg({ quality: 86, mozjpeg: true })
    .withExif({
      IFD0: { Make: 'DemoCam', Model: 'Memory One' },
      IFD2: { DateTimeOriginal: exifDate(d) },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 46/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '122/1 25/1 0/1' },
    })
    .toFile(path.join(OUT, name));
  made++;
  dayOffset += dayOffset < 90 ? 3 + Math.floor(rnd() * 6) : dayOffset < 540 ? 9 + Math.floor(rnd() * 16) : 18 + Math.floor(rnd() * 22);
}
console.log(`✨ Generated ${made} demo photos in uploads/photos/`);
