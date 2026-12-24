import { test, expect } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { inloggen, maakAccount, python, sineRegno, totp } from './helpers';

// Telefoonlijn (Boaz, 13-12 en 24-12-2026): iemand belt, Twilio vraagt SAK wat er
// moet gebeuren, het geluid komt live binnen en wordt uitgeschreven. Twilio en de
// spraakherkenner zijn nagebootst op localhost; er gaat niets naar buiten.

const TOKEN = 'e2e-twilio-token-' + randomUUID().slice(0, 8);
let nep: Server;
let adres = '';
let n = 0;
test.beforeAll(async () => {
  nep = createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      n += 1;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ text: n === 1 ? 'Er ligt iemand onwel bij de garderobe, hij reageert niet goed.' : 'Oké, we sturen EHBO, blijf bij hem.' }));
    });
  });
  await new Promise<void>(r => nep.listen(0, '127.0.0.1', () => r()));
  const a = nep.address();
  adres = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/v1`;
});
test.afterAll(() => {
  nep.close();
  python(`from sak_api.db import pool\nwith pool().connection() as c: c.execute("delete from sak.sleutel"); c.execute("update sak.telefoon_lijn set aan = false")`);
});

/** Een verzoek zoals Twilio het doet: formulier, handtekening over de publieke https-URL. */
function twilio(pad: string, velden: Record<string, string>) {
  const url = 'https://sak.example' + pad;
  const tekst = url + Object.keys(velden).sort().map(k => k + velden[k]).join('');
  return {
    form: velden,
    headers: { 'x-twilio-signature': createHmac('sha1', TOKEN).update(tekst).digest('base64'),
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'sak.example' },
  };
}

function mulaw(s: number): number {
  const teken = s < 0 ? 0x80 : 0;
  s = Math.min(Math.abs(s), 32635) + 0x84;
  const exp = Math.max(0, Math.floor(Math.log2(s)) - 7);
  return ~(teken | (exp << 4) | ((s >> (exp + 3)) & 0x0f)) & 0xff;
}
function frames(ms: number, luid: boolean): string[] {
  const uit: string[] = [];
  for (let i = 0; i < ms / 20; i++) {
    const b = Buffer.alloc(160);
    for (let k = 0; k < 160; k++) b[k] = mulaw(luid ? Math.round(8000 * Math.sin(2 * Math.PI * 440 * (i * 160 + k) / 8000)) : 0);
    uit.push(b.toString('base64'));
  }
  return uit;
}

test('telefoon · lijn instellen, iemand belt, live uitgeschreven in Gesprekken, afspelen en indelen', async ({ page, request }) => {
  test.setTimeout(90_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');

  // 1. Systeem: Twilio en de spraakherkenner.
  await inloggen(page, b, '/sak/systeem');
  await page.getByLabel('Code uit je authenticator-app').fill(totp(b.geheim));
  await page.getByRole('button', { name: 'Ontgrendel' }).click();
  await expect(page.locator('[data-ontgrendeld]')).toContainText('Wijzigen staat open');
  async function vul(veld: string, label: string, waarde: string, kies = false) {
    const rij = page.locator(`[data-veld="${veld}"]`);
    await rij.getByRole('button', { name: `Vul in: ${label}` }).click();
    if (kies) await rij.getByLabel(label, { exact: true }).selectOption(waarde);
    else await rij.getByLabel(label, { exact: true }).fill(waarde);
    await rij.getByRole('button', { name: 'Opslaan' }).click();
    await expect(rij.locator('[data-bron]')).toContainText('Hier ingevuld');
  }
  await vul('TWILIO_ACCOUNT_SID', 'Account SID', 'AC' + '0'.repeat(32));
  await vul('TWILIO_AUTH_TOKEN', 'Auth token', TOKEN);
  await vul('SPRAAK_AANBIEDER', 'Spraakherkenner', 'eigen', true);
  await vul('SPRAAK_ADRES', 'Adres eigen spraakserver', adres);
  await expect(page.locator('[data-dienst="twilio"]')).toContainText('/api/telefoon/twilio');

  // 2. Beheer → Koppelingen: de lijn.
  const sr = await sineRegno(page);
  const nummer = '085' + String(Date.now()).slice(-7);
  await page.goto(`/sak/beheer?project=${sr}&tab=koppelingen`);
  const lijn = page.getByRole('region', { name: 'Telefoonlijn' });
  await expect(lijn).toContainText('Twilio aangesloten');
  await expect(lijn.locator('[data-herkenner="aan"]')).toContainText('eigen/whisper-1');
  await lijn.getByLabel('Nummer van de lijn').fill(nummer);
  await lijn.getByLabel('Naam van de lijn').fill('Hulplijn Sine Regno');
  await lijn.getByLabel('Evenement van de lijn').selectOption(sr);
  await lijn.getByLabel('Naam doorschakelnummer 1', { exact: true }).fill('Meldkamer 1');
  await lijn.getByLabel('Doorschakelnummer 1', { exact: true }).fill('06 1234 5678');
  await lijn.getByLabel('Lijn aan').check();
  await expect(lijn.getByLabel('Lijn aan')).toBeChecked();
  await lijn.getByRole('button', { name: 'Opslaan' }).click();
  await expect(lijn.getByRole('status')).toHaveText('Opgeslagen');
  await page.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP ?? 'test-results'}/beheer-telefoonlijn.png`, fullPage: false });

  // 3. Iemand belt. SAK antwoordt met begroeting, stroom en doorschakelen.
  const sid = 'CA' + randomUUID().replace(/-/g, '');
  const beller = '316' + String(Date.now()).slice(-8);
  const r = await request.post('/api/telefoon/twilio', twilio('/api/telefoon/twilio', {
    CallSid: sid, From: '+' + beller, To: '+31' + nummer.slice(1), CallStatus: 'ringing' }));
  const twiml = await r.text();
  expect(twiml).toContain('<Stream url="wss://sak.example/api/telefoon/stroom"');
  expect(twiml).toContain('+31612345678</Number>');
  const p = Object.fromEntries([...twiml.matchAll(/<Parameter name="(\w+)" value="([^"]+)"\/>/g)].map(m => [m[1], m[2]]));
  expect((await request.post(`/api/telefoon/twilio/opgenomen?oproep=${p.oproep}&n=0`,
    twilio(`/api/telefoon/twilio/opgenomen?oproep=${p.oproep}&n=0`, { CallSid: sid }))).status()).toBe(204);

  // De meldkamer ziet het meteen.
  const mk = page;
  await mk.goto(`/sak/meldkamer?project=${sr}`);
  await mk.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  const rij = paneel.locator('[data-gesprek-rij]').filter({ hasText: '…' + beller.slice(-4) });
  await expect(rij).toContainText('Telefoon · beller …' + beller.slice(-4));
  await rij.getByRole('button').first().click();
  await expect(paneel.locator('[data-oproep="in gesprek"]')).toContainText('door Meldkamer 1');

  // 4. Het geluid (zoals Twilio Media Streams): beller praat, dan de meldkamer.
  const ws = new WebSocket('ws://127.0.0.1:8012/api/telefoon/stroom');
  await new Promise<void>((ok, nee) => { ws.onopen = () => ok(); ws.onerror = () => nee(new Error('websocket')); });
  ws.send(JSON.stringify({ event: 'start', start: { callSid: sid, customParameters: p } }));
  let t = 0;
  const stuk = (kant: string, ms: number, luid: boolean) => { for (const f of frames(ms, luid)) { ws.send(JSON.stringify({ event: 'media', media: { track: kant, timestamp: String(t), payload: f } })); t += 20; } };
  stuk('inbound', 1600, true); stuk('inbound', 1000, false);
  stuk('outbound', 1200, true); stuk('outbound', 1000, false);
  await expect(paneel.locator('[data-oproep="in gesprek"]')).toContainText('live uitschrijven');
  // Live: de zin van de beller staat er al terwijl het gesprek nog loopt.
  const lijnBeller = paneel.locator('[data-automatisch="telefoon"][data-richting="in"]');
  await expect(lijnBeller).toContainText('Er ligt iemand onwel bij de garderobe', { timeout: 15_000 });
  await expect(lijnBeller).toContainText('Uitgeschreven, controleer');
  await expect(paneel.locator('[data-automatisch="telefoon"][data-richting="uit"]')).toContainText('we sturen EHBO', { timeout: 15_000 });
  ws.send(JSON.stringify({ event: 'stop' }));
  ws.close();
  await request.post(`/api/telefoon/twilio/na?oproep=${p.oproep}`, twilio(`/api/telefoon/twilio/na?oproep=${p.oproep}`,
    { CallSid: sid, DialCallStatus: 'completed', CallStatus: 'in-progress' }));
  await expect(paneel.locator('[data-oproep="opgenomen"]')).toContainText('2 stukken spraak');

  // Afspelen: een echte WAV.
  const audio = lijnBeller.locator('audio');
  const src = await audio.getAttribute('src');
  const a = await mk.request.get(src!);
  expect(a.headers()['content-type']).toBe('audio/wav');
  expect((await a.body()).subarray(0, 4).toString()).toBe('RIFF');
  // Terugschrijven kan niet, en dat staat er.
  await expect(paneel.getByText('Een beller kun je niet terugschrijven')).toBeVisible();
  await paneel.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP ?? 'test-results'}/meldkamer-telefoon.png` });

  expect(fouten).toEqual([]);
});
