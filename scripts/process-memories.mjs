#!/usr/bin/env node
/**
 * process-memories.mjs — the smart photo-dump pipeline.
 *
 *   uploads/photos/*  ──►  public/media/<hash>-<w>.{avif,webp}  +  src/data/memories.json
 *
 *  1. Reads EXIF DateTimeOriginal (→ filename date → file mtime fallback).
 *  2. Strips GPS from your source JPEGs *losslessly* (local runs; skip with --no-scrub).
 *     Generated images never carry any metadata at all.
 *  3. Calculates exact age from birthDate and buckets into Life Chapters + months.
 *  4. Scores every photo (sharpness · exposure · contrast · dynamic range · resolution)
 *     and promotes the best into highlight / spotlight tiers.
 *  5. Emits responsive AVIF + WebP sizes and a tiny LQIP placeholder.
 *
 * Unchanged photos are cached in .cache/ so re-runs take seconds.
 * Flags: --force (re-encode everything), --no-scrub, --quiet
 */
import sharp from 'sharp';
import exifr from 'exifr';
import piexif from 'piexifjs';
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, stat, mkdir, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { ageParts, formatAge, formatAgeOld, chapterFor, CHAPTERS, monthKey, monthLabel } from '../src/lib/age.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const UPLOADS = path.join(ROOT, 'uploads/photos');
const MEDIA = path.join(ROOT, 'public/media');
const CACHE = path.join(ROOT, '.cache');
const CACHE_FILE = path.join(CACHE, 'manifest.json');
const OUT_JSON = path.join(ROOT, 'src/data/memories.json');

const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');
const SCRUB = !args.has('--no-scrub') && !process.env.CI;
const QUIET = args.has('--quiet');
const log = (...m) => !QUIET && console.log(...m);

const WIDTHS = [480, 960, 1600, 2400];
const EXT = /\.(jpe?g|png|webp|avif|tiff?|heic|heif)$/i;

const readJSON = async (p, fallback) => {
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fallback; }
};
const exists = (p) => access(p).then(() => true, () => false);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

const config = await readJSON(path.join(ROOT, 'src/config/baby.config.json'), {});
const notesRaw = await readJSON(path.join(ROOT, 'src/data/photo-notes.json'), {});
const notesList = Array.isArray(notesRaw) ? notesRaw : notesRaw.notes ?? [];
const notes = new Map(notesList.map((n) => [n.file, n]));
const cache = FORCE ? {} : await readJSON(CACHE_FILE, {});
const birth = config.birthDate;
if (!birth) throw new Error('birthDate missing in src/config/baby.config.json');

await mkdir(MEDIA, { recursive: true });
await mkdir(CACHE, { recursive: true });

/* ───────────────────────── Dates ───────────────────────── */
function parseExifString(s) {
  // "2025:06:12 10:15:00" — treated as wall-clock time where the photo was taken.
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):?(\d{2})?/.exec(String(s || ''));
  return m ? { iso: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}`, source: 'exif' } : null;
}
function parseFilename(name) {
  // IMG_20250612_101500, PXL_20250612_101500123, 2025-06-12 10.15.00, WhatsApp Image 2025-06-12 at 10.15.00
  let m = /(20\d{2})(\d{2})(\d{2})[_\-\s]?(\d{2})(\d{2})(\d{2})/.exec(name);
  if (m) return { iso: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`, source: 'filename' };
  m = /(20\d{2})[\-_.](\d{2})[\-_.](\d{2})(?:\D+(\d{2})[.:\-](\d{2})[.:\-](\d{2}))?/.exec(name);
  if (m) return { iso: `${m[1]}-${m[2]}-${m[3]}T${m[4] || '12'}:${m[5] || '00'}:${m[6] || '00'}`, source: 'filename' };
  return null;
}
const isoToDate = (iso) => {
  const [d, t] = iso.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi, s] = t.split(':').map(Number);
  return new Date(y, mo - 1, da, h, mi, s);
};

/* ──────────────────── Lossless GPS scrub ──────────────────── */
async function scrubGps(file, buf) {
  if (!/\.jpe?g$/i.test(file)) return false;
  const bin = buf.toString('binary');
  let exif;
  try { exif = piexif.load(bin); } catch { return false; }
  if (!exif.GPS || !Object.keys(exif.GPS).length) return false;
  exif.GPS = {};
  const out = piexif.insert(piexif.dump(exif), bin); // DateTimeOriginal & everything else preserved
  await writeFile(file, Buffer.from(out, 'binary'));
  return true;
}

/* ──────────────────── Quality heuristics ──────────────────── */
async function analyse(input) {
  const { data, info } = await sharp(input).rotate().resize(640, 640, { fit: 'inside' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  // Laplacian variance → focus / motion blur
  let sum = 0, sumSq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
      sum += lap; sumSq += lap * lap; n++;
    }
  }
  const lapVar = sumSq / n - (sum / n) ** 2;
  // Histogram → exposure, contrast, dynamic range
  const hist = new Uint32Array(256);
  let lum = 0;
  for (const v of data) { hist[v]++; lum += v; }
  const total = data.length, mean = lum / total / 255;
  let varL = 0;
  for (let v = 0; v < 256; v++) varL += hist[v] * (v / 255 - mean) ** 2;
  const std = Math.sqrt(varL / total);
  const pct = (p) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * p) return v / 255; } return 1; };
  const range = pct(0.98) - pct(0.02);
  const clipped = (hist[0] + hist[1] + hist[254] + hist[255]) / total;
  return { lapVar, mean, std, range, clipped };
}

function score(m, megapixels) {
  const sharpness = clamp(Math.log10(m.lapVar + 1) / 2.6); // ~400 var → 1.0
  const exposure = clamp(1 - Math.max(0, Math.abs(m.mean - 0.52) - 0.1) / 0.32) * (1 - clamp(m.clipped * 4, 0, 0.5));
  const contrast = clamp(m.std / 0.2);
  const dynamicRange = clamp((m.range - 0.15) / 0.6);
  const resolution = clamp(Math.log2(1 + megapixels) / Math.log2(1 + 8));
  const total = 100 * (0.38 * sharpness + 0.22 * exposure + 0.14 * contrast + 0.14 * dynamicRange + 0.12 * resolution);
  const r = (v) => Math.round(v * 100) / 100;
  return { score: Math.round(total * 10) / 10, metrics: { sharpness: r(sharpness), exposure: r(exposure), contrast: r(contrast), dynamicRange: r(dynamicRange), resolution: r(resolution) } };
}

/* ───────────────────────── Main ───────────────────────── */
const files = (await exists(UPLOADS) ? await readdir(UPLOADS) : []).filter((f) => EXT.test(f) && !f.startsWith('.')).sort();
log(`📸 Processing ${files.length} photo(s)…  ${SCRUB ? '(GPS scrub on)' : ''}`);

const photos = [];
const keepOutputs = new Set();
let encoded = 0, scrubbed = 0, skipped = 0;

for (const file of files) {
  const abs = path.join(UPLOADS, file);
  let buf = await readFile(abs);
  if (SCRUB && (await scrubGps(abs, buf))) { scrubbed++; buf = await readFile(abs); }
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const note = notes.get(file) || {};
  if (note.hidden) continue;

  let entry = cache[hash];
  const outputsExist = entry && (await exists(path.join(MEDIA, `${hash}-${entry.widths.at(-1)}.webp`)));
  if (!entry || !outputsExist) {
    let meta;
    try { meta = await sharp(buf).metadata(); } catch (e) {
      console.warn(`  ⚠︎ Skipping ${file}: ${/heif|heic/i.test(file) ? 'HEIC needs conversion (set iPhone Camera → Formats → Most Compatible, or export as JPEG)' : e.message}`);
      skipped++; continue;
    }
    const swap = (meta.orientation || 1) >= 5;
    const width = swap ? meta.height : meta.width, height = swap ? meta.width : meta.height;
    const tags = await exifr.parse(buf, { pick: ['DateTimeOriginal', 'CreateDate'], reviveValues: false }).catch(() => null);
    const date = parseExifString(tags?.DateTimeOriginal || tags?.CreateDate) || parseFilename(file) || { iso: (await stat(abs)).mtime.toISOString().slice(0, 19), source: 'mtime' };

    const widths = WIDTHS.filter((w) => w < width).concat(width <= WIDTHS.at(-1) ? [width] : []).slice(0, 4);
    if (!widths.length) widths.push(width);
    const base = sharp(buf, { failOn: 'none' }).rotate(); // metadata is dropped by default ⇒ no GPS in outputs
    await Promise.all(widths.flatMap((w) => [
      base.clone().resize({ width: w, withoutEnlargement: true }).webp({ quality: 80, smartSubsample: true }).toFile(path.join(MEDIA, `${hash}-${w}.webp`)),
      base.clone().resize({ width: w, withoutEnlargement: true }).avif({ quality: 52, effort: 4 }).toFile(path.join(MEDIA, `${hash}-${w}.avif`)),
    ]));
    const lqipBuf = await base.clone().resize(24).blur(0.6).webp({ quality: 40 }).toBuffer();
    const { dominant } = await base.clone().resize(64).stats();
    const analysis = await analyse(buf);
    const q = score(analysis, (width * height) / 1e6);
    entry = {
      hash, width, height, widths,
      date: date.iso, dateSource: date.source,
      lqip: `data:image/webp;base64,${lqipBuf.toString('base64')}`,
      color: `#${[dominant.r, dominant.g, dominant.b].map((c) => c.toString(16).padStart(2, '0')).join('')}`,
      ...q,
    };
    cache[hash] = entry;
    encoded++;
  }
  entry.widths.forEach((w) => ['webp', 'avif'].forEach((ext) => keepOutputs.add(`${hash}-${w}.${ext}`)));

  const d = isoToDate(entry.date);
  const age = ageParts(birth, d);
  const chapter = chapterFor(birth, d);
  photos.push({
    id: hash,
    file,
    width: entry.width,
    height: entry.height,
    aspect: Math.round((entry.width / entry.height) * 1000) / 1000,
    widths: entry.widths,
    lqip: entry.lqip,
    color: entry.color,
    date: entry.date,
    dateSource: entry.dateSource,
    month: monthKey(d),
    chapter: chapter.id,
    ageDays: age.totalDays,
    age: formatAge(birth, d),
    ageOld: formatAgeOld(birth, d),
    score: entry.score,
    metrics: entry.metrics,
    featured: !!note.featured,
    ...(note.cover ? { cover: true, focus: note.focus || '' } : {}),
    caption: note.caption || '',
    story: note.story || '',
    tags: note.tags || [],
    tier: 'standard',
    spotlight: false,
  });
}

/* ─────────────── Highlight & spotlight promotion ─────────────── */
const H = { highlightRatio: 0.18, minScore: 58, bestMomentsCount: 10, ...(config.highlights || {}) };
const ranked = [...photos].sort((a, b) => b.score - a.score);
const quota = Math.max(1, Math.round(photos.length * H.highlightRatio));
const bigEnough = (p) => p.metrics.resolution >= 0.4; // ≥ ~1 MP so a 2×2 / full-bleed frame stays crisp
ranked.filter((p) => bigEnough(p) || p.featured).forEach((p, i) => { if ((i < quota && p.score >= H.minScore) || p.featured) p.tier = 'highlight'; });

// Each month's best photo earns a 2×2 bento spotlight (if it's decent), so every month has a focal point.
const byMonth = Map.groupBy(photos, (p) => p.month);
for (const list of byMonth.values()) {
  const best = [...list].sort((a, b) => (b.featured - a.featured) || b.score - a.score);
  best.filter((p) => p.tier === 'highlight').slice(0, list.length >= 7 ? 2 : 1).forEach((p) => (p.spotlight = true));
  const fallback = best.find(bigEnough);
  if (!best.some((p) => p.spotlight) && fallback && fallback.score >= H.minScore - 10 && list.length >= 3) fallback.spotlight = true;
}

photos.sort((a, b) => a.date.localeCompare(b.date));

const chapters = CHAPTERS.map((c) => {
  const list = photos.filter((p) => p.chapter === c.id);
  if (!list.length) return null;
  const cover = [...list].sort((a, b) => (b.featured - a.featured) || b.score - a.score)[0];
  return { id: c.id, title: c.title, range: c.range, count: list.length, cover: cover.id, months: [...new Set(list.map((p) => p.month))] };
}).filter(Boolean);

const months = [...byMonth.keys()].sort().map((key) => ({ key, label: monthLabel(key), count: byMonth.get(key).length }));

// Best Moments reel: top highlights, at most 2 per month for variety, displayed chronologically.
const perMonth = {};
const bestMoments = ranked
  .filter((p) => p.tier === 'highlight')
  .filter((p) => (perMonth[p.month] = (perMonth[p.month] || 0) + 1) <= 2)
  .slice(0, H.bestMomentsCount)
  .sort((a, b) => a.date.localeCompare(b.date))
  .map((p) => p.id);

// Hero: most recent of the top-scoring highlights.
const heroPool = ranked.filter((p) => p.tier === 'highlight').slice(0, Math.max(3, Math.ceil(quota / 2)));
// A photo with "cover": true in photo-notes.json is always the hero.
const pinned = photos.find((p) => p.cover);
const hero = (pinned || heroPool.find((p) => p.featured) || [...heroPool].sort((a, b) => b.date.localeCompare(a.date))[0] || ranked[0])?.id ?? null;

const out = {
  $comment: 'Generated by scripts/process-memories.mjs — do not edit by hand. Edit src/data/photo-notes.json instead.',
  generatedAt: new Date().toISOString(),
  stats: { total: photos.length, highlights: photos.filter((p) => p.tier === 'highlight').length, firstDate: photos[0]?.date ?? null, lastDate: photos.at(-1)?.date ?? null },
  hero,
  heroFocus: pinned?.focus || '',
  bestMoments,
  chapters,
  months,
  photos,
};
await writeFile(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
await writeFile(CACHE_FILE, JSON.stringify(cache));

// Remove orphaned outputs (deleted / hidden photos)
let removed = 0;
for (const f of await readdir(MEDIA)) {
  if (/^[0-9a-f]{16}-\d+\.(webp|avif)$/.test(f) && !keepOutputs.has(f)) { await rm(path.join(MEDIA, f)); removed++; }
}

log(`✅ ${photos.length} memories · ${out.stats.highlights} highlights · ${chapters.length} chapters · ${months.length} months`);
log(`   encoded ${encoded}, cached ${photos.length - encoded}, GPS-scrubbed ${scrubbed}, skipped ${skipped}, cleaned ${removed}`);
if (!QUIET && photos.length) {
  log('   top 5 by quality:');
  ranked.slice(0, 5).forEach((p) => log(`     ${p.score.toFixed(1).padStart(5)}  ${p.file}`));
  log('   bottom 3:');
  ranked.slice(-3).forEach((p) => log(`     ${p.score.toFixed(1).padStart(5)}  ${p.file}  ${JSON.stringify(p.metrics)}`));
}
