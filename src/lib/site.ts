import config from '../config/baby.config.json';
import memories from '../data/memories.json';
import milestonesRaw from '../data/milestones.json';
import { formatAge, formatAgeOld, chapterFor, monthKey, parseDay } from './age.mjs';

export type Photo = (typeof memories.photos)[number];
export type Milestone = {
  date: string; title: string; kind: 'first' | 'growth' | 'celebration' | string;
  note?: string; heightCm?: number; weightKg?: number;
  age: string; month: string; chapter: string;
};

export { config, memories };

export const mode: 'unlisted-link' | 'passcode' = config.privacy?.mode === 'passcode' ? 'passcode' : 'unlisted-link';
export const encrypted = mode === 'passcode' && !import.meta.env.DEV;

/** The capability token. Prefer the SHARE_TOKEN secret so it never lives in a public repo. */
export function shareToken(): string {
  const t = (process.env.SHARE_TOKEN || config.privacy?.shareToken || '').trim();
  if (t) {
    if (!/^[A-Za-z0-9_-]{16,}$/.test(t)) throw new Error('SHARE_TOKEN must be ≥16 URL-safe characters. Generate one with: npm run token');
    return t;
  }
  if (process.env.CI) throw new Error('No share token! Add a SHARE_TOKEN repository secret (npm run token) — refusing to publish the album at a guessable URL.');
  return 'local-preview';
}

const BASE = import.meta.env.BASE_URL.replace(/\/?$/, '/');
export const withBase = (p = '') => BASE + p.replace(/^\//, '');
export const galleryPath = () => withBase(`g/${shareToken()}/`);
/** Dev serves /public/media directly; production moves media under the secret token path. */
export const mediaBase = () => (import.meta.env.DEV ? withBase('media/') : withBase(`g/${shareToken()}/media/`));

export const src = (p: Photo, w: number, ext = 'webp') => `${mediaBase()}${p.id}-${w}.${ext}`;
export const srcset = (p: Photo, ext = 'webp') => p.widths.map((w) => `${src(p, w, ext)} ${w}w`).join(', ');
export const pickWidth = (p: Photo, target: number) => p.widths.find((w) => w >= target) ?? p.widths.at(-1)!;

export const photosById = new Map(memories.photos.map((p) => [p.id, p]));

export const milestones: Milestone[] = ((Array.isArray(milestonesRaw) ? milestonesRaw : (milestonesRaw as any).milestones ?? []) as any[])
  .map((m) => {
    const d = parseDay(m.date);
    return { ...m, age: formatAge(config.birthDate, d), month: monthKey(d), chapter: chapterFor(config.birthDate, d).id };
  })
  .sort((a, b) => a.date.localeCompare(b.date));

const today = new Date();
export const currentAge = formatAge(config.birthDate, today);
export const currentAgeOld = formatAgeOld(config.birthDate, today);

const fmtDate = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit' });
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const local = (iso: string) => {
  const [d, t = '12:00:00'] = iso.split('T');
  const [y, m, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  return new Date(y, m - 1, da, h, mi);
};
export const longDate = (iso: string) => fmtDate.format(local(iso));
export const timeOf = (iso: string) => fmtTime.format(local(iso));
export const shortDate = (iso: string) => fmtShort.format(local(iso));

export const pageTitle = () => (mode === 'passcode' ? 'A private family album' : `${config.childName}’s memories`);

export { monthLabel as monthLabelOf, shortMonth } from './age.mjs';
