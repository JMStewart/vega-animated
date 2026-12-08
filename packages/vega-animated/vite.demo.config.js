import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { webLicenseNotices } from '../../scripts/web-license-notices.mjs';

const root = fileURLToPath(new URL('./demo/', import.meta.url));

export default defineConfig({
  root,
  plugins: [webLicenseNotices()],
  build: {
    outDir: '../demo-dist',
    emptyOutDir: true,
  },
});
