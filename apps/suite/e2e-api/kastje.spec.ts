import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, sineRegno } from './helpers';

// Vaste camera via het camerakastje (Boaz 26-12-2026; camera_kastje.py). De hele keten echt:
// een "Reolink" (een tweede MediaMTX met gebruikersnaam en wachtwoord, zoals een camera op het
// netwerk ter plekke), het echte kastje.py, SRT met wachtwoord naar de echte mediadienst, en de
// meldkamer die live kijkt. Alles ingevuld in Camera toevoegen; daarna Test verbinding.
const MTX = process.env.MEDIAMTX;
const GEHEIM = 'e2e-beeld-geheim';
const SRT = 'e2e-srt-wachtwoord';      // = BEELD_SRT_WACHTWOORD in playwright.api.config.ts
const CAM_WW = 'camera-ww-1';
const procs: ChildProcess[] = [];
let kastjeLog = '';

function startCamera() {
  // Een camera zoals een Reolink: RTSP op het lokale netwerk, alleen met gebruikersnaam en wachtwoord.
  writeFileSync('/tmp/sak-e2e-camera.yml', `logLevel: warn
api: false
rtsp: true
rtspTransports: [tcp]
rtspAddress: :28554
rtmp: false
srt: false
hls: false
webrtc: false
playback: false
authMethod: internal
authInternalUsers:
  - user: sak
    pass: ${CAM_WW}
    permissions: [{action: read}, {action: publish}]
paths:
  all_others:
`);
  procs.push(spawn(MTX!, ['/tmp/sak-e2e-camera.yml'], { stdio: 'ignore' }));
}

function zendCamera() {
  procs.push(spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=15',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '15',
    '-f', 'rtsp', '-rtsp_transport', 'tcp', `rtsp://sak:${CAM_WW}@127.0.0.1:28554/h264Preview_01_main`], { stdio: 'ignore' }));
}

function startMediadienst() {
  const yml = readFileSync('../../tools/mediadienst/mediamtx.yml', 'utf8')
    .replace('127.0.0.1:9997', '127.0.0.1:8015').replace('127.0.0.1:8889', '127.0.0.1:8014').replace('127.0.0.1:9996', '127.0.0.1:8017')
    .replace('rtspAddress: :8554', 'rtspAddress: :18554').replace('rtmpAddress: :1935', 'rtmpAddress: :11935')
    .replace('srtAddress: :8890', 'srtAddress: :18890').replaceAll(':8189', ':18189')
    .replace('record: true', 'record: false');
  writeFileSync('/tmp/sak-e2e-kastje-mediamtx.yml', yml);
  procs.push(spawn(MTX!, ['/tmp/sak-e2e-kastje-mediamtx.yml'], {
    stdio: 'ignore', env: { ...process.env, SAK_ADRES: 'http://127.0.0.1:8012', BEELD_SLEUTEL: GEHEIM,
      MTX_AUTHHTTPADDRESS: `http://127.0.0.1:8012/api/beeld/toegang?dienst=${GEHEIM}`,
      // Zo staat het op de server (docker-compose.yml): SRT alleen met wachtwoord.
      MTX_PATHDEFAULTS_SRTPUBLISHPASSPHRASE: SRT } }));
}

function startKastje(sleutel: string) {
  const p = spawn('python3', ['../../tools/camera-kastje/kastje.py', '--sak', 'http://127.0.0.1:8012', '--sleutel', sleutel, '--interval', '2'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout!.on('data', d => { kastjeLog += d; });
  p.stderr!.on('data', d => { kastjeLog += d; });
  procs.push(p);
  return p;
}

test.afterAll(() => { for (const p of procs) p.kill('SIGKILL'); });

async function past(page: Page, naam: string) {
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scroll, `${naam}: steekt horizontaal uit`).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test('Camerakastje · alles invullen bij Camera toevoegen, kastje zendt versleuteld, Test verbinding, live kijken', async ({ page, browser }) => {
  test.skip(!MTX, 'MEDIAMTX ontbreekt: zonder mediadienst geen live beeld');
  test.setTimeout(150_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const sr = await sineRegno(page);
  expect((await page.request.put(`/api/sak/beeld/${sr}/aan`, { data: { aan: true } })).ok()).toBe(true);
  startCamera(); startMediadienst();
  await page.goto(`/sak/beeld?project=${sr}`);
  await expect(page.locator('[data-mediadienst="kwijt"]')).toHaveCount(0, { timeout: 25_000 });
  zendCamera();

  const naam = `Ingang Reolink ${randomUUID().slice(0, 4)}`;
  await page.getByRole('button', { name: 'Camera toevoegen' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Camera toevoegen' });
  await dlg.locator('[data-manier="kastje"]').click();
  const form = dlg.locator('[data-kastje-form]');
  await expect(form.locator('[data-kastje-niet-klaar]')).toHaveCount(0);
  await form.getByLabel('Naam (staat op de tegel)').fill(naam);
  await form.getByLabel('Positie').fill('Hek noord');
  await expect(form.getByLabel('Merk')).toHaveValue('reolink');
  await form.getByLabel('IP-adres van de camera').fill('127.0.0.1');
  await form.getByLabel('RTSP-poort').fill('28554');
  await expect(form.getByLabel('Stream')).toHaveValue('h264Preview_01_main');
  await form.getByLabel('Wachtwoord van de camera').fill(CAM_WW);
  // Nog geen kastje (of een van een eerdere run): een nieuw kastje, de sleutel staat er één keer.
  const kastjeNaam = `Kastje e2e ${randomUUID().slice(0, 4)}`;
  await form.getByLabel(/nieuw kastje|maak er een/i).fill(kastjeNaam);
  await form.locator('[data-kastje-maken]').click();
  const starten = await form.locator('[data-kastje-starten]').innerText();
  const sleutel = /--sleutel (\S+)/.exec(starten)![1];
  expect(sleutel).toMatch(/^kastje_/);
  await expect(form.locator('[data-kastje-sleutel]')).toContainText('/api/beeld/kastje.py');
  await page.screenshot({ path: 'test-results/kastje-camera-toevoegen.png' });
  await form.locator('[data-kastje-toevoegen]').click();

  // Daarna: wat je in de Reolink aanzet, en het kastje nog nooit verbonden.
  const inst = dlg.locator(`[data-camera-instellen="${naam}"]`);
  await expect(inst.locator('[data-merk-stappen]')).toContainText('Zet RTSP aan');
  await expect(inst.locator('[data-kastje-online="nee"]')).toContainText('nog nooit verbonden');
  // Het wachtwoord komt nergens terug.
  expect(await page.content()).not.toContain(CAM_WW);

  startKastje(sleutel);
  await expect(inst.locator('[data-kastje-online="ja"]')).toBeVisible({ timeout: 20_000 });
  await inst.locator('[data-test-verbinding]').click();
  await expect(inst.locator('[data-test-uitslag="ok"]')).toContainText('1280×720', { timeout: 30_000 });
  await expect(inst.locator('[data-test-uitslag="ok"]')).toContainText('H264');
  await expect(inst.locator('[data-kastje-stand="zendt"]')).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'test-results/kastje-test-verbinding.png' });
  await inst.getByRole('button', { name: 'Klaar' }).click();

  // Het beeld komt live binnen via het kastje (SRT met wachtwoord), en de meldkamer kijkt.
  const tegel = page.locator(`[data-tegel="${naam}"]`).first();
  await expect(tegel).toHaveAttribute('data-live', 'true', { timeout: 30_000 });
  await tegel.getByRole('button', { name: 'Kijken' }).click();
  const video = tegel.locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBe(1280);
  await page.screenshot({ path: 'test-results/kastje-live.png' });
  expect(kastjeLog, 'het wachtwoord van de camera hoort niet in de log van het kastje').not.toContain(CAM_WW);

  // Een camera met een fout wachtwoord: rood met de reden, op Beeld en in Bediening; Test verbinding zegt het.
  const fout = `Zaal fout ww ${randomUUID().slice(0, 4)}`;
  const kid = (await (await page.request.get(`/api/sak/beeld/${sr}`)).json()).bronnen.find((x: { naam: string }) => x.naam === naam).kastje.id;
  const fb = await (await page.request.post(`/api/sak/beeld/${sr}/bronnen`, { data: { naam: fout, soort: 'vast', positie: 'Zaal', geluid: false,
    lan: { kastjeId: kid, merk: 'reolink', adres: '127.0.0.1', poort: 28554, pad: 'h264Preview_01_main', gebruiker: 'sak', wachtwoord: 'fout' } } })).json();
  expect((await page.request.post(`/api/sak/beeld/bronnen/${fb.id}/test`)).ok()).toBe(true);
  await page.goto(`/sak/bediening?project=${sr}&deel=beeld`);
  const kastjes = page.getByRole('region', { name: 'Camerakastjes' });
  const mijn = kastjes.locator(`[data-kastje="${kastjeNaam}"]`);
  await expect(mijn.locator('[data-kastje-staat="verbonden"]')).toBeVisible();
  const rij = mijn.locator(`[data-kastje-camera="${fout}"]`);
  await expect(rij.locator('[data-kastje-camera-stand="fout"]')).toContainText('wachtwoord', { timeout: 30_000 });
  await rij.getByRole('button', { name: 'Instellen en testen' }).click();
  await expect(rij.locator('[data-test-uitslag="fout"]')).toContainText('weigert de gebruikersnaam of het wachtwoord', { timeout: 30_000 });
  await expect(mijn.locator(`[data-kastje-camera="${naam}"] [data-kastje-camera-stand="zendt"]`)).toBeVisible();
  await page.screenshot({ path: 'test-results/kastje-bediening.png', fullPage: true });
  await page.goto(`/sak/beeld?project=${sr}`);
  // Ook als de groep "Zonder beeld" dicht is, staat de storing er in rood.
  await expect(page.locator('[data-stil-storing]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(`[data-tegel="${fout}"] [data-tegel-kastje="fout"]`).first()).toContainText('wachtwoord', { timeout: 15_000 });

  // Op de telefoon past het formulier.
  const tel = await browser.newPage({ storageState: await page.context().storageState(), viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
  await tel.goto(`/sak/beeld?project=${sr}`);
  await tel.getByRole('button', { name: 'Camera toevoegen' }).first().click();
  await tel.locator('[data-manier="kastje"]').click();
  await expect(tel.locator('[data-kastje-form]')).toBeVisible();
  await past(tel, 'kastjeformulier op de telefoon');
  await tel.screenshot({ path: 'test-results/kastje-telefoon.png', fullPage: true });
  await tel.close();

  // Intrekken: het kastje is eruit en de beeldcontrole haalt het beeld eraf.
  expect((await page.request.post(`/api/sak/beeld/kastjes/${kid}/intrekken`)).ok()).toBe(true);
  await expect(tegel).toHaveAttribute('data-live', 'false', { timeout: 30_000 });
  expect(fouten).toEqual([]);
});
