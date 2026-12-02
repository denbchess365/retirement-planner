import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

const THEME = '#0f1115';

// PLAN.md §8. No remote origins at all: the app makes zero network requests after load.
// The engine worker is emitted as a same-origin module file, so worker-src 'self' suffices (no blob:).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

/** Inject CSP + referrer policy into index.html for production builds only (dev HMR needs inline/ws). */
function securityMeta(): Plugin {
  return {
    name: 'retirement-planner:csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      // Right after <meta charset>, so the policy covers every later tag (icons, splash, manifest, scripts).
      handler(html) {
        const tags = `\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`;
        const charset = /<meta charset="UTF-8"\s*\/?>/i;
        if (!charset.test(html)) throw new Error('index.html must contain <meta charset="UTF-8"> for the CSP injection');
        return html.replace(charset, (m) => m + tags);
      },
    },
  };
}

// `base: './'` keeps every URL relative so the app works under
// https://<user>.github.io/retirement-planner/ without knowing the repo name.
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: 'es2020' },
  worker: { format: 'es' },
  plugins: [
    securityMeta(),
    VitePWA({
      includeManifestIcons: false, // icons are already matched by globPatterns; avoid duplicate precache entries
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        id: './',
        name: 'Retirement Planner',
        short_name: 'Retirement',
        description: 'Private, offline retirement planner. All data stays on this device.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: THEME,
        theme_color: THEME,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,json}'], // manifest.webmanifest is added by the plugin itself,
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        // No runtime routes: the app never fetches anything that is not precached.
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
