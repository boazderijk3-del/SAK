import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno } from './helpers';

// BOLO op live beeld (Boaz 26-12-2026; beeld_bolo.py). Een echte MediaMTX (zoals in beeld.spec) met
// twee vaste camera's die een testbeeld zenden, het echte bolo.sh dat live beelden leest, een
// nep-objectopslag en een nep-taalmodel dat alleen "past" zegt bij de camera bij de ingang. De test
// gaat over de keten en de schermen, niet over het model.
const MTX = process.env.MEDIAMTX;
const GEHEIM = 'e2e-beeld-geheim';
const procs: ChildProcess[] = [];
let s3: Server | null = null, nepAi: Server | null = null;
const opslag = new Map<string, Buffer>();
const vragen: string[] = [];

function startOpslag() {
  s3 = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (req.method === 'PUT') {
      const delen: Buffer[] = [];
      req.on('data', d => delen.push(d));
      req.on('end', () => { opslag.set(u.pathname, Buffer.concat(delen)); res.end(); });
    } else if (req.method === 'GET' && opslag.has(u.pathname)) {
      res.setHeader('Content-Type', u.searchParams.get('response-content-type') ?? 'image/jpeg');
      res.end(opslag.get(u.pathname));
    } else if (req.method === 'DELETE') { opslag.delete(u.pathname); res.statusCode = 204; res.end(); }
    else { res.statusCode = 404; res.end(); }
  }).listen(8016, '127.0.0.1');
}

function startNepAi(ingang: string): Promise<string> {
  nepAi = createServer((req, res) => {
    let lijf = '';
    req.on('data', d => { lijf += d; });
    req.on('end', () => {
      const v = JSON.parse(lijf);
      const delen: { type: string; text?: string }[] = v.messages[1].content;
      vragen.push(delen.filter(d => d.type === 'text').map(d => d.text).join('\n'));
      const labels = delen.filter(d => d.type === 'text' && d.text!.startsWith('Beeld '));
      const antwoord = { beelden: labels.map(d => {
        const raak = d.text!.includes(ingang);
        return { nr: Number(d.text!.split(' ')[1]), past: raak ? 'mogelijk' : 'nee', waarom: raak ? 'links bij het hek: zwarte pet en groen trainingsjack' : '' };
      }) };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(antwoord) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 470 * labels.length, completion_tokens: 40 * labels.length } }));
    });
  });
  return new Promise(r => nepAi!.listen(0, '127.0.0.1', () => { const a = nepAi!.address(); r(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/v1`); }));
}

function startMediadienst() {
  const yml = readFileSync('../../tools/mediadienst/mediamtx.yml', 'utf8')
    .replace('127.0.0.1:9997', '127.0.0.1:8015').replace('127.0.0.1:8889', '127.0.0.1:8014').replace('127.0.0.1:9996', '127.0.0.1:8017')
    .replace('rtspAddress: :8554', 'rtspAddress: :18554').replace('rtmpAddress: :1935', 'rtmpAddress: :11935')
    .replace('srtAddress: :8890', 'srtAddress: :18890').replaceAll(':8189', ':18189')
    .replace('record: true', 'record: false');    // opnemen hoort bij beeld.spec; hier alleen live
  writeFileSync('/tmp/sak-e2e-bolo-mediamtx.yml', yml);
  const env = { ...process.env, SAK_ADRES: 'http://127.0.0.1:8012', BEELD_SLEUTEL: GEHEIM };
  // bolo.sh leest van RTSP op 127.0.0.1:8554; in de test zit MediaMTX op 18554.
  const script = readFileSync('../../tools/mediadienst/bolo.sh', 'utf8').replace('127.0.0.1:8554', '127.0.0.1:18554');
  rmSync('/tmp/sak-e2e-bolo', { recursive: true, force: true }); mkdirSync('/tmp/sak-e2e-bolo');
  writeFileSync('/tmp/sak-e2e-bolo/bolo.sh', script);
  procs.push(spawn('sh', ['/tmp/sak-e2e-bolo/bolo.sh'], { stdio: 'ignore', env: { ...env, BOLO_WACHT: '1' } }));
  procs.push(spawn(MTX!, ['/tmp/sak-e2e-bolo-mediamtx.yml'], {
    stdio: 'ignore', env: { ...env, MTX_AUTHHTTPADDRESS: `http://127.0.0.1:8012/api/beeld/toegang?dienst=${GEHEIM}` } }));
}

function zend(sleutel: string, pad: string, kleur: string) {
  procs.push(spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=15`,
    '-vf', `drawbox=c=${kleur}:t=40`, '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '15',
    '-f', 'rtsp', '-rtsp_transport', 'tcp', `rtsp://sak:${sleutel}@127.0.0.1:18554/${pad}`], { stdio: 'ignore' }));
}

test.afterAll(() => { for (const p of procs) p.kill('SIGKILL'); s3?.close(); nepAi?.close(); });

async function past(page: Page, naam: string) {
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scroll, `${naam}: steekt horizontaal uit`).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test('BOLO · uitzetten, AI kijkt mee op live beeld, volgen, aanvullen, Klopt wordt een melding', async ({ page, browser }) => {
  test.skip(!MTX, 'MEDIAMTX ontbreekt: zonder mediadienst geen live beeld');
  test.setTimeout(180_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const sr = await sineRegno(page);
  const ingang = `Ingang Noord ${randomUUID().slice(0, 4)}`, zaal = `Zaal ${randomUUID().slice(0, 4)}`;
  const aiAdres = await startNepAi(ingang);
  process.env.SAK_SLEUTEL ??= 'e2e-hoofdsleutel-alleen-voor-de-tests-0123456789';
  python(`from sak_api.sleutels import versleutel
from sak_api.db import pool
import sys
with pool().connection() as c:
    for naam, w in (("AI_AANBIEDER", "eigen"), ("AI_MODEL", "testmodel"), ("AI_EIGEN_ADRES", sys.argv[1])):
        n, g, v = versleutel(naam, w)
        c.execute("insert into sak.sleutel (naam, nonce, versleuteld, hoofdsleutel, laatste, lengte) values (%s, %s, %s, %s, '', %s)"
                  " on conflict (naam) do update set nonce = excluded.nonce, versleuteld = excluded.versleuteld, hoofdsleutel = excluded.hoofdsleutel",
                  (naam, n, g, v, len(w)))
    # Wat een eerdere run in dezelfde database liet lopen, niet meenemen.
    c.execute("update sak.beeld_bolo set stand = 'gestopt', klaar_op = now() where stand = 'loopt'")`, aiAdres);
  try {
    expect((await page.request.put(`/api/sak/beeld/${sr}/aan`, { data: { aan: true } })).ok()).toBe(true);
    expect((await page.request.put(`/api/sak/beeld/${sr}/ai`, { data: { aan: true } })).ok()).toBe(true);
    const nieuw = async (naam: string, positie: string) =>
      (await (await page.request.post(`/api/sak/beeld/${sr}/bronnen`, { data: { naam, soort: 'vast', positie, dragerId: null, geluid: false } })).json());
    const a = await nieuw(ingang, 'Hek noord'), z = await nieuw(zaal, 'Zaal, achterwand');
    startOpslag();
    startMediadienst();
    // Eerst moet MediaMTX luisteren: een ffmpeg die geen verbinding krijgt, stopt meteen.
    await page.goto(`/sak/beeld?project=${sr}`);
    await expect(page.locator('[data-mediadienst="kwijt"]')).toHaveCount(0, { timeout: 25_000 });
    await page.waitForTimeout(1000);
    zend(a.sleutel, a.pad, 'green'); zend(z.sleutel, z.pad, 'blue');

    await page.goto(`/sak/beeld?project=${sr}`);
    await expect(page.locator(`[data-tegel="${ingang}"]`).first()).toHaveAttribute('data-live', 'true', { timeout: 30_000 });
    await expect(page.locator(`[data-tegel="${zaal}"]`).first()).toHaveAttribute('data-live', 'true', { timeout: 30_000 });

    // De BOLO uitzetten, op de pagina Beeld. Treffers komen in een nieuwe melding.
    const paneel = page.getByRole('region', { name: 'BOLO op live beeld' });
    await expect(paneel.locator('[data-bolo-nieuw]')).toBeVisible({ timeout: 30_000 });   // sleutels.py houdt waarden 15 s vast
    await paneel.locator('[data-bolo-nieuw]').click();
    const signalement = `man, zwarte pet, groen trainingsjack ${randomUUID().slice(0, 4)}`;
    await paneel.getByLabel('Signalement').fill(signalement);
    await paneel.getByLabel('Reden').selectOption('agressor');
    await paneel.getByLabel('Looptijd').selectOption('60');
    const bij = paneel.getByLabel('Treffers horen bij');
    const nieuweMelding = await bij.locator('option[value^="s:"]').first().getAttribute('value');
    await bij.selectOption(nieuweMelding!);
    await expect(paneel.locator('[data-bolo-schatting]')).toContainText('testmodel');
    await page.screenshot({ path: 'test-results/bolo-uitzetten.png' });
    await paneel.getByRole('button', { name: 'BOLO starten' }).click();
    const kaart = paneel.locator(`[data-bolo="${signalement}"]`);
    await expect(kaart).toHaveAttribute('data-bolo-stand', 'loopt');

    // bolo.sh leest live beelden, het model ziet hem bij de ingang: goud, met het plaatje.
    const treffer = kaart.locator(`[data-bolo-treffer="${ingang}"]`);
    await expect(treffer).toBeVisible({ timeout: 45_000 });
    await expect(treffer).toContainText('zwarte pet en groen trainingsjack');
    await expect.poll(() => treffer.locator('img').evaluate(i => (i as HTMLImageElement).naturalWidth), { timeout: 10_000 }).toBeGreaterThan(300);
    expect(await treffer.locator('img').evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeLessThanOrEqual(768);
    await expect(kaart.locator(`[data-bolo-treffer="${zaal}"]`)).toHaveCount(0);
    // Volgen: elke 2 s kijken, het spoor, en de tegel van de ingang staat in goud; nog steeds gezien = geen tweede kaart.
    await expect(kaart.locator('[data-bolo-kijkt]')).toContainText('Volgt', { timeout: 15_000 });
    await expect(kaart.locator('[data-bolo-spoor]')).toContainText(ingang);
    await expect(page.locator(`[data-tegel="${ingang}"] [data-tegel-bolo]`).first()).toContainText('mogelijk gezien');
    await expect(treffer).toContainText('nog gezien om', { timeout: 20_000 });
    await expect(kaart.locator('[data-bolo-treffer]')).toHaveCount(1);
    // Plaatjes zonder treffer staan niet in de opslag.
    await expect.poll(() => [...opslag.keys()].filter(k => k.includes('/bolo/')).length, { timeout: 10_000 }).toBeLessThanOrEqual(3);

    // Meer informatie binnen: aanvullen; het model krijgt het mee.
    await kaart.locator('[data-bolo-aanvullen]').click();
    await kaart.getByLabel('Aanvulling op het signalement').fill('heeft nu een grijze rugzak');
    await kaart.getByRole('button', { name: 'Toevoegen', exact: true }).click();
    await expect(kaart.locator('[data-bolo-aanvullingen]')).toContainText('heeft nu een grijze rugzak');
    await expect.poll(() => vragen.some(v => v.includes('aangevuld: heeft nu een grijze rugzak')), { timeout: 20_000 }).toBe(true);
    expect(vragen.every(v => v.includes(signalement))).toBe(true);
    await page.screenshot({ path: 'test-results/bolo-beeld-computer.png', fullPage: true });

    // De beeldmuur (eigen scherm) toont de treffer ook.
    const muur = await browser.newPage({ storageState: await page.context().storageState(), viewport: { width: 1280, height: 800 } });
    await muur.goto(`/sak/beeld?project=${sr}&muur=1`);
    await expect(muur.locator(`[data-bolo-treffer="${ingang}"]`)).toBeVisible({ timeout: 15_000 });
    await muur.screenshot({ path: 'test-results/bolo-muur.png' });
    await muur.close();

    // In de meldkamer: bovenaan Binnen, goud; Klopt maakt de melding en opent hem.
    await page.goto(`/sak/meldkamer?project=${sr}`);
    const strook = page.getByLabel('BOLO', { exact: true });
    await expect(strook.locator(`[data-bolo-treffer="${ingang}"]`)).toBeVisible({ timeout: 15_000 });
    await expect(strook.locator('[data-bolo-strook-loopt]')).toContainText(signalement);
    await page.screenshot({ path: 'test-results/bolo-meldkamer-computer.png' });
    await strook.locator(`[data-bolo-treffer="${ingang}"]`).getByRole('button', { name: 'Klopt', exact: true }).click();
    await expect(page).toHaveURL(/[?&]m=/);
    await expect(page.getByText(`BOLO: gezien op ${ingang}`)).toBeVisible({ timeout: 15_000 });
    await expect(strook.locator(`[data-bolo-treffer="${ingang}"]`)).toHaveCount(0);
    await page.screenshot({ path: 'test-results/bolo-melding.png' });

    // Op de telefoon (mobiele meldkamer opent Beeld): past op 402 breed.
    const tel = await browser.newPage({ storageState: await page.context().storageState(), viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await tel.goto(`/sak/beeld?project=${sr}&van=mobiel`);
    await expect(tel.locator(`[data-bolo="${signalement}"] [data-bolo-spoor]`)).toContainText(ingang, { timeout: 15_000 });
    await past(tel, 'Beeld op de telefoon');
    await tel.locator(`[data-bolo="${signalement}"]`).scrollIntoViewIfNeeded();
    await tel.screenshot({ path: 'test-results/bolo-telefoon.png' });
    await tel.close();

    // Een camera valt weg: rood met de reden, niet stil "niets gevonden".
    for (const p of procs.splice(-2)) p.kill('SIGKILL');
    await page.goto(`/sak/beeld?project=${sr}`);
    await expect(kaart.locator('[data-bolo-waarom]')).toContainText("Geen van de camera's heeft nu beeld", { timeout: 30_000 });
    await page.goto(`/sak/meldkamer?project=${sr}`);
    await expect(page.locator('[data-bolo-strook-waarom]')).toContainText('AI kijkt niet mee');

    // Stoppen.
    await page.goto(`/sak/beeld?project=${sr}`);
    await kaart.getByRole('button', { name: 'Stoppen' }).click();
    await expect(paneel.locator('[data-bolo-leeg]')).toBeVisible();
    expect(fouten).toEqual([]);
  } finally {
    await page.request.put(`/api/sak/beeld/${sr}/ai`, { data: { aan: false } });
    await page.request.put(`/api/sak/beeld/${sr}/aan`, { data: { aan: false } });
    python(`from sak_api.db import pool
with pool().connection() as c:
    c.execute("delete from sak.sleutel where naam in ('AI_AANBIEDER', 'AI_MODEL', 'AI_EIGEN_ADRES')")
    c.execute("update sak.beeld_bolo set stand = 'gestopt', klaar_op = now() where stand = 'loopt'")`);
  }
});
