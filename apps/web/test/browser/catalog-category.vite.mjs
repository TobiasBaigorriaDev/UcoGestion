import process from 'node:process';
import workspace from './offline-update.vite.mjs';

export default {
  ...workspace,
  optimizeDeps: {
    entries: ['apps/web/test/browser/catalog-category.html', 'apps/web/test/browser/organization-switch.html'],
    // Next normally supplies the link module's build flags in the web bundle.
    rolldownOptions: { transform: { define: { 'process.env': '{}' } } },
  },
  server: { ...workspace.server, proxy: { '/api/v1': { target: process.env.CATALOG_TEST_API_URL } } },
};
