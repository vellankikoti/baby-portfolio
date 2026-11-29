// Shared by the build script (Node) and Astro components. Pure date math, no deps.

/** Parse "YYYY-MM-DD" as a local calendar date (no timezone drift). */
export function parseDay(str) {
  const [y, m, d] = String(str).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Calendar difference between birth and date → { years, months, days, totalDays, totalMonths }. */
export function ageParts(birth, date) {
  const b = birth instanceof Date ? birth : parseDay(birth);
  const t = date instanceof Date ? new Date(date.getFullYear(), date.getMonth(), date.getDate()) : parseDay(date);
  const totalDays = Math.round((t - b) / 86400000);
  if (totalDays < 0) return { before: true, totalDays, years: 0, months: 0, days: 0, totalMonths: 0 };
  let years = t.getFullYear() - b.getFullYear();
  let months = t.getMonth() - b.getMonth();
  let days = t.getDate() - b.getDate();
  if (days < 0) {
    months -= 1;
    days += new Date(t.getFullYear(), t.getMonth(), 0).getDate(); // length of the previous month
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { before: false, totalDays, years, months, days, totalMonths: years * 12 + months };
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** "2 months, 14 days" · "1 year, 3 months" · "9 days" · "Newborn" */
export function formatAge(birth, date) {
  const a = ageParts(birth, date);
  if (a.before) {
    const wk = Math.ceil(-a.totalDays / 7);
    return `${plural(wk, 'week')} to go`;
  }
  if (a.totalDays === 0) return 'Born today';
  if (a.totalMonths === 0) return plural(a.totalDays, 'day');
  if (a.years === 0) return a.days ? `${plural(a.months, 'month')}, ${plural(a.days, 'day')}` : plural(a.months, 'month');
  return a.months ? `${plural(a.years, 'year')}, ${plural(a.months, 'month')}` : plural(a.years, 'year');
}

/** Softer lightbox form: "4 months, 1 week old" */
export function formatAgeOld(birth, date) {
  const a = ageParts(birth, date);
  if (a.before) return formatAge(birth, date);
  if (a.totalDays === 0) return 'Born today';
  if (a.totalMonths === 0) {
    const w = Math.floor(a.totalDays / 7), d = a.totalDays % 7;
    if (!w) return `${plural(d, 'day')} old`;
    return `${plural(w, 'week')}${d ? `, ${plural(d, 'day')}` : ''} old`;
  }
  if (a.years === 0) {
    const w = Math.floor(a.days / 7);
    return `${plural(a.months, 'month')}${w ? `, ${plural(w, 'week')}` : ''} old`;
  }
  return `${formatAge(birth, date)} old`;
}

export const CHAPTERS = [
  { id: 'waiting', title: 'Waiting for You', range: 'Before birth', test: (a) => a.before },
  { id: 'newborn', title: 'Newborn', range: '0–3 Months', test: (a) => a.totalMonths < 3 },
  { id: '3-6m', title: 'Discovering', range: '3–6 Months', test: (a) => a.totalMonths < 6 },
  { id: '6-12m', title: 'On the Move', range: '6–12 Months', test: (a) => a.totalMonths < 12 },
  { id: '1-2y', title: 'Little Explorer', range: '1–2 Years', test: (a) => a.totalMonths < 24 },
  { id: '2y+', title: 'Big Kid', range: '2+ Years', test: () => true },
];

export function chapterFor(birth, date) {
  const a = ageParts(birth, date);
  return CHAPTERS.find((c) => c.test(a));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
export const monthLabel = (key) => {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
};
export const shortMonth = (key) => {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[m - 1].slice(0, 3)} ’${String(y).slice(2)}`;
};
