#!/usr/bin/env node
/**
 * Runs after `astro build`:
 *  1. Moves dist/media → dist/g/<token>/media so photos are only reachable under the secret path.
 *  2. Passcode mode: AES-256-GCM encrypts the album markup and every image with a key derived
 *     from SITE_PASSCODE (PBKDF2-SHA256, 600k iterations, random salt). Without the passcode the
 *     published site contains nothing but ciphertext.
 *  3. Sanity checks: no sitemap, robots.txt present, no un-encrypted names leaking in passcode mode.
 */
import { readFile, writeFile, readdir, rename, rm, access, mkdir } from 'node:fs/promises';
import { randomBytes, pbkdf2Sync, createCipheriv } from 'node:crypto';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIST = path.join(ROOT, 'dist');
const config = JSON.parse(await readFile(path.join(ROOT, 'src/config/baby.config.json'), 'utf8'));
const exists = (p) => access(p).then(() => true, () => false);

const token = (process.env.SHARE_TOKEN || config.privacy?.shareToken || '').trim() || (process.env.CI ? null : 'local-preview');
if (!token) throw new Error('SHARE_TOKEN missing');
const galleryDir = path.join(DIST, 'g', token);
if (!(await exists(galleryDir))) throw new Error(`Expected ${galleryDir} — did astro build run?`);

// 1 ─ media under the token
const from = path.join(DIST, 'media'), to = path.join(galleryDir, 'media');
if (await exists(from)) {
  await rm(to, { recursive: true, force: true });
  await mkdir(path.dirname(to), { recursive: true });
  await rename(from, to);
}

// 2 ─ passcode encryption
if (config.privacy?.mode === 'passcode') {
  const pass = process.env.SITE_PASSCODE;
  if (!pass) throw new Error('privacy.mode is "passcode" but SITE_PASSCODE is not set (add it as a GitHub Actions secret).');
  if (pass.length < 6) console.warn('⚠︎ SITE_PASSCODE is short — anyone with the link could brute-force it offline. Prefer a 3–4 word passphrase.');
  const salt = randomBytes(16), iter = 600_000;
  const key = pbkdf2Sync(pass.normalize('NFKC'), salt, iter, 32, 'sha256');
  const seal = (buf) => {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    return Buffer.concat([iv, c.update(buf), c.final(), c.getAuthTag()]);
  };
  let n = 0;
  if (await exists(to)) for (const f of await readdir(to)) {
    if (f.endsWith('.avif')) { await rm(path.join(to, f)); continue; } // encrypted mode serves WebP only
    await writeFile(path.join(to, f), seal(await readFile(path.join(to, f)))); n++;
  }
  const htmlPath = path.join(galleryDir, 'index.html');
  let html = await readFile(htmlPath, 'utf8');
  const a = html.indexOf('<!--VAULT:START-->'), b = html.indexOf('<!--VAULT:END-->');
  if (a < 0 || b < 0) throw new Error('Vault markers not found in gallery HTML');
  const inner = html.slice(a + '<!--VAULT:START-->'.length, b);
  const sealed = seal(Buffer.from(inner, 'utf8')).toString('base64');
  html = html.slice(0, a) + `<script type="application/octet-stream" id="sealed" data-salt="${salt.toString('base64')}" data-iter="${iter}">${sealed}</script>` + html.slice(b + '<!--VAULT:END-->'.length);
  await writeFile(htmlPath, html);
  for (const needle of [config.childName, config.parentsNames].filter(Boolean)) {
    if (html.includes(needle)) console.warn(`⚠︎ "${needle}" still appears in plaintext in the gallery HTML.`);
  }
  console.log(`🔐 Passcode mode: encrypted album markup + ${n} images (PBKDF2 ${iter.toLocaleString()} × SHA-256 → AES-256-GCM).`);
} else {
  const html = await readFile(path.join(galleryDir, 'index.html'), 'utf8');
  await writeFile(path.join(galleryDir, 'index.html'), html.replace('<!--VAULT:START-->', '').replace('<!--VAULT:END-->', ''));
}

// 3 ─ sanity
for (const f of ['sitemap.xml', 'sitemap-index.xml']) await rm(path.join(DIST, f), { force: true });
if (!(await exists(path.join(DIST, 'robots.txt')))) throw new Error('robots.txt missing from build');
if (!(await exists(path.join(DIST, '.nojekyll')))) await writeFile(path.join(DIST, '.nojekyll'), '');
console.log(`✅ Album ready at ${process.env.BASE_PATH || ''}/g/${token === 'local-preview' ? token : token.slice(0, 4) + '…'}/`);
