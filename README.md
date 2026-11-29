# Baby memory portfolio

A private, zero-cost photo album for a child's first years. It combines Apple Photos-style storytelling with Google Photos-style browsing, and it's built with Astro, Tailwind and `sharp` and hosted free on GitHub Pages.

Drop photos into a folder. The build reads each photo's date, works out exactly how old your child was, sorts everything into life chapters and months, scores every photo for sharpness, exposure and contrast, and puts the best ones up front.

- **Hero and welcome note**: the best recent photo full-bleed, your child's name, an age line updated on every build, and a note from you.
- **Best moments**: a story reel of the top-scoring photos, at most two per month.
- **Timeline**: life chapters (Newborn, 3–6 months, 6–12 months, 1–2 years, 2+), each with a cover photo, then month-by-month bento grids. Each month's best photo gets a 2×2 spotlight tile.
- **Scrubber and filters**: drag the right edge to jump through months. Filters for All, Highlights and Milestones, plus search across captions, tags, months and ages. Press `/` to search.
- **Lightbox**: `←` `→` and `Esc`, swipe, pinch and wheel zoom, double-tap to zoom, swipe down to close. Shows age at the photo ("4 months, 1 week old"), exact date and time, caption and story.
- **Milestones and growth**: firsts and celebrations woven into the timeline, plus height and weight charts.
- **Family wishes**: a private guestbook through Web3Forms or Formspree. Notes go to your inbox and are never shown on the site.
- **Four themes**: Gallery White, Warm Linen, Soft Sage, Starlight Dark. Visitors can switch between them.

---

## 1. Set up the repo and GitHub Pages

```bash
npm install
npm run dev            # http://localhost:4321 → "Open local preview"
```

1. Edit **`src/config/baby.config.json`**: `childName`, `nickname`, `birthDate` (YYYY-MM-DD), `parentsNames`, `welcomeNote`, `theme`.
2. Push to GitHub. In **Settings → Pages**, set **Source: GitHub Actions**.
3. Add the secrets from step 2 below. Every push to `main` then runs `.github/workflows/deploy.yml`, which processes the photos, builds the site, and deploys it.

> **Public or private repo?** On GitHub's free plan, Pages only works for **public** repos. With a public repo, anything committed to `uploads/photos/` is publicly visible on GitHub. Pick one:
> - **GitHub Pro or Team:** make this repo private. Done.
> - **Free plan:** keep this repo public with only demo photos, and put your real photos in a separate **private** repo (also free). Set the `PHOTOS_REPO` (`owner/name`) secret plus a credential for it: either `PHOTOS_REPO_SSH_KEY`, the private half of a **read-only deploy key** on the photos repo, or `PHOTOS_REPO_TOKEN`, a fine-grained token with read-only *Contents*. The workflow pulls the photos in at build time and they never touch the public repo. Once the photos repo holds at least one photo, the demo set is dropped and the `photo-notes.json` and `milestones.json` in that repo's root replace the ones here. The workflow checks the photos repo every hour and redeploys when it has new commits. Use **Actions → Build & deploy album → Run workflow** to redeploy straight away.
>
> With real photos in play, processed images are cached only in encrypted form (GPG, AES-256) under the `MEDIA_CACHE_KEY` secret, because caches in a public repo can be read by workflows from forks. Create it once with `openssl rand -base64 32 | gh secret set MEDIA_CACHE_KEY`. Without it, every deploy re-encodes every photo (about 10 s each); with it, only new photos are encoded. It also deletes each deploy's build artifact as soon as Pages has it, because a public repo's artifacts can be downloaded by any signed-in GitHub user.
>
> GitHub pauses scheduled workflows in a public repo after 60 days with no commits. If the hourly check stops, re-enable it under **Actions**, or push any commit here.

## 2. Make the private share link (and, optionally, a passcode)

The album is never published at the site root. It lives at an unguessable capability URL, like an unlisted Google Drive link:

```
https://<you>.github.io/<repo>/g/<128-bit-token>/
```

```bash
npm run token                                  # prints a fresh random token
gh secret set SHARE_TOKEN --body "<token>"     # store it as a repo secret
```

Keep `privacy.shareToken` **empty** in a public repo. The token comes from the secret, so it never appears in your source. The build refuses to deploy if no token is set. To revoke a link, set a new token. The old URL stops working on the next deploy.

**Optional passcode on top.** Set `"privacy": { "mode": "passcode" }` and add a secret:

```bash
gh secret set SITE_PASSCODE --body "three little words"
```

In passcode mode the whole album and every image file are encrypted at build time with **AES-256-GCM**. The key comes from the passcode via PBKDF2-SHA256 with 600,000 iterations. The published site contains only ciphertext, and visitors decrypt it in their browser with the Web Crypto API. There's no server and no hash of the passcode is ever published. That's why `passcodeHash` is deliberately left unused. Use a passphrase, not a 4-digit PIN: anyone holding the link could try PINs offline.

**Other privacy measures that are always on:**

- `robots.txt` disallows everything.
- Every page has `noindex, nofollow, noarchive, noimageindex`.
- There's no sitemap.
- `referrer=no-referrer` stops the secret URL leaking to other sites.
- Media files are served only under the token path.
- Generated images carry **no metadata at all**.
- `npm run process-photos` losslessly removes GPS from your source JPEGs while keeping `DateTimeOriginal`. Run it locally **before** committing, because anything already pushed stays in git history.

## 3. Add photos

**Bulk (recommended):** `npm run add-photos -- ~/Desktop/new-photos` converts HEIC, shrinks each photo to 2800 px (about 1–2 MB), keeps the date taken, removes GPS, pushes everything to the private photos repo in batches and starts a deploy. Browser uploads cap the size of each file; this has no limit.

**With git:** copy photos from your phone or laptop into `uploads/photos/` with any file names, then commit and push. **With a CMS:** pick either of these.

- **Pages CMS (easiest, free):** sign in at [app.pagescms.org](https://app.pagescms.org) with GitHub and open this repo. Use **Media** to drag in photos. **Album settings**, **Milestones & growth** and **Photo captions & pins** are forms. The config is in `.pages.yml`.
- **Decap CMS:** open `/<repo>/admin/`. The GitHub backend needs an OAuth proxy, for example a free Cloudflare Worker such as `sveltia-cms-auth`. Set its URL as `base_url` in `public/admin/config.yml`. If you'd rather skip the proxy, swap the script in `public/admin/index.html` for **Sveltia CMS**, which reads the same config and signs in with a GitHub token.

**What the pipeline does** (`scripts/process-memories.mjs`):

| Step | Detail |
|---|---|
| Date | EXIF `DateTimeOriginal`, then the date in the file name (`IMG_20250612_101500`, `PXL_…`, `2025-06-12 …`), then the file's modified time |
| Age and grouping | Exact age from `birthDate` ("2 months, 14 days"), life chapter, year and month |
| Quality score (0–100) | Laplacian-variance sharpness 38%, exposure balance 22%, contrast 14%, dynamic range 14%, resolution 12% |
| Tiers | The top `highlightRatio` share of photos that also beat `minScore` become **highlights**. Each month's best gets a 2×2 **spotlight**. `featured: true` always pins a photo |
| Output | AVIF and WebP at 480, 960, 1600 and 2400 px, a 24 px LQIP placeholder, the dominant colour, and `src/data/memories.json` |

Unchanged photos are cached, so re-runs take seconds. Use `--force` to rebuild everything.

**Captions, stories, pins and hiding photos** go in `src/data/photo-notes.json`, keyed by file name. **Milestones** (firsts, celebrations, height and weight) go in `src/data/milestones.json`.

> **iPhone HEIC:** `sharp`'s prebuilt binaries can't decode HEVC. Set *Settings → Camera → Formats → Most Compatible*, or export as JPEG.

**Demo photos:** the repo ships with synthetic, license-free demo images. `npm run demo-photos` regenerates them. Delete them with `rm uploads/photos/demo-*` once your own photos are in.

## Family wishes

Get a free access key at [web3forms.com](https://web3forms.com) and put it in `guestbook.accessKey`. Or set `provider: "formspree"` and `formspreeId`. These keys are designed to be public. Set `guestbook.enabled: false` to hide the section.

## Project map

```
src/config/baby.config.json     ← the one file to customise
src/data/milestones.json        ← firsts, celebrations, growth
src/data/photo-notes.json       ← captions, stories, tags, pins
src/data/memories.json          ← generated by the pipeline
uploads/photos/                 ← the photo dump
scripts/process-memories.mjs    ← ingestion, GPS scrub, scoring, encoding
scripts/finalize-dist.mjs       ← moves media under the token, encrypts in passcode mode
scripts/make-token.mjs          ← share-token generator
src/pages/g/[token]/index.astro ← the album
src/scripts/gallery.ts          ← lightbox, filters, scrubber, theme, guestbook
src/scripts/vault.ts            ← AES-GCM passcode gate (Web Crypto)
.pages.yml, public/admin/       ← Pages CMS and Decap CMS
.github/workflows/deploy.yml    ← CI/CD to GitHub Pages
```

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Process photos, then start the dev server |
| `npm run build` | Process photos, build, then finalise (token path and encryption) |
| `npm run process-photos` | Run only the photo pipeline (`--force`, `--no-scrub`) |
| `npm run add-photos -- <folder>` | Shrink, convert (HEIC too) and push any number of photos to the private photos repo, then redeploy |
| `npm run token` | Generate a share token |
| `npm run preview` | Serve `dist/` locally (the album is at `/g/local-preview/` without a token) |

MIT licensed.
