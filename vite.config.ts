import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { thirdPartyNotices } from './tools/build/thirdPartyNotices';

// Relative base so the static build works both locally and under the
// GitHub Pages project path (https://<user>.github.io/<repo>/).
export default defineConfig({
  base: './',
  plugins: [react(), thirdPartyNotices()],
  // poly2tri (CommonJS) reads the Node `global` object.
  define: { global: 'globalThis' },
  // The dev server pre-bundles dependencies without `define`, so poly2tri needs it here too
  // (otherwise the game fails to start in `npm run dev` with "global is not defined").
  optimizeDeps: {
    rolldownOptions: { transform: { define: { global: 'globalThis' } } },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
});
