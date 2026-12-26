import { test, expect, chromium } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, mkMenu } from './helpers';

// Camerabeeld en bodycams, fase 1 (beeld.py, 24-12-2026). De SAK-server draagt geen
// beeld: een echte MediaMTX op localhost doet dat, met tools/mediadienst/mediamtx.yml
// op andere poorten. Zonder MEDIAMTX (pad naar het programma) en ffmpeg test dit
// alleen de standen zonder beeld; met beide ook live beeld in de browser.
// De poorten passen bij BEELD_ADRES/BEELD_API in playwright.api.config.ts.

const MTX = process.env.MEDIAMTX;
const GEHEIM = 'e2e-beeld-geheim';
let mtx: ChildProcess | null = null, ff: ChildProcess | null = null, knipper: ChildProcess | null = null, zoeker: ChildProcess | null = null;

// Nep-taalmodel in de OpenAI-vorm voor zoeken met AI (beeld_ai.py): het eerste beeld "past sterk",
// de rest niet. Het kijkt niet echt; de test gaat over de keten en het scherm, niet over het model.
let nepAi: Server | null = null;
const aiVragen: { beelden: number; plaatjes: number }[] = [];
const spraakVragen: string[] = [];
function startNepAi(): Promise<string> {
  nepAi = createServer((req, res) => {
    let lijf = '';
    req.on('data', d => { lijf += d; });
    req.on('end', () => {
      // Nep-spraakherkenner (OpenAI-vorm): zoeken op wat er gezegd wordt.
      if (req.url!.endsWith('/audio/transcriptions')) {
        spraakVragen.push(lijf.includes('audio/mpeg') ? 'mp3' : 'anders');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ text: 'Kan iemand komen? Ik heb hulp nodig bij het hek.' }));
        return;
      }
      const v = JSON.parse(lijf);
      const delen: { type: string; text?: string }[] = v.messages[1].content;
      const nrs = delen.filter(d => d.type === 'text' && d.text!.startsWith('Beeld ')).map(d => Number(d.text!.split(' ')[1]));
      aiVragen.push({ beelden: nrs.length, plaatjes: delen.filter(d => d.type === 'image_url').length });
      const antwoord = { beelden: nrs.map((n, i) => ({ nr: n, past: aiVragen.length === 1 && i === 0 ? 'sterk' : 'nee',
        waarom: aiVragen.length === 1 && i === 0 ? 'midden in beeld: rode jas' : '' })) };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(antwoord) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 4700, completion_tokens: 300 } }));
    });
  });
  return new Promise(r => nepAi!.listen(0, '127.0.0.1', () => { const a = nepAi!.address(); r(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/v1`); }));
}

// Nep-objectopslag (S3) op 8016: PUT bewaart, GET geeft terug, met de kop die SAK in de link zette.
const opslag = new Map<string, Buffer>();
let s3: Server | null = null;
function startOpslag() {
  s3 = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (req.method === 'PUT') {
      const delen: Buffer[] = [];
      req.on('data', d => delen.push(d));
      req.on('end', () => { opslag.set(u.pathname, Buffer.concat(delen)); res.end(); });
    } else if (req.method === 'GET' && opslag.has(u.pathname)) {
      res.setHeader('Content-Type', u.searchParams.get('response-content-type') ?? 'video/mp4');
      const cd = u.searchParams.get('response-content-disposition');
      if (cd) res.setHeader('Content-Disposition', cd);
      res.end(opslag.get(u.pathname));
    } else if (req.method === 'DELETE') { opslag.delete(u.pathname); res.statusCode = 204; res.end(); }
    else { res.statusCode = 404; res.end(); }
  }).listen(8016, '127.0.0.1');
}
function startMediadienst() {
  const yml = readFileSync('../../tools/mediadienst/mediamtx.yml', 'utf8')
    .replace('127.0.0.1:9997', '127.0.0.1:8015').replace('127.0.0.1:8889', '127.0.0.1:8014').replace('127.0.0.1:9996', '127.0.0.1:8017')
    .replace('rtspAddress: :8554', 'rtspAddress: :18554').replace('rtmpAddress: :1935', 'rtmpAddress: :11935')
    .replace('srtAddress: :8890', 'srtAddress: :18890').replaceAll(':8189', ':18189')
    // Opnemen: stukken van 4 s in /tmp, met het echte opslaan.sh.
    .replace('recordPath: /opnames/', 'recordPath: /tmp/sak-e2e-opnames/').replace('recordSegmentDuration: 60s', 'recordSegmentDuration: 4s')
    .replace('sh /opslaan.sh', `sh ${resolve('../../tools/mediadienst/opslaan.sh')}`);
  rmSync('/tmp/sak-e2e-opnames', { recursive: true, force: true });
  mkdirSync('/tmp/sak-e2e-opnames');
  writeFileSync('/tmp/sak-e2e-mediamtx.yml', yml);
  knipper = spawn('sh', [resolve('../../tools/mediadienst/knippen.sh')], {
    stdio: 'ignore', env: { ...process.env, SAK_ADRES: 'http://127.0.0.1:8012', BEELD_SLEUTEL: GEHEIM, KNIP_WACHT: '1' } });
  zoeker = spawn('sh', [resolve('../../tools/mediadienst/zoekbeelden.sh')], {
    stdio: 'ignore', env: { ...process.env, SAK_ADRES: 'http://127.0.0.1:8012', BEELD_SLEUTEL: GEHEIM, KNIP_WACHT: '1' } });
  mtx = spawn(MTX!, ['/tmp/sak-e2e-mediamtx.yml'], {
    stdio: 'ignore',
    env: { ...process.env, SAK_ADRES: 'http://127.0.0.1:8012', BEELD_SLEUTEL: GEHEIM,
      MTX_AUTHHTTPADDRESS: `http://127.0.0.1:8012/api/beeld/toegang?dienst=${GEHEIM}` },
  });
}

test.afterAll(() => { ff?.kill('SIGKILL'); mtx?.kill('SIGKILL'); knipper?.kill('SIGKILL'); zoeker?.kill('SIGKILL'); s3?.close(); nepAi?.close(); });

test('beeld · aan, bodycam toevoegen, live in goud, kijken, stoppen en een dode mediadienst', async ({ page }) => {
  test.setTimeout(240_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const sr = await sineRegno(page);
  await page.goto(`/sak/meldkamer?project=${sr}`);
  await mkMenu(page, 'Live');
  await page.locator('[data-link-beeld]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/beeld\\?project=${sr}`));

  // Standaard uit, en dat staat er in woorden. De schakelaar staat in Bediening, niet op Beeld.
  await expect(page.getByRole('region', { name: 'Camerabeeld aan of uit' })).toHaveCount(0);
  await page.locator('[data-naar-bediening]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/bediening\\?project=${sr}&deel=beeld`));
  const aan = page.getByRole('region', { name: 'Camerabeeld aan of uit' }).getByRole('checkbox');
  await expect(aan).toBeEnabled();
  if (await aan.isChecked()) {
    await aan.uncheck(); await expect(aan).not.toBeChecked();
    await page.locator('[data-terug-naar-beeld]').click();
    await expect(page.locator('[data-beeld-uit]')).toContainText('Bediening');
    await page.locator('[data-naar-bediening]').click();
  }
  await aan.check();
  await expect(aan).toBeChecked();
  await page.locator('[data-terug-naar-beeld]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/beeld\\?project=${sr}`));

  // Geen mediadienst die antwoordt: rood "Beeld kwijt", nooit een rustig leeg scherm.
  await expect(page.locator('[data-mediadienst="kwijt"]')).toContainText('Beeld kwijt');

  // Een bodycam: de sleutel staat er één keer.
  const naam = 'Bodycam B-' + randomUUID().slice(0, 4);
  await page.locator('[data-camera-toevoegen]').click();
  const dialoog = page.getByRole('dialog', { name: 'Camera toevoegen' });
  await dialoog.locator('[data-manier="vast"]').click();
  await dialoog.getByLabel('Soort bron').selectOption('bodycam');
  await dialoog.getByLabel('Naam nieuwe bron').fill(naam);
  await dialoog.getByLabel('Positie').fill('Podium A');
  await dialoog.getByRole('button', { name: 'Bron toevoegen' }).click();
  const zend = page.locator('[data-zendgegevens]');
  await expect(zend).toContainText(`Zendgegevens voor ${naam}`);
  const sleutel = (await zend.locator('code').first().textContent())!.trim();
  expect(sleutel).toMatch(/^beeld_/);
  await expect(zend).toContainText('rtsp://sak:');
  await zend.getByRole('button', { name: 'Ik heb hem opgeslagen' }).click();
  await expect(dialoog).toHaveCount(0);
  await expect(page.locator(`[data-tegel="${naam}"]`)).toBeVisible();
  const bron = (await (await page.request.get(`/api/sak/beeld/${sr}`)).json()).bronnen.find((x: { naam: string }) => x.naam === naam);

  if (MTX) {
    startOpslag();
    startMediadienst();
    await expect(page.locator('[data-mediadienst="kwijt"]')).toHaveCount(0, { timeout: 25_000 });
    // De bodycam gaat aan: een testbeeld via RTSP met de zendsleutel.
    ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=15',
      '-f', 'lavfi', '-i', 'sine=frequency=440',     // een bodycam die zelf geluid meestuurt
      '-c:a', 'aac', '-b:a', '64k', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '15',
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
    await page.locator('[data-camera-toevoegen]').click();
    await dialoog.locator('[data-manier="link"]').click();
    await expect(dialoog.getByLabel('Soort bron')).toHaveCount(0);
    await dialoog.getByLabel('Naam nieuwe bron').fill(tnaam);
    await dialoog.getByRole('button', { name: 'Bron toevoegen' }).click();
    const link = await page.locator('[data-zendgegevens] a', { hasText: 'Telefoon als camera' }).getAttribute('href');
    expect(link).toContain('/sak/beeld/zenden#');
    // Voor een telefoon alleen de link; sleutel en adressen staan weggevouwen.
    await expect(page.locator('[data-zendgegevens]')).toContainText(`Link voor ${tnaam}`);
    await expect(page.locator('[data-zendgegevens] details')).not.toHaveAttribute('open', '');
    await page.locator('[data-zendgegevens]').getByRole('button', { name: 'Klaar' }).click();
    const tel = await chromium.launch({ ...(process.env.CHROMIUM_PAD ? { executablePath: process.env.CHROMIUM_PAD } : { channel: 'chrome' }),
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    const tp = await (await tel.newContext({ permissions: ['camera', 'microphone'] })).newPage();
    await tp.goto(link!);
    // De microfoon is een keuze bij elke start.
    await expect(tp.getByText('Mag de microfoon mee?')).toBeVisible();
    await tp.getByRole('button', { name: 'Start met geluid' }).click();
    await expect(tp.locator('[data-zend-stand="live"]')).toContainText('je deelt beeld en geluid', { timeout: 20_000 });
    await expect(tp.locator('[data-geluid-zender="aan"]')).toContainText('Microfoon aan');
    await tp.screenshot({ path: 'test-results/beeld-telefoon.png' });
    // Tijdens het filmen: geen knop om het geluid uit te zetten, en een tik stopt niets.
    await expect(tp.getByRole('button', { name: /microfoon|geluid/i })).toHaveCount(0);
    await tp.locator('[data-stoppen]').click();
    await expect(tp.locator('[data-zend-stand="live"]')).toBeVisible();
    const ttegel = page.locator(`[data-tegel="${tnaam}"]`).first();
    await expect(ttegel).toHaveAttribute('data-live', 'true', { timeout: 20_000 });
    await ttegel.getByRole('button', { name: 'Kijken' }).click();
    await expect.poll(() => ttegel.locator('video').evaluate(v => (v as HTMLVideoElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0.5);
    // Geluid: standaard stil in de meldkamer; meeluisteren is een eigen klik.
    await expect(ttegel.locator('[data-geluid="stil"]')).toBeVisible({ timeout: 10_000 });
    expect(await ttegel.locator('video').evaluate(v => (v as HTMLVideoElement).muted)).toBe(true);
    await ttegel.getByRole('button', { name: 'Luister mee' }).click();
    await expect(ttegel.locator('[data-geluid="aan"]')).toBeVisible();
    expect(await ttegel.locator('video').evaluate(v => (v as HTMLVideoElement).muted)).toBe(false);
    await tp.waitForTimeout(5000);     // een paar stukken opnemen
    // Terugspoelen tijdens live: 30 s terug, beeld van de schijf van de beeldserver, dan terug naar live.
    await expect(ttegel.locator('[data-opslag="ok"]')).toBeVisible({ timeout: 20_000 });
    await ttegel.getByRole('button', { name: 'Terugspoelen' }).click();
    await ttegel.getByRole('button', { name: '30 s' }).click();
    await expect(ttegel.locator('[data-terug]')).toContainText('Teruggespoeld');
    await expect.poll(() => ttegel.locator('[data-terug-video]').evaluate(v => (v as HTMLVideoElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(1);
    await expect(ttegel.locator('[data-terug-fout]')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/beeld-terug.png' });
    await ttegel.locator('[data-naar-live]').click();
    await expect(ttegel.locator('[data-terug]')).toHaveCount(0);
    await expect.poll(() => ttegel.locator('video').evaluate(v => (v as HTMLVideoElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0.5);
    // Stoppen: twee seconden vasthouden.
    const stopknop = tp.locator('[data-stoppen]');
    await stopknop.hover();
    await tp.mouse.down();
    await tp.waitForTimeout(2600);
    await tp.mouse.up();
    await expect(tp.locator('[data-zend-stand="klaar"]')).toBeVisible();
    // Opnieuw starten vraagt opnieuw; zonder geluid is alleen beeld.
    await tp.getByRole('button', { name: 'Start zonder geluid' }).click();
    await expect(tp.locator('[data-zend-stand="live"]')).toContainText('je deelt alleen beeld', { timeout: 20_000 });
    await expect(tp.locator('[data-geluid-zender]')).toHaveCount(0);

    // Personeel: één knop op de eigen telefoon, geen bron of link van de meldkamer nodig.
    const mnaam = 'Mo ' + randomUUID().slice(0, 4);
    const mw = maakAccount(mnaam, 'personeel');
    python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Podium B"))`, mw.email);
    const mp = await (await tel.newContext({ permissions: ['camera', 'microphone'], viewport: { width: 402, height: 874 } })).newPage();
    mp.on('pageerror', e => fouten.push(e.message));
    await inloggen(mp, mw, '/sak/mobiel');
    await expect(mp).toHaveURL(/\/sak\/mobiel/);
    await mp.locator('[data-beeld-knop]').getByRole('button', { name: 'Live met geluid' }).click();
    await expect(mp.locator('[data-zelf-zenden] [data-zend-stand="live"]')).toContainText('je deelt beeld en geluid', { timeout: 20_000 });
    await mp.screenshot({ path: 'test-results/beeld-personeel.png' });
    // In de meldkamer verschijnt hij vanzelf, met zijn naam en post.
    await page.goto(`/sak/meldkamer?project=${sr}`);
    const mstrook = page.locator(`[data-strook-beeld="Telefoon ${mnaam}"]`);
    await expect(mstrook).toContainText('live', { timeout: 20_000 });
    await expect(mstrook).toContainText('Podium B');
    // En in de mobiele meldkamer: een rij Beeld die naar de tegels leidt.
    await page.goto(`/sak/meldkamer/mobiel?project=${sr}`);
    await expect(page.locator('[data-beeld-mobiel]')).toContainText('live', { timeout: 20_000 });
    await page.locator('[data-beeld-mobiel]').click();
    await expect(page).toHaveURL(/van=mobiel/);
    await expect(page.locator(`[data-tegel="Telefoon ${mnaam}"]`).first()).toHaveAttribute('data-live', 'true');
    await expect(page.locator('[data-muur-openen]')).toHaveCount(0);

    // QR-code: wie scant, typt een naam en zendt; intrekken haalt hem eraf.
    await page.goto(`/sak/beeld?project=${sr}`);
    await page.locator('[data-camera-toevoegen]').click();
    await dialoog.locator('[data-manier="qr"]').click();
    const qrv = dialoog.getByRole('region', { name: 'QR-code voor dit evenement' });
    const qnaam = 'Ingang ' + randomUUID().slice(0, 4);
    await qrv.getByLabel('Naam QR-code').fill(qnaam);
    const [qantw] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(`/api/sak/beeld/${sr}/qr`) && r.request().method() === 'POST'),
      qrv.getByRole('button', { name: 'Maak QR-code' }).click()]);
    const qlink = (await qantw.json()).link as string;
    await expect(qrv.locator('[data-qr-nieuw] img')).toBeVisible();
    expect(await qrv.locator('[data-qr-nieuw] img').evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(100);
    await page.screenshot({ path: 'test-results/beeld-qr.png' });
    const qp = await (await tel.newContext({ permissions: ['camera', 'microphone'], viewport: { width: 402, height: 874 } })).newPage();
    qp.on('pageerror', e => fouten.push(e.message));
    await qp.goto(qlink);
    await qp.getByLabel('Je naam').fill('Lisa');
    await qp.getByRole('button', { name: 'Verder' }).click();
    await qp.getByRole('button', { name: 'Start met geluid' }).click();
    await expect(qp.locator('[data-zend-stand="live"]')).toBeVisible({ timeout: 20_000 });
    const qbron = `Lisa (QR ${qnaam})`;
    await expect(page.locator(`[data-tegel="${qbron}"]`).first()).toHaveAttribute('data-live', 'true', { timeout: 20_000 });
    await qrv.getByRole('button', { name: 'Klaar' }).click();
    await qrv.locator(`[data-qr="${qnaam}"]`).getByRole('button', { name: 'Intrekken' }).click();
    await expect(qrv.locator(`[data-qr="${qnaam}"]`)).toHaveCount(0);
    await dialoog.getByRole('button', { name: 'Sluiten' }).click();
    await expect(dialoog).toHaveCount(0);
    // De mediadienst gooit hem eraf (volgende controle), en opnieuw verbinden mag niet meer.
    await expect.poll(async () => (await (await page.request.get(`/api/sak/beeld/${sr}`)).json()).bronnen
      .find((x: { naam: string }) => x.naam === qbron)?.live, { timeout: 30_000 }).toBe(false);
    await tel.close();

    // Bediening (Boaz 25-12-2026): per camera een compacte rij, zoeken, en meerdere tegelijk uitzetten.
    await page.locator('[data-naar-bediening]').click();
    const cams = page.getByRole('region', { name: "Camera's" });
    await expect(cams.locator(`[data-bediening-bron="${naam}"] [data-bron-stand="Live"]`)).toBeVisible({ timeout: 20_000 });
    await expect(cams.locator(`[data-bediening-bron="${qbron}"] [data-via-qr]`)).toContainText('naam niet gecontroleerd');
    await expect(page.locator('[data-dienst-stand="ok"]')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Beeld opslaan' })).toContainText('Beeld van dit evenement opslaan');
    await cams.getByLabel('Zoek camera').fill(naam);
    await expect(cams.locator('[data-bediening-bron]')).toHaveCount(1);
    await cams.getByLabel('Zoek camera').fill('');
    await cams.getByLabel(`Kies ${naam}`).check();
    await cams.getByLabel(`Kies ${tnaam}`).check();
    await expect(cams.locator('[data-kiesbalk="2"]')).toContainText("2 camera's gekozen");
    await page.screenshot({ path: 'test-results/bediening-computer.png', fullPage: true });
    await cams.locator('[data-kiesbalk]').getByRole('button', { name: 'Uit', exact: true }).click();
    await expect(page.locator('[data-bediening-melding="ok"]')).toContainText("2 camera's uit");
    await expect(cams.getByRole('switch', { name: `${naam}: Aan` })).toHaveAttribute('aria-checked', 'false');
    await expect(cams.locator(`[data-bediening-bron="${naam}"] [data-bron-stand="Uit"]`)).toBeVisible();
    // Een lopende uitzending gaat er meteen af; op Beeld staat de tegel op "Uit" in woorden.
    await expect.poll(async () => (await (await page.request.get(`/api/sak/beeld/${sr}`)).json()).bronnen
      .find((x: { naam: string }) => x.naam === naam)?.live, { timeout: 30_000 }).toBe(false);
    await page.locator('[data-terug-naar-beeld]').click();
    await expect(page.locator(`[data-tegel="${naam}"] [data-tegel-stand="uit"]`)).toContainText('uitgezet in Bediening');
    await expect(page.locator('[data-uitgezet]')).toBeVisible();
    await page.locator('[data-naar-bediening]').click();
    await cams.getByRole('switch', { name: `${naam}: Aan` }).click();
    await expect(cams.getByRole('switch', { name: `${naam}: Aan` })).toHaveAttribute('aria-checked', 'true');
    await cams.getByRole('switch', { name: `${tnaam}: Aan` }).click();
    await expect(cams.getByRole('switch', { name: `${tnaam}: Aan` })).toHaveAttribute('aria-checked', 'true');
    // Op een telefoon (mobiele meldkamer): dezelfde rijen, onder elkaar.
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: 402, height: 874 });
    await page.screenshot({ path: 'test-results/bediening-telefoon.png', fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
    await page.locator('[data-terug-naar-beeld]').click();
    await page.screenshot({ path: 'test-results/beeld-telefoon.png', fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
    await page.setViewportSize(vp);
    await page.screenshot({ path: 'test-results/beeld-computer.png', fullPage: true });

    // De bodycam stopt: "Geen beeld" in woorden.
    ff.kill('SIGKILL'); ff = null;
    await page.goto(`/sak/beeld?project=${sr}`);
    await expect(page.locator(`[data-tegel="${naam}"] [data-tegel-stand="geen beeld"]`)).toContainText('de bodycam neemt nu niet op', { timeout: 25_000 });

    // Opgeslagen: per stuk in de objectopslag, te downloaden.
    await page.getByRole('region', { name: 'Opnames' }).getByLabel('Zoek een camera').fill(naam);
    const rij = page.locator(`[data-bron="${naam}"]`);
    await rij.getByRole('button', { name: 'Opnames' }).click();
    const klaar = rij.locator('[data-opname="klaar"]').first();
    await expect(klaar).toBeVisible({ timeout: 20_000 });
    await expect(rij.locator('[data-opname="mislukt"]')).toHaveCount(0);
    const href = await klaar.getByRole('link', { name: 'Download' }).getAttribute('href');
    const d = await page.request.get(href!);
    expect(d.status()).toBe(200);
    expect(d.headers()['content-disposition']).toMatch(/attachment; filename="Bodycam-B-[0-9a-f]{4}_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.mp4"/);
    const mp4 = await d.body();
    expect(mp4.length).toBeGreaterThan(1000);
    expect(mp4.subarray(4, 8).toString()).toBe('ftyp');      // een echte mp4, geen foutpagina
    // De bodycam stuurde geluid mee; in de opslag staat alleen beeld.
    writeFileSync('/tmp/sak-e2e-download.mp4', mp4);
    const sporen = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', '/tmp/sak-e2e-download.mp4']).toString().trim();
    expect(sporen).toBe('video');
    // Datum en tijd zitten in het bestand zelf, volgens de klok van de beeldserver: binnen een paar minuten van nu.
    const gemaakt = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=creation_time', '-of', 'csv=p=0', '/tmp/sak-e2e-download.mp4']).toString().trim();
    expect(Math.abs(Date.parse(gemaakt) - Date.now())).toBeLessThan(5 * 60_000);
    const opn = (await (await page.request.get(`/api/sak/beeld/bronnen/${bron.id}/opnames`)).json()).opnames.find((o: { id: string }) => href!.includes(o.id));
    // De mp4 bewaart hele seconden.
    expect(Math.abs(Date.parse(gemaakt) - Date.parse(opn.begin))).toBeLessThan(1000);
    // Bekijken in de app, zonder te downloaden (Boaz: "we kunnen de beelden niet bekijken in de app").
    await klaar.getByRole('button', { name: 'Bekijk' }).click();
    const speler = rij.locator('video[data-afspelen]');
    await expect(speler).toBeVisible();
    await expect.poll(() => speler.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await speler.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    await expect(rij.locator('[data-afspelen="stuk"]')).toHaveCount(0);
    // Rustig beeld: de speler vraagt zelf een gestabiliseerde kopie, speelt intussen het origineel,
    // en schakelt over zodra hij klaar is. Het origineel blijft te kiezen.
    await expect(rij.locator('[data-rustig-stand="klaar"]')).toBeVisible({ timeout: 60_000 });
    await expect(speler).toHaveAttribute('data-beeld', 'rustig');
    await expect.poll(() => speler.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await speler.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    await rij.getByRole('group', { name: 'Rustig of origineel' }).getByRole('button', { name: 'Origineel' }).click();
    await expect(speler).toHaveAttribute('data-beeld', 'origineel');
    await rij.getByRole('group', { name: 'Rustig of origineel' }).getByRole('button', { name: 'Rustig' }).click();
    await expect(speler).toHaveAttribute('data-beeld', 'rustig');
    // Niet in de lijst met knipsels: de kopie hoort bij de speler.
    await expect(rij.locator('[data-knippen] [data-soort="rustig"]')).toHaveCount(0);
    // Zoomen en een foto van het moment waar je staat.
    await rij.getByRole('button', { name: 'Inzoomen' }).click();
    await expect(rij.locator('[data-zoom="2"]')).toBeVisible();
    await rij.locator('[data-zoom]').click({ position: { x: 20, y: 20 } });
    expect(await speler.evaluate((v: HTMLVideoElement) => v.style.transformOrigin)).not.toBe('50% 50%');
    await rij.getByRole('button', { name: 'Uitzoomen' }).click();
    await expect(rij.locator('[data-zoom="1"]')).toBeVisible();
    await rij.getByRole('button', { name: 'Foto van dit moment' }).click();
    await expect(rij.locator('[data-foto-stand="ok"]')).toBeVisible();
    await expect(rij.locator('[data-knippen] [data-knipsel="klaar"][data-soort="foto"]').first()).toBeVisible({ timeout: 30_000 });
    await klaar.getByRole('button', { name: 'Sluit' }).click();
    await expect(speler).toHaveCount(0);
    // De hele opname als één bestand, en een foto; de beeldserver maakt ze (knippen.sh).
    const knip = rij.locator('[data-knippen]');
    await knip.getByRole('button', { name: 'Hele opname' }).click();
    await knip.getByRole('button', { name: 'Maak video van dit stuk' }).click();
    const kv = knip.locator('[data-knipsel="klaar"][data-soort="video"]').first();
    await expect(kv).toBeVisible({ timeout: 30_000 });
    const kd = await page.request.get((await kv.getByRole('link', { name: 'Download' }).getAttribute('href'))!);
    expect(kd.headers()['content-disposition']).toMatch(/filename="Bodycam-B-[0-9a-f]{4}_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_tot_\d{2}-\d{2}-\d{2}\.mp4"/);
    writeFileSync('/tmp/sak-e2e-hele.mp4', await kd.body());
    const heleDuur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', '/tmp/sak-e2e-hele.mp4']).toString().trim());
    expect(heleDuur).toBeGreaterThan(8);          // meer dan twee stukken van 4 s, aan elkaar
    expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=creation_time', '-of', 'csv=p=0', '/tmp/sak-e2e-hele.mp4']).toString().trim()).not.toBe('');
    // Rustige kopie: de beeldserver stabiliseert (vidstab) een eigen kopie; het origineel blijft.
    await knip.getByRole('button', { name: 'Maak rustige kopie' }).click();
    const kr = knip.locator('[data-knipsel="klaar"][data-soort="rustig"]').first();
    await expect(kr).toBeVisible({ timeout: 60_000 });
    await expect(kr).toContainText('Rustige kopie');
    const rd = await page.request.get((await kr.getByRole('link', { name: 'Download' }).getAttribute('href'))!);
    expect(rd.headers()['content-disposition']).toMatch(/_rustig\.mp4"/);
    writeFileSync('/tmp/sak-e2e-rustig.mp4', await rd.body());
    expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=comment', '-of', 'csv=p=0', '/tmp/sak-e2e-rustig.mp4']).toString()).toContain('rustige kopie');
    expect(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', '/tmp/sak-e2e-rustig.mp4']).toString().trim())).toBeGreaterThan(8);
    await knip.getByRole('button', { name: 'Foto op het begintijdstip' }).click();
    const kf = knip.locator('[data-knipsel="klaar"][data-soort="foto"]').first();
    await expect(kf).toBeVisible({ timeout: 30_000 });
    const foto = await (await page.request.get((await kf.getByRole('link', { name: 'Download' }).getAttribute('href'))!)).body();
    expect(foto.subarray(0, 2).toString('hex')).toBe('ffd8');       // een echte jpg
    await kf.getByRole('button', { name: 'Bekijk' }).click();
    await expect.poll(() => kf.locator('img[data-knipsel-foto]').evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 10_000 }).toBeGreaterThan(0);
    writeFileSync('test-results/beeld-foto.jpg', foto);
    await expect(knip.locator('[data-knipsel="mislukt"]')).toHaveCount(0);

    // Zoeken met AI in de opnames: aanzetten (beheerder), signalement, schatting, de beeldserver leest
    // de beelden uit (zoekbeelden.sh), het (nep)model kijkt, de treffer is goud tot een mens oordeelt.
    const aiAdres = await startNepAi();
    process.env.SAK_SLEUTEL ??= 'e2e-hoofdsleutel-alleen-voor-de-tests-0123456789';
    python(`from sak_api.sleutels import versleutel
from sak_api.db import pool
import sys
with pool().connection() as c:
    for naam, w in (("AI_AANBIEDER", "eigen"), ("AI_MODEL", "testmodel"), ("AI_EIGEN_ADRES", sys.argv[1]),
                    ("SPRAAK_AANBIEDER", "eigen"), ("SPRAAK_ADRES", sys.argv[1])):
        n, g, v = versleutel(naam, w)
        c.execute("insert into sak.sleutel (naam, nonce, versleuteld, hoofdsleutel, laatste, lengte) values (%s, %s, %s, %s, '', %s)"
                  " on conflict (naam) do update set nonce = excluded.nonce, versleuteld = excluded.versleuteld, hoofdsleutel = excluded.hoofdsleutel",
                  (naam, n, g, v, len(w)))`, aiAdres);
    try {
      const paneel = page.locator('[data-beeld-ai]');
      await page.request.put(`/api/sak/beeld/${sr}/ai`, { data: { aan: false } });     // een eerdere run in dezelfde database
      await page.reload();
      await expect(paneel.locator('[data-ai="uit"]')).toContainText('Bediening', { timeout: 15_000 });
      // Aanzetten gebeurt in Bediening, met dezelfde bevestiging als eerst.
      await page.locator('[data-naar-bediening]').click();
      const aiv = page.getByRole('region', { name: 'AI in beeld' });
      await aiv.getByRole('button', { name: 'Aanzetten…' }).click();
      await aiv.getByRole('button', { name: 'Zet AI in beeld aan' }).click();
      await expect(aiv.locator('[data-ai="aan"]')).toBeVisible();
      await page.locator('[data-terug-naar-beeld]').click();
      await expect(paneel.locator('[data-ai="aan"]')).toContainText('testmodel', { timeout: 30_000 });   // sleutels.py houdt waarden 15 s vast
      await expect(paneel.locator('[data-ai="aan"] [role="alert"]')).toHaveCount(0, { timeout: 30_000 });
      // Voertuig met (een deel van) een kenteken: de schatting rekent volle breedte; daarna terug naar persoon.
      await paneel.getByRole('radio', { name: 'Voertuig' }).check();
      await paneel.getByLabel('Kenteken').fill('vx-12?-b');
      await expect(paneel.getByLabel('Kenteken')).toHaveValue('VX-12?-B');
      await paneel.getByRole('radio', { name: 'Persoon' }).check();
      const jas = `volwassene, rode jas ${randomUUID().slice(0, 4)}`;     // eigen zoekopdracht, ook in een vuile database
      await paneel.getByLabel('Wie of wat zoek je').fill(jas);
      await paneel.getByLabel('Broek', { exact: true }).selectOption('spijkerbroek');
      await paneel.getByLabel('Indruk').selectOption('vrouw');
      await paneel.getByRole('group', { name: "Camera's" }).getByLabel(naam).check();
      await expect(paneel.locator('[data-ai-schatting]')).toContainText('beelden (elke 5 s)');
      await page.screenshot({ path: 'test-results/beeld-ai-vraag.png' });
      await paneel.getByRole('button', { name: 'Zoek met AI' }).click();
      const opdracht = paneel.locator('[data-zoekopdracht]').filter({ hasText: jas }).first();
      await expect(opdracht).toHaveAttribute('data-zoekopdracht', 'klaar', { timeout: 60_000 });
      await expect(opdracht).toContainText(`indruk: vrouw; broek: spijkerbroek; ${jas}`);
      const treffer = opdracht.locator('[data-treffer="open"]');
      await expect(treffer).toHaveCount(1);
      await expect(treffer).toContainText('midden in beeld: rode jas');
      // Het plaatje is echt uitgelezen uit de opname: een jpg, hooguit 768 breed (nooit opgeblazen).
      await expect.poll(() => treffer.locator('img').evaluate(i => (i as HTMLImageElement).naturalWidth), { timeout: 10_000 }).toBeGreaterThan(300);
      expect(await treffer.locator('img').evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeLessThanOrEqual(768);
      expect(aiVragen.length).toBeGreaterThan(0);
      expect(aiVragen.every(v => v.beelden === v.plaatjes && v.beelden <= 10)).toBe(true);
      await page.screenshot({ path: 'test-results/beeld-ai-treffer.png' });
      await treffer.getByRole('button', { name: 'Klopt', exact: true }).click();
      await expect(opdracht.locator('[data-treffer="klopt"]')).toBeVisible();
      // Plaatjes zonder treffer zijn weg uit de opslag; alleen de treffer staat er nog.
      expect([...opslag.keys()].filter(k => k.includes('/ai/'))).toHaveLength(1);

      // Zoeken op wat er gezegd wordt: alleen camera's waar geluid mag (de telefoon), de beeldserver haalt het
      // geluid eruit als mp3, de herkenner schrijft uit, letterlijk zoeken, en terugluisteren in de app.
      await paneel.getByLabel('Wat wil je').selectOption('gesproken');
      await expect(paneel.getByRole('group', { name: "Camera's" }).getByLabel(naam)).toHaveCount(0);   // bodycam: geen geluid
      const extra = 'w' + randomUUID().slice(0, 6).replace(/[^a-z]/g, 'x');     // eigen zoekopdracht, ook in een vuile database
      await paneel.getByLabel('Welke woorden').fill(`hulp, hek, ${extra}`);
      await paneel.getByRole('group', { name: "Camera's" }).getByLabel(tnaam).check();
      await expect(paneel.locator('[data-ai-schatting]')).toContainText('opnames van een minuut');
      await paneel.getByRole('button', { name: 'Zoek in wat er gezegd wordt' }).click();
      const gezegd = paneel.locator('[data-zoekopdracht][data-soort="gesproken"]').filter({ hasText: `Gezegd: hulp, hek, ${extra}` }).first();
      await expect(gezegd).toHaveAttribute('data-zoekopdracht', 'klaar', { timeout: 60_000 });
      const gt = gezegd.locator('[data-treffer="open"]').first();
      await expect(gt).toContainText('hulp nodig bij het hek');
      expect(spraakVragen.length).toBeGreaterThan(0);
      expect(spraakVragen.every(x => x === 'mp3')).toBe(true);
      await gt.getByRole('button', { name: 'Luister terug' }).click();
      await expect.poll(() => gt.locator('video[data-afspelen]').evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 15_000 }).toBeGreaterThan(0);
      await page.screenshot({ path: 'test-results/beeld-gezegd.png' });
      // Het geluidsbestandje is na het uitschrijven weg.
      expect([...opslag.keys()].filter(k => k.endsWith('.mp3'))).toHaveLength(0);
    } finally {
      await page.request.put(`/api/sak/beeld/${sr}/ai`, { data: { aan: false } });
      python(`from sak_api.db import pool
with pool().connection() as c: c.execute("delete from sak.sleutel where naam in ('AI_AANBIEDER', 'AI_MODEL', 'AI_EIGEN_ADRES', 'SPRAAK_AANBIEDER', 'SPRAAK_ADRES')")`);
    }
    // De telefoon deelde zijn microfoon en de bron mag geluid: daar staat het geluid wél in de opslag.
    const tbron = (await (await page.request.get(`/api/sak/beeld/${sr}`)).json()).bronnen.find((x: { naam: string }) => x.naam === tnaam);
    let tstuk: { id: string } | undefined;
    await expect.poll(async () => {
      // De nieuwste staat bovenaan; de oudste is van de start mét geluid (daarna kwam er een zonder).
      tstuk = [...(await (await page.request.get(`/api/sak/beeld/bronnen/${tbron.id}/opnames`)).json()).opnames].reverse().find((o: { stand: string; duurMs: number }) => o.stand === 'klaar' && o.duurMs > 2000);
      return !!tstuk;
    }, { timeout: 20_000 }).toBe(true);
    writeFileSync('/tmp/sak-e2e-telefoon.mp4', await (await page.request.get(`/api/sak/beeld/opnames/${tstuk!.id}/download`)).body());
    const tsporen = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', '/tmp/sak-e2e-telefoon.mp4']).toString().trim().split('\n').sort();
    expect(tsporen).toEqual(['audio', 'video']);
    // Via Bediening (AI aanzetten) is de pagina opnieuw geladen: de opnames weer openklappen.
    await page.getByRole('region', { name: 'Opnames' }).getByLabel('Zoek een camera').fill(naam);
    if (await rij.getByRole('button', { name: 'Opnames' }).getAttribute('aria-expanded') === 'false') await rij.getByRole('button', { name: 'Opnames' }).click();
    await klaar.getByRole('button', { name: 'Langer bewaren' }).click();
    await expect(rij.locator('[data-opname="klaar"]').first()).toContainText('tot');
    await page.screenshot({ path: 'test-results/beeld-opnames.png' });

    // Zelf wissen (alleen de beheerder, met een bevestiging): één minuut, daarna de hele camera.
    const eerste = rij.locator('[data-opname="klaar"]').first();
    const wisId = await eerste.getAttribute('data-id');
    await eerste.locator('[data-wis-opname]').click();
    await expect(rij.locator('[data-wis-vraag]')).toContainText('niet terug te draaien');
    await rij.locator('[data-wis-vraag]').getByRole('button', { name: 'Ja, wissen' }).click();
    await expect(rij.locator(`[data-id="${wisId}"]`)).toHaveCount(0);
    expect((await page.request.get(`/api/sak/beeld/opnames/${wisId}/download`, { maxRedirects: 0 })).status()).toBe(404);
    await rij.getByRole('button', { name: `Wis al het beeld van ${naam}…` }).click();
    await rij.locator(`[data-wis-alles="al het beeld van ${naam}"]`).getByRole('button', { name: 'Ja, wissen' }).click();
    await expect(rij.locator('[data-gewist]')).toContainText('beeld gewist');
    await page.screenshot({ path: 'test-results/beeld-gewist.png' });

    // Beeld op een eigen scherm: alleen de tegels, zonder beheer.
    const [muur] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-muur-openen]').click()]);
    await expect(muur).toHaveURL(/muur=1/);
    await expect(muur.locator(`[data-tegel="${naam}"]`)).toBeVisible();
    await expect(muur.getByRole('region', { name: 'Bronnen' })).toHaveCount(0);
    await muur.close();

    // De mediadienst valt om: rood, binnen een controle.
    mtx!.kill('SIGKILL'); mtx = null;
    await expect(page.locator('[data-mediadienst="kwijt"]')).toContainText('Beeld kwijt', { timeout: 25_000 });
    // En de tegel zegt niet "geen beeld": SAK weet het dan niet.
    await expect(page.locator(`[data-tegel="${naam}"] [data-tegel-stand="stuk"]`)).toContainText('de mediadienst antwoordt niet');
    await page.screenshot({ path: 'test-results/beeld-kwijt.png' });
  }

  // Opruimen: uit, zodat andere tests geen strook zien.
  await page.goto(`/sak/bediening?project=${sr}&deel=beeld`);
  const aan2 = page.getByRole('region', { name: 'Camerabeeld aan of uit' }).getByRole('checkbox');
  await expect(aan2).toBeEnabled();
  await aan2.uncheck();
  await expect(aan2).not.toBeChecked();
  expect(fouten).toEqual([]);
});
