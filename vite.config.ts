import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { serviceWorkerPlugin } from './src/pwa/vite-plugin';

// base './' makes every asset URL relative, so the build works unchanged at
// https://<user>.github.io/<repo>/ and at any other sub-path.
export default defineConfig({
  base: './',
  // serviceWorkerPlugin: build-only; writes dist/sw.js with a precache manifest of every emitted file.
  plugins: [react(), serviceWorkerPlugin()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 2500 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.test.ts'],
    testTimeout: 60000,
    pool: 'forks', maxWorkers: 2,
  },
});
