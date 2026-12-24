import { test, expect, chromium } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, sineRegno } from './helpers';

// Camerabeeld en bodycams, fase 1 (beeld.py, 24-12-2026). De SAK-server draagt geen
// beeld: een echte MediaMTX op localhost doet dat, met tools/mediadienst/mediamtx.yml
// op andere poorten. Zonder MEDIAMTX (pad naar het programma) en ffmpeg test dit
// alleen de standen zonder beeld; met beide ook live beeld in de browser.
// De poorten passen bij BEELD_ADRES/BEELD_API in playwright.api.config.ts.

const MTX = process.env.MEDIAMTX;
const GEHEIM = 'e2e-beeld-geheim';
let mtx: ChildProcess | null = null, ff: ChildProcess | null = null;

function startMediadienst() {
  const yml = readFileSync('../../tools/mediadienst/mediamtx.yml', 'utf8')
    .replace('127.0.0.1:9997', '127.0.0.1:8015').replace('127.0.0.1:8889', '127.0.0.1:8014')
    .replace('rtspAddress: :8554', 'rtspAddress: :18554').replace('rtmpAddress: :1935', 'rtmpAddress: :11935')
    .replace('srtAddress: :8890', 'srtAddress: :18890').replaceAll(':8189', ':18189');
  writeFileSync('/tmp/sak-e2e-mediamtx.yml', yml);
  mtx = spawn(MTX!, ['/tmp/sak-e2e-mediamtx.yml'], {
    stdio: 'ignore',
    env: { ...process.env, SAK_ADRES: 'http://127.0.0.1:8012', BEELD_SLEUTEL: GEHEIM,
      MTX_AUTHHTTPADDRESS: `http://127.0.0.1:8012/api/beeld/toegang?dienst=${GEHEIM}` },
  });
}

test.afterAll(() => { ff?.kill('SIGKILL'); mtx?.kill('SIGKILL'); });

test('beeld · aan, bodycam toevoegen, live in goud, kijken, stoppen en een dode mediadienst', async ({ page }) => {
  test.setTimeout(150_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const sr = await sineRegno(page);
  await page.goto(`/sak/meldkamer?project=${sr}`);
  await page.locator('[data-link-beeld]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/beeld\\?project=${sr}`));

  // Standaard uit, en dat staat er in woorden.
  const aan = page.getByRole('region', { name: 'Camerabeeld aan of uit' }).getByRole('checkbox');
  await expect(aan).toBeEnabled();
  if (await aan.isChecked()) { await aan.uncheck(); await expect(aan).not.toBeChecked(); }
  await expect(page.locator('[data-beeld-uit]')).toBeVisible();
  await aan.check();
  await expect(aan).toBeChecked();

  // Geen mediadienst die antwoordt: rood "Beeld kwijt", nooit een rustig leeg scherm.
  await expect(page.locator('[data-mediadienst="kwijt"]')).toContainText('Beeld kwijt');

  // Een bodycam: de sleutel staat er één keer.
  const naam = 'Bodycam B-' + randomUUID().slice(0, 4);
  await page.getByLabel('Soort bron').selectOption('bodycam');
  await page.getByLabel('Naam nieuwe bron').fill(naam);
  await page.getByLabel('Positie').first().fill('Podium A');
  await page.getByRole('button', { name: 'Bron toevoegen' }).click();
  const zend = page.locator('[data-zendgegevens]');
  await expect(zend).toContainText(`Zendgegevens voor ${naam}`);
  const sleutel = (await zend.locator('code').first().textContent())!.trim();
  expect(sleutel).toMatch(/^beeld_/);
  await expect(zend).toContainText('rtsp://sak:');
  await zend.getByRole('button', { name: 'Ik heb hem opgeslagen' }).click();
  await expect(page.locator(`[data-bron="${naam}"]`)).toContainText('nog nooit live');
  const bron = (await (await page.request.get(`/api/sak/beeld/${sr}`)).json()).bronnen.find((x: { naam: string }) => x.naam === naam);

  if (MTX) {
    startMediadienst();
    await expect(page.locator('[data-dienst-stand="ok"]')).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('[data-mediadienst="kwijt"]')).toHaveCount(0);
    // De bodycam gaat aan: een testbeeld via RTSP met de zendsleutel.
    ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=15',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '15',
      '-f', 'rtsp', '-rtsp_transport', 'tcp', `rtsp://sak:${sleutel}@127.0.0.1:18554/${bron.pad}`], { stdio: 'ignore' });

    // In de meldkamer: goud tot iemand kijkt.
    await page.goto(`/sak/meldkamer?project=${sr}`);
    const strook = page.locator(`[data-strook-beeld="${naam}"]`);
    await expect(strook).toContainText(`${naam} live`, { timeout: 20_000 });
    await expect(strook).toContainText('Podium A');
    await strook.click();
    await expect(page).toHaveURL(/\/sak\/beeld\?project=.*&bron=/);
    const tegel = page.locator(`[data-tegel="${naam}"]`).first();
    await expect(tegel).toHaveAttribute('data-live', 'true');
    // Echt beeld in de browser, rechtstreeks van de mediadienst.
    await expect.poll(() => tegel.locator('video').evaluate(v => (v as HTMLVideoElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0.5);
    await expect(tegel.locator('[data-tegel-stand="stuk"]')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/beeld-live.png' });
    await page.goto(`/sak/meldkamer?project=${sr}`);
    await page.waitForTimeout(5000);
    await expect(page.locator(`[data-strook-beeld="${naam}"]`)).toHaveCount(0);

    // Telefoon als camera (WHIP vanuit de browser), zonder inloggen: de link draagt de sleutel.
    await page.goto(`/sak/beeld?project=${sr}`);
    const tnaam = 'Telefoon ' + randomUUID().slice(0, 4);
    await page.getByLabel('Soort bron').selectOption('telefoon');
    await page.getByLabel('Naam nieuwe bron').fill(tnaam);
    await page.getByRole('button', { name: 'Bron toevoegen' }).click();
    const link = await page.locator('[data-zendgegevens] a', { hasText: 'Telefoon als camera' }).getAttribute('href');
    expect(link).toContain('/sak/beeld/zenden#');
    await page.locator('[data-zendgegevens]').getByRole('button', { name: 'Ik heb hem opgeslagen' }).click();
    const tel = await chromium.launch({ ...(process.env.CHROMIUM_PAD ? { executablePath: process.env.CHROMIUM_PAD } : { channel: 'chrome' }),
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    const tp = await (await tel.newContext({ permissions: ['camera'] })).newPage();
    await tp.goto(link!);
    await tp.getByRole('button', { name: 'Start camera' }).click();
    await expect(tp.locator('[data-zend-stand="live"]')).toContainText('Live', { timeout: 20_000 });
    const ttegel = page.locator(`[data-tegel="${tnaam}"]`).first();
    await expect(ttegel).toHaveAttribute('data-live', 'true', { timeout: 20_000 });
    await ttegel.getByRole('button', { name: 'Kijken' }).click();
    await expect.poll(() => ttegel.locator('video').evaluate(v => (v as HTMLVideoElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0.5);
    await tel.close();

    // De bodycam stopt: "Geen beeld" in woorden.
    ff.kill('SIGKILL'); ff = null;
    await page.goto(`/sak/beeld?project=${sr}`);
    await expect(page.locator(`[data-tegel="${naam}"] [data-tegel-stand="geen beeld"]`)).toContainText('de bodycam neemt nu niet op', { timeout: 25_000 });

    // De mediadienst valt om: rood, binnen een controle.
    mtx!.kill('SIGKILL'); mtx = null;
    await expect(page.locator('[data-mediadienst="kwijt"]')).toContainText('Beeld kwijt', { timeout: 25_000 });
    // En de tegel zegt niet "geen beeld": SAK weet het dan niet.
    await expect(page.locator(`[data-tegel="${naam}"] [data-tegel-stand="stuk"]`)).toContainText('de mediadienst antwoordt niet');
    await page.screenshot({ path: 'test-results/beeld-kwijt.png' });
  }

  // Opruimen: uit, zodat andere tests geen strook zien.
  await page.goto(`/sak/beeld?project=${sr}`);
  const aan2 = page.getByRole('region', { name: 'Camerabeeld aan of uit' }).getByRole('checkbox');
  await expect(aan2).toBeEnabled();
  await aan2.uncheck();
  await expect(aan2).not.toBeChecked();
  expect(fouten).toEqual([]);
});
