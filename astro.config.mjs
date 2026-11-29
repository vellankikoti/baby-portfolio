import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

// In GitHub Actions, actions/configure-pages provides SITE_URL + BASE_PATH (e.g. "/baby-portfolio").
export default defineConfig({
  site: process.env.SITE_URL || 'http://localhost:4321',
  base: process.env.BASE_PATH || '/',
  output: 'static',
  trailingSlash: 'ignore',
  build: { assets: '_a', inlineStylesheets: 'auto' },
  devToolbar: { enabled: false },
  vite: { plugins: [tailwindcss()] },
});
