import { defineConfig } from 'vite';
import { webLicenseNotices } from '../../scripts/web-license-notices.mjs';

export default defineConfig({
  plugins: [webLicenseNotices()],
});
