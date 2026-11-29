// Client side of the zero-backend AES-256-GCM passcode gate.
// Build step (scripts/finalize-dist.mjs) encrypts the album HTML + every media file with a key
// derived from the passcode via PBKDF2-SHA256. Here we derive the same key and decrypt locally.

const KEY_STORE = 'album-key';
let key: CryptoKey | null = null;

const b64 = {
  dec: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  enc: (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))),
};

async function derive(passcode: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}

async function open(blob: Uint8Array, k: CryptoKey) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(0, 12) }, k, blob.subarray(12));
}

export function isSealed() {
  return !!document.getElementById('sealed');
}

/** Tries a remembered key first; returns decrypted HTML or null. */
export async function tryRemembered(): Promise<string | null> {
  const sealed = document.getElementById('sealed')!;
  const raw = sessionStorage.getItem(KEY_STORE) || safeLocal(KEY_STORE);
  if (!raw) return null;
  try {
    const k = await crypto.subtle.importKey('raw', b64.dec(raw), 'AES-GCM', true, ['decrypt']);
    const html = new TextDecoder().decode(await open(b64.dec(sealed.textContent!.trim()), k));
    key = k;
    return html;
  } catch {
    sessionStorage.removeItem(KEY_STORE);
    try { localStorage.removeItem(KEY_STORE); } catch {}
    return null;
  }
}

export async function unlock(passcode: string, remember: boolean): Promise<string> {
  const sealed = document.getElementById('sealed')!;
  const salt = b64.dec(sealed.dataset.salt!);
  const k = await derive(passcode, salt, Number(sealed.dataset.iter));
  const html = new TextDecoder().decode(await open(b64.dec(sealed.textContent!.trim()), k)); // throws on wrong passcode
  key = k;
  const raw = b64.enc(await crypto.subtle.exportKey('raw', k));
  sessionStorage.setItem(KEY_STORE, raw);
  if (remember) try { localStorage.setItem(KEY_STORE, raw); } catch {}
  return html;
}

export function forget() {
  sessionStorage.removeItem(KEY_STORE);
  try { localStorage.removeItem(KEY_STORE); } catch {}
}

const cache = new Map<string, Promise<string>>();
/** Fetches an encrypted media file and returns an object URL for it. */
export function decryptedUrl(url: string): Promise<string> {
  if (!cache.has(url)) {
    cache.set(url, (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      const plain = await open(new Uint8Array(await res.arrayBuffer()), key!);
      return URL.createObjectURL(new Blob([plain], { type: 'image/webp' }));
    })());
  }
  return cache.get(url)!;
}

function safeLocal(k: string) {
  try { return localStorage.getItem(k); } catch { return null; }
}
