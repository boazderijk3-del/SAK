import { defineConfig, devices } from '@playwright/test';

// De meldkamer tegen de ECHTE API en een echte Postgres (zoals apps/sak-public).
//   npm run build -w @sak/suite && npm run build -w @sak/publiek
//   DATABASE_URL=postgresql://localhost/sak npx playwright test -c playwright.api.config.ts
// Python: services/api/.venv, of SAK_PYTHON=...  Browser: geïnstalleerde Chrome, of CHROMIUM_PAD.
const py = process.env.SAK_PYTHON ?? '.venv/bin/python';
export default defineConfig({
  testDir: './e2e-api',
  // Eén database voor alle bestanden, en sommige tests zetten gedeelde stand terug: na elkaar.
  workers: 1,
  use: {
    ...devices['Desktop Chrome'],
    ...(process.env.CHROMIUM_PAD ? { launchOptions: { executablePath: process.env.CHROMIUM_PAD } } : { channel: 'chrome' }),
    viewport: { width: 1440, height: 900 },
    baseURL: 'http://127.0.0.1:8012',
  },
  webServer: {
    command: `${py} -m uvicorn sak_api.main:app --port 8012`,
    cwd: '../../services/api',
    env: {
      DATABASE_URL: process.env.DATABASE_URL ?? '',
      STATIC_DIR: '../../apps/suite/dist',
      PUBLIEK_DIR: '../../apps/sak-public/dist',
      // Systeempagina (sleutels.py): zonder hoofdsleutel slaat SAK geen geheimen op.
      SAK_SLEUTEL: process.env.SAK_SLEUTEL ?? 'e2e-hoofdsleutel-alleen-voor-de-tests-0123456789',
      // Een nep-Meta op localhost (whatsapp-taken.spec): WhatsApp staat alleen aan als die test de sleutels zet.
      WHATSAPP_API: process.env.WHATSAPP_API ?? 'http://127.0.0.1:8013/v23.0',
      // Mediadienst voor camerabeeld (beeld.spec): een MediaMTX op 8014 (WebRTC) en 8015 (API), alleen als die test hem start.
      BEELD_ADRES: 'http://127.0.0.1:8014',
      BEELD_API: 'http://127.0.0.1:8015',
      BEELD_PLAYBACK: 'http://127.0.0.1:8017',
      BEELD_SLEUTEL: 'e2e-beeld-geheim',
      // Camerakastje (kastje.spec): SRT met wachtwoord naar de MediaMTX van die test, op 18890.
      BEELD_SRT_WACHTWOORD: 'e2e-srt-wachtwoord', BEELD_SRT_ADRES: '127.0.0.1:18890',
      // Nep-objectopslag op 8016 (beeld.spec): bewaart de opgenomen stukken in het geheugen.
      BEELD_S3_ADRES: 'http://127.0.0.1:8016', BEELD_S3_BAK: 'sak-beeld', BEELD_S3_REGIO: 'test',
      BEELD_S3_SLEUTEL: 'e2e', BEELD_S3_GEHEIM: 'e2e-geheim',
    },
    url: 'http://127.0.0.1:8012/api/gezond',
    reuseExistingServer: false,
    timeout: 60_000,
  },
  reporter: [['list']],
});
