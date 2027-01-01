import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Stamps a unique build version into dist/sw.js so new deployments trigger "Update available". */
function stampServiceWorkerVersion() {
  return {
    name: 'learnnest-stamp-sw-version',
    apply: 'build',
    closeBundle() {
      const swPath = path.resolve('dist/sw.js');
      if (!fs.existsSync(swPath)) return;
      const version = String(Date.now());
      const content = fs.readFileSync(swPath, 'utf8');
      fs.writeFileSync(swPath, content.replace('__LEARNNEST_BUILD_VERSION__', version), 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stampServiceWorkerVersion()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
