import { isSealed, tryRemembered, unlock, decryptedUrl } from './vault';

type LBPhoto = {
  id: string; w: number; h: number; widths: number[]; lqip: string; color: string;
  ageOld: string; when: string; caption: string; story: string; tags: string[];
  score: number; tier: string; metrics: Record<string, number>;
};

const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

let MEDIA = '';
let ENC = false;
const mediaUrl = (id: string, w: number) => `${MEDIA}${id}-${w}.webp`;
const pick = (widths: number[], px: number) => widths.find((w) => w >= px) ?? widths[widths.length - 1];

/* ───────────────────────────── Boot ───────────────────────────── */
export async function boot() {
  const root = document.documentElement;
  MEDIA = root.dataset.media || '';
  ENC = root.dataset.enc === '1';
  if (!isSealed()) return init();

  const gate = $('[data-gate]');
  const reveal = (html: string) => {
    $('#sealed').outerHTML = html;
    gate.remove();
    init();
  };
  const remembered = await tryRemembered();
  if (remembered) return reveal(remembered);

  gate.hidden = false;
  const form = $<HTMLFormElement>('[data-gate-form]');
  const err = $('[data-gate-error]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $<HTMLButtonElement>('button[type=submit]', form);
    const data = new FormData(form);
    btn.disabled = true;
    btn.textContent = 'Opening…';
    err.textContent = '';
    try {
      reveal(await unlock(String(data.get('passcode')), data.get('remember') === 'on'));
    } catch {
      err.textContent = 'That passcode didn’t open the album. Check it and try again.';
      form.classList.remove('gate-shake');
      void form.offsetWidth;
      form.classList.add('gate-shake');
      btn.disabled = false;
      btn.textContent = 'Open album';
      $<HTMLInputElement>('input[name=passcode]', form).select();
    }
  });
}

function init() {
  const data: LBPhoto[] = JSON.parse($('#photo-data').textContent || '[]');
  const byId = new Map(data.map((p) => [p.id, p]));
  if (ENC) initEncryptedImages();
  const lb = new Lightbox(byId);
  initOpeners(lb, data);
  initFilters();
  initReel();
  initTheme();
  initChapterNav();
  initGuestbook();
  initScrubber();
}

/* ───────────────────── Encrypted image loader ───────────────────── */
function initEncryptedImages() {
  const load = async (img: HTMLImageElement) => {
    const widths = img.dataset.widths!.split(',').map(Number);
    const px = Math.max(Number(img.dataset.target) / 2, (img.clientWidth || 300) * devicePixelRatio);
    try {
      img.src = await decryptedUrl(mediaUrl(img.dataset.enc!, pick(widths, px)));
      img.onload = () => (img.style.backgroundImage = 'none');
    } catch (e) { console.warn(e); }
  };
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); load(en.target as HTMLImageElement); }
  }, { rootMargin: '900px 0px' });
  $$<HTMLImageElement>('img[data-enc]').forEach((img) => io.observe(img));
}

/* ───────────────────────────── Openers ───────────────────────────── */
function initOpeners(lb: Lightbox, data: LBPhoto[]) {
  document.addEventListener('click', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-open]');
    if (!el) return;
    const id = el.dataset.open!;
    // Navigate through what's currently visible in the timeline, in order.
    const visible = $$('#timeline .tile[data-open]').filter((t) => t.getClientRects().length).map((t) => t.dataset.open!);
    const seq = visible.includes(id) ? visible : data.map((p) => p.id);
    lb.open(seq, seq.indexOf(id), el);
  });
}

/* ───────────────────────────── Filters ───────────────────────────── */
function initFilters() {
  const timeline = $('#timeline');
  const btns = $$<HTMLButtonElement>('[data-filter-btn]');
  const search = $<HTMLInputElement>('[data-search]');
  const items = $$('#timeline [data-search]');
  const empty = $('[data-empty]');

  const apply = () => {
    const q = search.value.trim().toLowerCase();
    const terms = q.split(/\s+/).filter(Boolean);
    for (const el of items) el.classList.toggle('is-hidden', terms.length > 0 && !terms.every((t) => el.dataset.search!.includes(t)));
    let any = false;
    for (const month of $$('.month', timeline)) {
      month.classList.remove('is-hidden');
      const vis = $$('.tile, .milestone-card', month).some((el) => el.getClientRects().length);
      month.classList.toggle('is-hidden', !vis);
    }
    for (const ch of $$('.chapter', timeline)) {
      const vis = $$('.month', ch).some((m) => !m.classList.contains('is-hidden'));
      ch.classList.toggle('is-hidden', !vis);
      any ||= vis;
    }
    empty.hidden = any;
    window.dispatchEvent(new Event('timeline:change'));
  };
  const setFilter = (f: string) => {
    timeline.dataset.filter = f;
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filterBtn === f)));
    apply();
  };
  btns.forEach((b) => b.addEventListener('click', () => {
    setFilter(b.dataset.filterBtn!);
    const top = timeline.getBoundingClientRect().top + scrollY - 120;
    if (scrollY > top) scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' });
  }));
  let t = 0;
  search.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(apply, 90); });
  addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') { e.preventDefault(); search.focus(); }
  });
  setFilter('all');
}

/* ─────────────────────────── Best moments reel ─────────────────────────── */
function initReel() {
  const track = document.querySelector<HTMLElement>('[data-reel-track]');
  if (!track) return;
  $$('[data-reel]').forEach((b) => b.addEventListener('click', () => track.scrollBy({ left: Number(b.dataset.reel) * track.clientWidth * 0.8, behavior: reduced ? 'auto' : 'smooth' })));
}

/* ───────────────────────────── Theme ───────────────────────────── */
function initTheme() {
  const toggle = document.querySelector<HTMLButtonElement>('[data-theme-toggle]');
  if (!toggle) return;
  const menu = $('[data-theme-menu]');
  const sync = () => $$('[data-theme-option]').forEach((o) => o.setAttribute('aria-checked', String(o.dataset.themeOption === document.documentElement.dataset.theme)));
  const close = () => { menu.hidden = true; toggle.setAttribute('aria-expanded', 'false'); };
  toggle.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; toggle.setAttribute('aria-expanded', String(!menu.hidden)); sync(); });
  $$('[data-theme-option]').forEach((o) => o.addEventListener('click', () => {
    document.documentElement.dataset.theme = o.dataset.themeOption!;
    try { localStorage.setItem('album-theme', o.dataset.themeOption!); } catch {}
    sync(); close();
  }));
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target as Node)) close(); });
  addEventListener('keydown', (e) => e.key === 'Escape' && close());
}

/* ─────────────────────────── Chapter nav state ─────────────────────────── */
function initChapterNav() {
  const links = new Map($$('[data-chapter-link]').map((a) => [a.dataset.chapterLink!, a]));
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      links.forEach((a, id) => a.setAttribute('aria-current', String(id === (en.target as HTMLElement).dataset.chapter)));
      links.get((en.target as HTMLElement).dataset.chapter!)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }, { rootMargin: '-45% 0px -50% 0px' });
  $$('.chapter').forEach((c) => io.observe(c));
}

/* ───────────────────────────── Guestbook ───────────────────────────── */
function initGuestbook() {
  const form = document.querySelector<HTMLFormElement>('[data-guestbook]');
  if (!form) return;
  const status = $('[data-guestbook-status]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const endpoint = form.dataset.endpoint;
    if (!endpoint) {
      status.textContent = 'This form isn’t connected yet. Add a Web3Forms access key in baby.config.json to start receiving wishes.';
      return;
    }
    const btn = $<HTMLButtonElement>('button[type=submit]', form);
    btn.disabled = true;
    status.textContent = 'Sending…';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
        referrerPolicy: 'no-referrer',
      });
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      status.textContent = 'Wish sent. Thank you for being part of the story.';
    } catch {
      status.textContent = 'The wish didn’t send. Check your connection and try again.';
    } finally {
      btn.disabled = false;
    }
  });
}

/* ───────────────────────────── Scrubber ───────────────────────────── */
function initScrubber() {
  const root = document.querySelector<HTMLElement>('[data-scrubber]');
  if (!root) return;
  const track = $('[data-scrub-track]', root), marks = $('[data-scrub-marks]', root);
  const thumb = $('[data-scrub-thumb]', root), bubble = $('[data-scrub-bubble]', root);
  const timeline = $('#timeline');
  let stops: { y: number; label: string; year: string }[] = [];
  let hideT = 0, dragging = false;

  const range = () => Math.max(1, document.documentElement.scrollHeight - innerHeight);
  const layout = () => {
    const h = track.clientHeight;
    stops = $$('.month', timeline).filter((m) => !m.classList.contains('is-hidden')).map((m) => ({
      y: m.getBoundingClientRect().top + scrollY - 130, label: m.dataset.label!, year: m.dataset.label!.split(' ')[1],
    }));
    let lastYear = '';
    marks.innerHTML = stops.map((s) => {
      const top = (Math.min(1, Math.max(0, s.y / range())) * h).toFixed(1);
      const isYear = s.year !== lastYear;
      lastYear = s.year;
      return isYear
        ? `<span class="absolute right-2 -translate-y-1/2 text-[11px] font-semibold text-muted sm:right-3" style="top:${top}px">${s.year}</span>`
        : `<span class="absolute right-3 size-1 -translate-y-1/2 rounded-full bg-muted/50 sm:right-4" style="top:${top}px"></span>`;
    }).join('');
  };
  const labelAt = (y: number) => {
    let l = stops[0]?.label ?? '';
    for (const s of stops) if (s.y <= y + 8) l = s.label;
    return l;
  };
  const show = () => {
    const r = timeline.getBoundingClientRect();
    const inside = r.top < innerHeight * 0.6 && r.bottom > innerHeight * 0.5;
    root.style.opacity = inside ? '1' : '0';
    root.style.pointerEvents = inside ? '' : 'none';
    thumb.style.top = `${(scrollY / range()) * track.clientHeight}px`;
    thumb.style.opacity = '1';
    root.classList.add('is-scrolling');
    bubble.style.top = thumb.style.top;
    bubble.textContent = labelAt(scrollY);
    clearTimeout(hideT);
    if (!dragging) hideT = window.setTimeout(() => { thumb.style.opacity = '0'; root.classList.remove('is-active', 'is-scrolling'); }, 1400);
  };
  const scrubTo = (clientY: number) => {
    const r = track.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    scrollTo({ top: f * range(), behavior: 'instant' as ScrollBehavior });
  };
  track.addEventListener('pointerdown', (e) => {
    const coarse = e.pointerType === 'touch';
    if (coarse && Math.abs(e.clientY - thumb.getBoundingClientRect().top - 18) > 44) return; // on touch, grab the thumb only
    dragging = true;
    root.classList.add('is-active');
    track.setPointerCapture(e.pointerId);
    scrubTo(e.clientY);
    e.preventDefault();
  });
  track.addEventListener('pointermove', (e) => {
    if (dragging) scrubTo(e.clientY);
    else if (e.pointerType === 'mouse') { root.classList.add('is-active'); show(); }
  });
  const end = () => { dragging = false; show(); };
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);
  track.addEventListener('pointerleave', () => !dragging && root.classList.remove('is-active'));
  addEventListener('scroll', () => requestAnimationFrame(show), { passive: true });
  const relayout = () => { layout(); show(); };
  addEventListener('resize', relayout);
  addEventListener('timeline:change', relayout);
  addEventListener('load', relayout);
  root.style.transition = 'opacity .3s';
  relayout();
  thumb.style.opacity = '0';
}

/* ───────────────────────────── Lightbox ───────────────────────────── */
class Lightbox {
  el = $('[data-lightbox]');
  stage = $('[data-lb-stage]');
  img = $<HTMLImageElement>('[data-lb-img]');
  seq: string[] = [];
  i = 0;
  s = 1; x = 0; y = 0; fit = 1; // transform state
  opener: HTMLElement | null = null;
  pointers = new Map<number, { x: number; y: number }>();
  gesture: { kind: 'swipe' | 'pan' | 'pinch'; sx: number; sy: number; ox: number; oy: number; d0?: number; s0?: number; cx?: number; cy?: number } | null = null;
  lastTap = 0;
  token = 0;

  constructor(private byId: Map<string, LBPhoto>) {
    $('[data-lb-close]', this.el).addEventListener('click', () => this.close());
    $('[data-lb-prev]', this.el).addEventListener('click', () => this.go(-1));
    $('[data-lb-next]', this.el).addEventListener('click', () => this.go(1));
    $('[data-lb-zoom]', this.el).addEventListener('click', () => this.toggleZoom());
    const info = $('[data-lb-info]', this.el);
    info.addEventListener('click', () => {
      const panel = $('[data-lb-panel]', this.el), sheet = $('[data-lb-sheet]', this.el);
      const on = info.getAttribute('aria-pressed') !== 'true';
      info.setAttribute('aria-pressed', String(on));
      panel.classList.toggle('lg:block', on);
      sheet.classList.toggle('hidden', !on);
      requestAnimationFrame(() => this.reset());
    });
    addEventListener('keydown', (e) => {
      if (this.el.hidden) return;
      if (e.key === 'Escape') this.close();
      else if (e.key === 'ArrowRight') this.go(1);
      else if (e.key === 'ArrowLeft') this.go(-1);
      else if (e.key === '+' || e.key === '=') this.zoomAt(this.s * 1.6);
      else if (e.key === '-') this.zoomAt(this.s / 1.6);
      else if (e.key === 'Tab') this.trap(e);
    });
    addEventListener('resize', () => !this.el.hidden && this.reset());
    this.stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomAt(this.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0025)), e.clientX, e.clientY);
    }, { passive: false });
    this.stage.addEventListener('pointerdown', (e) => this.down(e));
    this.stage.addEventListener('pointermove', (e) => this.move(e));
    this.stage.addEventListener('pointerup', (e) => this.up(e));
    this.stage.addEventListener('pointercancel', (e) => this.up(e));
  }

  open(seq: string[], i: number, opener: HTMLElement) {
    this.seq = seq;
    this.i = Math.max(0, i);
    this.opener = opener;
    this.el.hidden = false;
    this.el.classList.add('is-opening');
    setTimeout(() => this.el.classList.remove('is-opening'), 400);
    document.body.style.overflow = 'hidden';
    this.render();
    $<HTMLButtonElement>('[data-lb-close]', this.el).focus({ preventScroll: true });
  }
  close() {
    this.el.hidden = true;
    document.body.style.overflow = '';
    this.opener?.focus({ preventScroll: true });
  }
  go(d: number) {
    const n = this.i + d;
    if (n < 0 || n >= this.seq.length) return this.bounce(d);
    this.i = n;
    this.render();
  }
  bounce(d: number) {
    if (reduced) return;
    this.img.animate([{ translate: '0 0' }, { translate: `${-d * 24}px 0` }, { translate: '0 0' }], { duration: 260, easing: 'ease-out', composite: 'add' });
  }

  async render() {
    const p = this.byId.get(this.seq[this.i]);
    if (!p) return;
    const t = ++this.token;
    $('[data-lb-count]', this.el).textContent = `${this.i + 1} of ${this.seq.length}`;
    $$('[data-lb-age]', this.el).forEach((n) => (n.textContent = p.ageOld));
    $$('[data-lb-date]', this.el).forEach((n) => (n.textContent = p.when));
    $$('[data-lb-caption]', this.el).forEach((n) => (n.textContent = p.caption));
    $('[data-lb-story]', this.el).textContent = p.story;
    $('[data-lb-tags]', this.el).innerHTML = p.tags.map((t) => `<li class="rounded-full bg-white/10 px-2.5 py-1 text-[12.5px] text-white/80">${escapeHtml(t)}</li>`).join('');
    $('[data-lb-quality]', this.el).textContent = `${p.tier === 'highlight' ? 'Highlight. ' : ''}Quality score ${Math.round(p.score)} of 100, based on sharpness ${pct(p.metrics.sharpness)}, exposure ${pct(p.metrics.exposure)} and contrast ${pct(p.metrics.contrast)}.`;
    ($('[data-lb-prev]', this.el) as HTMLButtonElement).disabled = this.i === 0;
    ($('[data-lb-next]', this.el) as HTMLButtonElement).disabled = this.i === this.seq.length - 1;

    const img = this.img;
    img.style.width = `${p.w}px`;
    img.style.height = `${p.h}px`;
    img.style.backgroundImage = `url(${p.lqip})`;
    img.style.backgroundSize = 'cover';
    img.style.backgroundColor = p.color;
    img.alt = p.caption || `Photo, ${p.ageOld}`;
    img.removeAttribute('src');
    this.reset();
    const px = Math.max(this.stage.clientWidth, this.stage.clientHeight) * devicePixelRatio;
    const url = await this.resolve(p, pick(p.widths, px));
    if (t !== this.token) return;
    img.src = url;
    img.onload = () => (img.style.backgroundImage = 'none');
    // Preload neighbours for instant arrows/swipes.
    for (const d of [1, -1]) {
      const n = this.byId.get(this.seq[this.i + d]);
      if (n) this.resolve(n, pick(n.widths, px)).then((u) => { if (!ENC) new Image().src = u; });
    }
  }
  resolve(p: LBPhoto, w: number) {
    const u = mediaUrl(p.id, w);
    return ENC ? decryptedUrl(u) : Promise.resolve(u);
  }
  async ensureFullRes() {
    const p = this.byId.get(this.seq[this.i])!;
    const max = p.widths[p.widths.length - 1];
    const u = await this.resolve(p, max);
    if (this.img.src !== u && this.byId.get(this.seq[this.i]) === p) this.img.src = u;
  }

  /* — transform math — */
  reset() {
    const p = this.byId.get(this.seq[this.i]);
    if (!p) return;
    const sw = this.stage.clientWidth, sh = this.stage.clientHeight;
    const pad = innerWidth < 640 ? 0 : 48;
    this.fit = Math.min((sw - pad * 2) / p.w, (sh - pad * 2) / p.h);
    this.s = this.fit;
    this.x = (sw - p.w * this.s) / 2;
    this.y = (sh - p.h * this.s) / 2;
    this.apply(false);
  }
  apply(animate = true) {
    this.img.style.transition = animate && !reduced ? 'transform .28s cubic-bezier(.2,.8,.2,1)' : 'none';
    this.img.style.transform = `translate3d(${this.x}px, ${this.y}px, 0) scale(${this.s})`;
    this.stage.style.cursor = this.s > this.fit * 1.01 ? 'grab' : 'zoom-in';
  }
  zoomAt(next: number, cx = innerWidth / 2, cy = innerHeight / 2, animate = true) {
    const r = this.stage.getBoundingClientRect();
    const s = Math.min(this.fit * 6, Math.max(this.fit, next));
    const px = cx - r.left, py = cy - r.top;
    this.x = px - ((px - this.x) * s) / this.s;
    this.y = py - ((py - this.y) * s) / this.s;
    this.s = s;
    if (s <= this.fit * 1.001) return this.reset();
    this.clamp();
    this.apply(animate);
    this.ensureFullRes();
  }
  toggleZoom(cx?: number, cy?: number) {
    if (this.s > this.fit * 1.01) { this.reset(); this.apply(true); }
    else this.zoomAt(this.fit * 2.5, cx, cy);
  }
  clamp() {
    const p = this.byId.get(this.seq[this.i])!;
    const sw = this.stage.clientWidth, sh = this.stage.clientHeight;
    const w = p.w * this.s, h = p.h * this.s;
    this.x = w <= sw ? (sw - w) / 2 : Math.min(0, Math.max(sw - w, this.x));
    this.y = h <= sh ? (sh - h) / 2 : Math.min(0, Math.max(sh - h, this.y));
  }

  /* — gestures: swipe to navigate, drag-down to close, pinch & pan to zoom — */
  down(e: PointerEvent) {
    this.stage.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.gesture = { kind: 'pinch', sx: 0, sy: 0, ox: this.x, oy: this.y, d0: Math.hypot(a.x - b.x, a.y - b.y), s0: this.s, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    } else {
      this.gesture = { kind: this.s > this.fit * 1.01 ? 'pan' : 'swipe', sx: e.clientX, sy: e.clientY, ox: this.x, oy: this.y };
    }
  }
  move(e: PointerEvent) {
    if (!this.pointers.has(e.pointerId) || !this.gesture) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = this.gesture;
    if (g.kind === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      this.zoomAt((g.s0! * d) / g.d0!, (a.x + b.x) / 2, (a.y + b.y) / 2, false);
      return;
    }
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
    if (g.kind === 'pan') {
      this.x = g.ox + dx; this.y = g.oy + dy; this.clamp(); this.apply(false);
    } else if (g.kind === 'swipe') {
      const vertical = Math.abs(dy) > Math.abs(dx) && dy > 0;
      this.x = g.ox + (vertical ? 0 : dx);
      this.y = g.oy + (vertical ? dy : 0);
      this.img.style.opacity = vertical ? String(Math.max(0.35, 1 - dy / 500)) : '1';
      this.apply(false);
    }
  }
  up(e: PointerEvent) {
    const g = this.gesture;
    this.pointers.delete(e.pointerId);
    if (!g) return;
    if (g.kind === 'pinch') { if (this.pointers.size === 0) this.gesture = null; return; }
    this.gesture = null;
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
    this.img.style.opacity = '1';
    if (g.kind === 'swipe') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
        const now = performance.now();
        if (now - this.lastTap < 300) this.toggleZoom(e.clientX, e.clientY);
        else if (e.pointerType === 'mouse') this.toggleZoom(e.clientX, e.clientY);
        this.lastTap = now;
        return;
      }
      if (dy > 110 && Math.abs(dy) > Math.abs(dx)) return this.close();
      if (Math.abs(dx) > 60) return this.go(dx < 0 ? 1 : -1);
      this.reset(); this.apply(true);
    }
  }
  trap(e: KeyboardEvent) {
    const f = $$<HTMLElement>('button:not([disabled])', this.el).filter((b) => b.getClientRects().length);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
