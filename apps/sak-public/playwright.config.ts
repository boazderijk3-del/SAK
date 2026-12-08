import { defineConfig, devices } from '@playwright/test';

// De meldpagina tegen de ECHTE API en een echte Postgres: wat telt (type en
// prioriteit van de server, een meldnummer terug) zit niet in de pagina.
//   DATABASE_URL=postgresql://localhost/sak npm run build -w @sak/publiek && npm run test -w @sak/publiek
// Python: services/api/.venv (zie docs/live-zetten.md), of SAK_PYTHON=...
// Browser: zoals apps/suite de geïnstalleerde Chrome; CHROMIUM_PAD overschrijft.
const py = process.env.SAK_PYTHON ?? '.venv/bin/python';
export default defineConfig({
  testDir: './e2e',
  use: {
    ...devices['Desktop Chrome'],
    ...(process.env.CHROMIUM_PAD ? { launchOptions: { executablePath: process.env.CHROMIUM_PAD } } : { channel: 'chrome' }),
    viewport: { width: 402, height: 874 },   // Publiek op 402 × 874 (07-acceptatietests V1)
    baseURL: 'http://127.0.0.1:8011',
  },
  webServer: {
    command: `${py} -m uvicorn sak_api.main:app --port 8011`,
    cwd: '../../services/api',
    env: {
      DATABASE_URL: process.env.DATABASE_URL ?? '',
      STATIC_DIR: '../../apps/suite/dist',
      PUBLIEK_DIR: '../../apps/sak-public/dist',
    },
    url: 'http://127.0.0.1:8011/api/gezond',
    reuseExistingServer: false,
    timeout: 60_000,
  },
  reporter: [['list']],
});
