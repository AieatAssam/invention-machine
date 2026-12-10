import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { serviceWorkerPlugin } from './src/pwa/vite-plugin';
import { staticDocsPlugin, thirdPartyLicensesPlugin } from './src/app/docs/vite-plugin';

// base './' makes every asset URL relative, so the build works unchanged at
// https://<user>.github.io/<repo>/ and at any other sub-path.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    // Docs route content: /docs/*.md + ARCHITECTURE.md copied verbatim to dist/docs/ and fetched at
    // runtime (never bundled into JS), so check-dist can audit code and prose under separate rules.
    staticDocsPlugin(),
    // dist/THIRD_PARTY_LICENSES.txt: licence texts of every runtime dependency (linked from Docs).
    thirdPartyLicensesPlugin(),
    // Build-only; writes dist/sw.js with a precache manifest of every emitted file. The main-thread
    // physics fallback (src/runtime/deps.real.ts as imported by runtime/browser.ts) is a second
    // ~3.4 MB copy of Rapier that only loads when module workers are unavailable, so it is served
    // on demand instead of being precached (the worker's own copy stays precached).
    serviceWorkerPlugin({ onDemand: [/\/src\/runtime\/deps\.real\.ts$/] }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  worker: { format: 'es' },
  // assetsInlineLimit 0: never inline assets as data: URLs (fonts would violate the strict CSP font-src 'self').
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.test.ts'],
    testTimeout: 60000,
    pool: 'forks', maxWorkers: 2,
  },
});
