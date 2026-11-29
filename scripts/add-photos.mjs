#!/usr/bin/env node
/**
 * Bulk-add photos to the PRIVATE photos repo, any number at a time.
 *
 *   npm run add-photos -- ~/Desktop/ovi-photos            (folders and/or files)
 *   npm run add-photos -- ~/Desktop/ovi-photos --no-deploy
 *
 * Each photo is converted (HEIC → JPEG via macOS `sips`), rotated upright, shrunk to at most
 * 2800 px on the long edge (about 1–2 MB), stripped of GPS and every other tag except the date it
 * was taken, then committed and pushed in batches of 40. Finally the album deploy is started.
 *
 * The photos repo is cloned to ~/baby-portfolio-photos the first time (override with
 * PHOTOS_DIR=…; the repo defaults to "<this repo>-photos", override with PHOTOS_REPO=owner/name).
 */
import sharp from 'sharp';
import exifr from 'exifr';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const MAX_EDGE = 2800;
const BATCH = 40;
const PHOTO_EXT = /\.(jpe?g|png|webp|tiff?|heic|heif|avif)$/i;
const VIDEO_EXT = /\.(mov|mp4|m4v|3gp|avi)$/i;

const args = process.argv.slice(2);
const noDeploy = args.includes('--no-deploy');
const inputs = args.filter((a) => !a.startsWith('--'));
if (!inputs.length) {
  console.log('Usage: npm run add-photos -- <folder or files…> [--no-deploy]');
  process.exit(1);
}

const sh = (cmd, a, opts = {}) => execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts })?.trim() ?? '';

// ---- locate (or clone) the photos repo -------------------------------------------------------
const albumRepo = sh('git', ['-C', ROOT, 'remote', 'get-url', 'origin']).replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '');
const photosRepo = process.env.PHOTOS_REPO || `${albumRepo}-photos`;
const dir = path.resolve(process.env.PHOTOS_DIR || path.join(os.homedir(), path.basename(photosRepo)));
if (!existsSync(path.join(dir, '.git'))) {
  console.log(`Cloning ${photosRepo} into ${dir} …`);
  sh('gh', ['repo', 'clone', photosRepo, dir], { stdio: 'inherit' });
}
sh('git', ['-C', dir, 'pull', '--ff-only', '-q']);
const outDir = path.join(dir, 'photos');
await mkdir(outDir, { recursive: true });

// ---- gather files -----------------------------------------------------------------------------
async function walk(p, out) {
  const s = await stat(p);
  if (s.isDirectory()) for (const f of (await readdir(p)).sort()) { if (!f.startsWith('.')) await walk(path.join(p, f), out); }
  else out.push(p);
  return out;
}
const files = [];
for (const i of inputs) await walk(path.resolve(i.replace(/^~/, os.homedir())), files);
const videos = files.filter((f) => VIDEO_EXT.test(f));
const photos = files.filter((f) => PHOTO_EXT.test(f));

// ---- convert ------------------------------------------------------------------------------------
const tmp = await mkdtemp(path.join(os.tmpdir(), 'add-photos-'));
const pad = (n) => String(n).padStart(2, '0');
const exifDate = (d) => `${d.getFullYear()}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

const existing = new Set(await readdir(outDir));
const added = [];
let skipped = 0, failed = 0, bytesIn = 0, bytesOut = 0;

for (const [i, src] of photos.entries()) {
  const base = path.basename(src).replace(/\.[^.]+$/, '');
  try {
    let input = src;
    if (/\.(heic|heif)$/i.test(src)) {
      if (process.platform !== 'darwin') throw new Error('HEIC needs macOS (sips) — export as JPEG instead');
      input = path.join(tmp, `${base}.jpg`);
      sh('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '95', src, '--out', input]);
    }
    const buf = await readFile(input);
    const meta = await exifr.parse(src, { pick: ['DateTimeOriginal', 'CreateDate'] }).catch(() => null);
    const taken = meta?.DateTimeOriginal || meta?.CreateDate || (await stat(src)).mtime;

    const out = await sharp(buf)
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 86, mozjpeg: true })
      .withExif({ IFD0: { Software: 'add-photos' }, IFD2: { DateTimeOriginal: exifDate(new Date(taken)) } })
      .toBuffer();

    // Name: original name, de-duplicated by content so re-running is harmless.
    const hash = createHash('sha1').update(out).digest('hex').slice(0, 6);
    let name = `${base}.jpg`;
    if (existing.has(name)) {
      const same = createHash('sha1').update(await readFile(path.join(outDir, name))).digest('hex').slice(0, 6) === hash;
      if (same) { skipped++; continue; }
      name = `${base}-${hash}.jpg`;
      if (existing.has(name)) { skipped++; continue; }
    }
    await writeFile(path.join(outDir, name), out);
    existing.add(name);
    added.push(name);
    bytesIn += buf.length; bytesOut += out.length;
    process.stdout.write(`\r  ${i + 1}/${photos.length} ${name.padEnd(40).slice(0, 40)}`);
  } catch (e) {
    failed++;
    console.log(`\n  ✗ ${path.basename(src)}: ${e.message.split('\n')[0]}`);
  }
}
await rm(tmp, { recursive: true, force: true });
console.log(`\n\nAdded ${added.length} photo(s) (${(bytesIn / 1e6).toFixed(0)} MB → ${(bytesOut / 1e6).toFixed(0)} MB), ${skipped} already there, ${failed} failed.`);
if (videos.length) console.log(`Skipped ${videos.length} video(s): the album shows photos only.`);
if (!added.length) process.exit(failed ? 1 : 0);

// ---- commit + push in batches -------------------------------------------------------------------
for (let i = 0; i < added.length; i += BATCH) {
  const chunk = added.slice(i, i + BATCH);
  sh('git', ['-C', dir, 'add', '--', ...chunk.map((f) => path.join('photos', f))]);
  sh('git', ['-C', dir, 'commit', '-q', '-m', `Add ${chunk.length} photo(s)`]);
  sh('git', ['-C', dir, 'push', '-q']);
  console.log(`Pushed ${Math.min(i + BATCH, added.length)}/${added.length}`);
}

if (!noDeploy) {
  try {
    sh('gh', ['workflow', 'run', 'deploy.yml', '-R', albumRepo]);
    console.log('Album rebuild started; it is live in about a minute (first run with many photos: a few minutes).');
  } catch {
    console.log(`Pushed. Start the rebuild from https://github.com/${albumRepo}/actions (or wait for the hourly check).`);
  }
}
