import { test, expect, type Page } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { inloggen, maakAccount, python, sineRegno } from './helpers';

// WhatsApp vanuit de meldkamer (Boaz, 14-12-2026): gesprek starten, taken aan
// een groep met afvinkknoppen, contacten met toestemming, sjablonen bij Meta.
// Tegen een nep-Meta op localhost:8013 (playwright.api.config.ts: WHATSAPP_API).

process.env.SAK_SLEUTEL ??= 'e2e-hoofdsleutel-alleen-voor-de-tests-0123456789';
const GEHEIM = 'e2e-app-geheim';
type Ontvangen = { pad: string; body: Record<string, any> };
const ontvangen: Ontvangen[] = [];
const sjablonen: Record<string, string> = {};
let meta: Server;

const fouten: string[] = [];
const bewaak = (p: Page) => p.on('pageerror', e => fouten.push(e.message));
const shot = async (p: Page, naam: string, heel = false) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png`, fullPage: heel });
};

function sleutels(zet: boolean) {
  python(`
import sys
from sak_api import sleutels
from sak_api.db import pool
w = {"WHATSAPP_TOKEN": "e2e-token-0123456789", "WHATSAPP_TELEFOON_ID": "1234567", "WHATSAPP_APP_GEHEIM": "${GEHEIM}",
     "WHATSAPP_VERIFIEER": "e2e-woord-0123456789", "WHATSAPP_WABA_ID": "7654321"}
with pool().connection() as c:
    c.execute("delete from sak.sleutel where naam like 'WHATSAPP%'")
    c.execute("delete from sak.whatsapp_sjabloon")
    if sys.argv[1] == "ja":
        for k, v in w.items():
            n, g, h = sleutels.versleutel(k, v)
            c.execute("insert into sak.sleutel (naam, nonce, versleuteld, hoofdsleutel, laatste, lengte) values (%s, %s, %s, %s, %s, %s)",
                      (k, n, g, h, v[-4:], len(v)))`, zet ? 'ja' : 'nee');
}

async function webhook(page: Page, value: object) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'x', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: '1234567' }, ...value } }] }] });
  const sig = 'sha256=' + createHmac('sha256', GEHEIM).update(body).digest('hex');
  const r = await page.request.post('/api/whatsapp/webhook', { data: body, headers: { 'x-hub-signature-256': sig, 'content-type': 'application/json' } });
  expect(r.ok()).toBeTruthy();
}

test.beforeAll(async () => {
  meta = createServer((req, res) => {
    let data = '';
    req.on('data', c => { data += c; });
    req.on('end', () => {
      const pad = req.url ?? '';
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET' && pad.includes('message_templates')) {
        res.end(JSON.stringify({ data: Object.entries(sjablonen).map(([name, status]) => ({ name, status, language: 'nl' })) }));
        return;
      }
      const body = data ? JSON.parse(data) : {};
      ontvangen.push({ pad, body });
      if (pad.includes('message_templates')) { sjablonen[body.name] = 'PENDING'; res.end(JSON.stringify({ id: '1', status: 'PENDING' })); return; }
      res.end(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }));
    });
  }).listen(8013, '127.0.0.1');
  sleutels(true);
});

test.afterAll(async () => {
  sleutels(false);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.whatsapp_contact set afgemeld = now() where afgemeld is null")`);
  await new Promise(r => meta.close(r));
});

test('whatsapp · sjablonen, contact, taak aan schoonmaak afvinken, gesprek starten', async ({ page }) => {
  test.setTimeout(120_000);
  bewaak(page);
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/beheer');
  await expect(page).toHaveURL(/\/sak\/beheer/);
  // De sleutels staan in de database; de server leest ze binnen 15 s.
  await expect.poll(async () => (await (await page.request.get('/api/sak/whatsapp')).json()).aangesloten, { timeout: 25_000 }).toBe(true);
  const pid = await sineRegno(page);
  await page.request.put('/api/sak/whatsapp', { data: { project: pid } });
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.whatsapp_contact set afgemeld = now() where afgemeld is null")`);

  // Beheer: de SAK-sjablonen aanvragen bij Meta; Meta keurt goed; stand vernieuwen.
  await page.goto(`/sak/beheer?project=${pid}&tab=koppelingen`);
  const wa = page.getByRole('region', { name: 'WhatsApp' }).or(page.locator('section[aria-label="WhatsApp"]'));
  const sj = wa.getByRole('group', { name: 'Sjablonen' });
  await expect(sj.locator('[data-sjabloon="sak_taak"]')).toContainText('nog niet aangevraagd');
  await sj.getByRole('button', { name: 'Aanvragen bij Meta' }).click();
  await expect(sj.locator('[data-sjabloon="sak_taak"]')).toContainText('wacht op Meta');
  const aanvraag = ontvangen.find(o => o.pad.includes('message_templates') && o.body.name === 'sak_taak')!;
  expect(aanvraag.body.category).toBe('UTILITY');
  sjablonen.sak_bericht = 'APPROVED'; sjablonen.sak_taak = 'APPROVED';
  await sj.getByRole('button', { name: 'Stand vernieuwen' }).click();
  await expect(sj.locator('[data-sjabloon="sak_taak"]')).toContainText('goedgekeurd');
  await expect(wa.getByRole('group', { name: 'Ontvangstbevestiging' }).getByRole('checkbox')).toBeChecked();
  await wa.scrollIntoViewIfNeeded();
  if (process.env.SCHERMAFDRUK_MAP) await wa.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/beheer-whatsapp.png` });

  // Meldkamer: Gesprekken → Contacten: Piet van de schoonmaak, alleen met toestemming.
  const c = maakAccount('Sam Centralist', 'centralist');
  const mk = await page.context().browser()!.newPage({ viewport: { width: 1440, height: 900 } });
  bewaak(mk);
  await inloggen(mk, c, `/sak/meldkamer?project=${pid}`);
  await mk.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  await paneel.getByRole('tab', { name: 'Contacten' }).click();
  const piet = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  await paneel.getByLabel('Naam contact').fill('Piet Poets');
  await paneel.getByLabel('06-nummer contact').fill('0' + piet.slice(2));
  await paneel.getByLabel('Groep contact').selectOption('schoonmaak');
  await expect(paneel.getByRole('button', { name: 'Toevoegen' })).toBeDisabled();       // eerst toestemming
  await paneel.getByRole('checkbox').check();
  await paneel.getByRole('button', { name: 'Toevoegen' }).click();
  await expect(paneel.getByRole('list', { name: 'Contacten' })).toContainText('Piet Poets');
  await expect(paneel).toContainText('…' + piet.slice(-4));
  await expect(paneel).not.toContainText(piet.slice(2));                                  // niet het hele nummer
  await shot(mk, 'meldkamer-whatsapp-contacten');

  // Taken → een taak aan de hele groep Schoonmaak.
  await paneel.getByRole('tab', { name: 'Taken' }).click();
  await paneel.getByRole('button', { name: 'Taak via WhatsApp' }).click();
  await paneel.getByLabel('Taak', { exact: true }).fill('Kotsen opruimen bij toilet hal 2');
  await paneel.getByLabel('Plek').fill('Hal 2');
  await paneel.getByRole('button', { name: /^Schoonmaak \(/ }).click();
  await shot(mk, 'meldkamer-whatsapp-taak-maken');
  await paneel.getByRole('button', { name: 'Verstuur naar 1' }).click();
  const regel = paneel.locator('[data-taak]').filter({ hasText: 'Piet Poets' }).first();
  await expect(regel).toHaveAttribute('data-status', 'Verstuurd');
  // De postbode stuurt het taak-sjabloon met drie knoppen.
  await expect.poll(() => ontvangen.filter(o => o.body.to === piet).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const tpl = ontvangen.filter(o => o.body.to === piet).at(-1)!.body.template;
  expect(tpl.name).toBe('sak_taak');
  const payloads: string[] = tpl.components.slice(1).map((k: any) => k.parameters[0].payload);

  // Piet tikt "Ik pak het op" in WhatsApp: de meldkamer ziet het meteen.
  await webhook(mk, { contacts: [{ profile: { name: 'Piet' }, wa_id: piet }], messages: [{
    from: piet, id: `wamid.${randomUUID()}`, type: 'button', button: { payload: payloads[0], text: 'Ik pak het op' } }] });
  await expect(regel).toHaveAttribute('data-status', 'Opgepakt', { timeout: 15_000 });
  await shot(mk, 'meldkamer-whatsapp-taak-opgepakt');
  await webhook(mk, { contacts: [{ profile: { name: 'Piet' }, wa_id: piet }], messages: [{
    from: piet, id: `wamid.${randomUUID()}`, type: 'text', text: { body: 'klaar' } }] });
  await expect(regel).toHaveAttribute('data-status', 'Afgerond', { timeout: 15_000 });

  // De taak hoort bij een melding (soort Taak), met de stand en de tijdlijn.
  await regel.locator('xpath=../..').getByRole('button').first().click();
  await expect(mk.getByText('Taken via WhatsApp').first()).toBeVisible();
  await expect(mk.getByText(/Afgerond: Kotsen opruimen/).first()).toBeVisible();
  await shot(mk, 'meldkamer-whatsapp-taak-melding');

  // Nieuw gesprek met een nummer: via het sjabloon, en daarna in de lijst.
  await paneel.getByRole('tab', { name: 'Nieuw' }).click();
  const kees = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  await paneel.getByLabel('Telefoonnummer').fill('+' + kees);
  await paneel.getByLabel('Naam', { exact: true }).fill('Kees');
  await paneel.getByLabel('Eerste bericht').fill('Hier de beveiliging. Je jas ligt bij de garderobe.');
  await shot(mk, 'meldkamer-whatsapp-nieuw');
  await paneel.getByRole('button', { name: 'Start gesprek' }).click();
  await expect(paneel.getByRole('tab', { name: 'Gesprekken' })).toHaveAttribute('aria-selected', 'true');
  await expect(paneel).toContainText('WhatsApp · Kees');
  await expect.poll(() => ontvangen.filter(o => o.body.to === kees).length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(ontvangen.filter(o => o.body.to === kees)[0].body.template.name).toBe('sak_bericht');
  await shot(mk, 'meldkamer-whatsapp-gesprek');

  // Het paneel zelf steekt niet uit (de grote meldkamer is niet voor telefoons; daar is /sak/meldkamer/mobiel).
  expect(await paneel.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  expect(fouten).toEqual([]);
});

test('whatsapp · medewerker zet taken via WhatsApp zelf aan in de app', async ({ browser }) => {
  const jan = maakAccount('Jan Beveiliger', 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Hoofdingang"))`, jan.email);
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const tel = await ctx.newPage();
  bewaak(tel);
  await inloggen(tel, jan, '/');
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  await expect.poll(async () => (await (await tel.request.get('/api/mobiel/whatsapp')).json()).aangesloten, { timeout: 25_000 }).toBe(true);
  await tel.reload();
  await tel.getByRole('button', { name: 'Taken ook via WhatsApp krijgen?' }).click();
  await tel.getByLabel('Je 06-nummer').fill('06 1234 5678');
  await shot(tel, 'mobiel-whatsapp-aanzetten');
  await tel.getByRole('button', { name: 'Aanzetten', exact: true }).click();
  await expect(tel.locator('[data-whatsapp="aan"]')).toContainText('…5678');
  await shot(tel, 'mobiel-whatsapp-aan');
  await tel.getByRole('button', { name: 'Uitzetten' }).click();
  await expect(tel.locator('[data-whatsapp="uit"]')).toBeVisible();
  expect(fouten).toEqual([]);
  await ctx.close();
});

// Boaz, 15-12-2026: wie het nummer appt is op het feest, dus geen "bel 112" in de
// automatische antwoorden; wel als het nummer niet bemand is. Plus informatie
// doorgeven aan groepen, en eigen teksten voor de statusupdates.
test('whatsapp · automatische antwoorden zonder 112, informatie aan een groep', async ({ page }) => {
  test.setTimeout(120_000);
  bewaak(page);
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/beheer');
  await expect.poll(async () => (await (await page.request.get('/api/sak/whatsapp')).json()).aangesloten, { timeout: 25_000 }).toBe(true);
  const pid = await sineRegno(page);
  await page.request.put('/api/sak/whatsapp', { data: { project: pid } });
  sjablonen.sak_bericht = 'APPROVED'; sjablonen.sak_taak = 'APPROVED'; sjablonen.sak_info = 'APPROVED'; sjablonen.sak_status = 'APPROVED';
  await page.request.post('/api/sak/whatsapp/sjablonen/vernieuwen');
  await page.goto(`/sak/beheer?project=${pid}&tab=koppelingen`);

  const wa = page.locator('section[aria-label="WhatsApp"]');
  const auto = wa.getByRole('group', { name: 'Automatische antwoorden' });
  await expect(auto.getByLabel('Tekst ontvangstbevestiging')).not.toHaveValue(/112/);
  await expect(auto.getByLabel('Tekst niet bemand')).toHaveValue(/bel 112/);
  await auto.getByText('Statusupdates aan melders').click();
  const opgepakt = auto.getByLabel('Statusupdate: De meldkamer pakt de melding op');
  await expect(opgepakt).toHaveValue('Je melding {nr} is opgepakt door de meldkamer. We kijken ernaar.');
  await opgepakt.fill('We zijn met je melding {nr} bezig.');
  await auto.getByRole('button', { name: 'Statusteksten opslaan' }).click();
  await expect(auto.getByText('1 eigen tekst')).toBeVisible();
  await expect(wa.getByRole('group', { name: 'Sjablonen' }).locator('[data-sjabloon="sak_info"]')).toContainText('goedgekeurd');
  await auto.scrollIntoViewIfNeeded();
  if (process.env.SCHERMAFDRUK_MAP) await auto.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/beheer-automatische-antwoorden.png` });
  await auto.getByRole('button', { name: 'Standaardtekst terug' }).click();
  await auto.getByRole('button', { name: 'Statusteksten opslaan' }).click();
  await expect(auto.getByText('· standaard')).toBeVisible();

  // Meldkamer: Info → aan de hele groep Organisatie.
  const c = maakAccount('Sam Centralist', 'centralist');
  const mk = await page.context().browser()!.newPage({ viewport: { width: 1440, height: 900 } });
  bewaak(mk);
  await inloggen(mk, c, `/sak/meldkamer?project=${pid}`);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.whatsapp_contact set afgemeld = now() where afgemeld is null")`);
  const nummers: string[] = [];
  for (const [naam, groep] of [['Olga Organisatie', 'organisatie'], ['Otto Organisatie', 'organisatie'], ['Piet Poets', 'schoonmaak']]) {
    const nr = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
    nummers.push(nr);
    const r = await mk.request.post('/api/sak/whatsapp/contacten', { data: { id: randomUUID(), project: pid, naam, telefoon: '+' + nr, groep, toestemming: true } });
    expect(r.ok()).toBeTruthy();
  }
  await mk.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  await paneel.getByRole('tab', { name: 'Info' }).click();
  await paneel.getByLabel('Informatie', { exact: true }).fill('De nooduitgang bij hal 2 is dicht. Stuur mensen via de hoofdingang.');
  await paneel.getByRole('button', { name: /^Organisatie \(/ }).click();
  await shot(mk, 'meldkamer-whatsapp-info');
  await paneel.getByRole('button', { name: 'Verstuur naar 2' }).click();
  await expect(paneel.getByRole('status')).toContainText('Verstuurd naar 2.');
  await expect.poll(() => ontvangen.filter(o => o.body.to === nummers[1]).length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(ontvangen.filter(o => o.body.to === nummers[0]).at(-1)!.body.template.name).toBe('sak_info');
  expect(ontvangen.filter(o => o.body.to === nummers[2])).toEqual([]);                    // schoonmaak niet
  await shot(mk, 'meldkamer-whatsapp-info-verstuurd');
  expect(await paneel.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  expect(fouten).toEqual([]);
});

// Boaz, 15-12-2026: een sjabloon om een gesprek te starten, en extern personeel aansturen.
test('whatsapp · inzetverzoek aan extern met eigen knoppen, gesprek starten met het evenement', async ({ page }) => {
  test.setTimeout(120_000);
  bewaak(page);
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/beheer');
  await expect.poll(async () => (await (await page.request.get('/api/sak/whatsapp')).json()).aangesloten, { timeout: 25_000 }).toBe(true);
  const pid = await sineRegno(page);
  await page.request.put('/api/sak/whatsapp', { data: { project: pid } });
  for (const n of ['sak_bericht', 'sak_taak', 'sak_gesprek', 'sak_inzet', 'sak_dienst', 'sak_info', 'sak_status']) sjablonen[n] = 'APPROVED';
  await page.request.post('/api/sak/whatsapp/sjablonen/vernieuwen');
  await page.goto(`/sak/beheer?project=${pid}&tab=koppelingen`);
  const sj = page.locator('section[aria-label="WhatsApp"]').getByRole('group', { name: 'Sjablonen' });
  for (const n of ['sak_gesprek', 'sak_inzet', 'sak_dienst']) await expect(sj.locator(`[data-sjabloon="${n}"]`)).toContainText('goedgekeurd');
  await sj.scrollIntoViewIfNeeded();
  if (process.env.SCHERMAFDRUK_MAP) await sj.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/beheer-sjablonen.png` });

  const c = maakAccount('Sam Centralist', 'centralist');
  const mk = await page.context().browser()!.newPage({ viewport: { width: 1440, height: 900 } });
  bewaak(mk);
  await inloggen(mk, c, `/sak/meldkamer?project=${pid}`);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.whatsapp_contact set afgemeld = now() where afgemeld is null")`);
  const agent = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  expect((await mk.request.post('/api/sak/whatsapp/contacten', { data: { id: randomUUID(), project: pid, naam: 'Wijkagent Willem', telefoon: '+' + agent, groep: 'extern', toestemming: true } })).ok()).toBeTruthy();

  await mk.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  await paneel.getByRole('tab', { name: 'Taken' }).click();
  await paneel.getByRole('button', { name: 'Taak via WhatsApp' }).click();
  await paneel.getByRole('radio', { name: 'Inzetverzoek' }).click();
  await paneel.getByLabel('Taak', { exact: true }).fill('Persoon weigert te vertrekken');
  await paneel.getByLabel('Plek').fill('Hoofdingang');
  await paneel.getByRole('button', { name: /^Extern \(/ }).click();
  await expect(paneel.getByRole('form', { name: 'Taak via WhatsApp' })).toContainText('Ik kom eraan, Afgehandeld en Kan niet');
  await shot(mk, 'meldkamer-whatsapp-inzet');
  await paneel.getByRole('button', { name: 'Verstuur naar 1' }).click();
  const regel = paneel.locator('[data-taak]').filter({ hasText: 'Wijkagent Willem' }).first();
  await expect(regel).toHaveAttribute('data-status', 'Verstuurd');
  await expect.poll(() => ontvangen.filter(o => o.body.to === agent).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const tpl = ontvangen.filter(o => o.body.to === agent).at(-1)!.body.template;
  expect(tpl.name).toBe('sak_inzet');
  await webhook(mk, { contacts: [{ profile: { name: 'Willem' }, wa_id: agent }], messages: [{
    from: agent, id: `wamid.${randomUUID()}`, type: 'button', button: { payload: tpl.components[1].parameters[0].payload, text: 'Ik kom eraan' } }] });
  await expect(regel).toHaveAttribute('data-status', 'Opgepakt', { timeout: 15_000 });
  await expect(regel).toContainText('Komt eraan');
  await shot(mk, 'meldkamer-whatsapp-inzet-komt');

  // Nieuw gesprek: het gesprek-sjabloon, met de naam van het evenement.
  await paneel.getByRole('tab', { name: 'Nieuw' }).click();
  const kees = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  await paneel.getByLabel('Telefoonnummer').fill('+' + kees);
  await paneel.getByLabel('Eerste bericht').fill('Je jas ligt bij de garderobe.');
  await paneel.getByRole('button', { name: 'Start gesprek' }).click();
  await expect.poll(() => ontvangen.filter(o => o.body.to === kees).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const g = ontvangen.filter(o => o.body.to === kees)[0].body.template;
  expect(g.name).toBe('sak_gesprek');
  expect(g.components[0].parameters.map((p: any) => p.text)).toEqual(['Sine Regno', 'Je jas ligt bij de garderobe.']);
  expect(fouten).toEqual([]);
});

// Boaz, 15-12-2026: "zolang een gesprek bewaard is of open staat, niet is verwijderd of het
// evenement nog loopt moet het gesprek ook blijven bestaan. de whatsapp gesprekken moeten ook
// in de rapportages komen."
test('whatsapp · gesprek blijft na sluiten, gaat weer open, bewaren, en staat in het rapport', async ({ page }) => {
  test.setTimeout(120_000);
  bewaak(page);
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/beheer');
  await expect.poll(async () => (await (await page.request.get('/api/sak/whatsapp')).json()).aangesloten, { timeout: 25_000 }).toBe(true);
  const pid = await sineRegno(page);
  await page.request.put('/api/sak/whatsapp', { data: { project: pid } });

  const nr = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const k = randomUUID().slice(0, 6);
  const bericht = (tekst: string) => ({ contacts: [{ profile: { name: 'Lotte' }, wa_id: nr }],
    messages: [{ from: nr, id: `wamid.${randomUUID()}`, timestamp: '1', type: 'text', text: { body: tekst } }] });
  await webhook(page, bericht(`Mijn jas is weg, zwart met bontkraag ${k}`));

  const c = maakAccount('Sam Centralist', 'centralist');
  const mk = await page.context().browser()!.newPage({ viewport: { width: 1440, height: 900 } });
  bewaak(mk);
  await inloggen(mk, c, `/sak/meldkamer?project=${pid}`);
  await mk.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  const rij = paneel.locator('[data-gesprek-rij]').filter({ hasText: '…' + nr.slice(-4) });
  await rij.getByRole('button', { name: /Lotte/ }).click();
  await rij.getByRole('button', { name: 'Los bericht' }).click();
  await rij.getByRole('button', { name: 'Bewaren' }).click();
  await expect(rij.getByRole('button', { name: 'Niet meer bewaren' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rij.getByRole('img', { name: 'Bewaard' })).toBeVisible();
  await rij.getByRole('button', { name: 'Gesprek sluiten' }).click();
  await expect(rij.getByText('Schrijft deze persoon weer, dan gaat het vanzelf open.')).toBeVisible();
  await shot(mk, 'meldkamer-gesprek-gesloten-bewaard');

  // Dicht en uit de open lijst, maar niet weg: onder "Gesloten".
  await paneel.getByRole('button', { name: 'Sluit gesprekken' }).click();
  await mk.getByRole('button', { name: /Gesprekken/ }).click();
  await expect(rij).toHaveCount(0);
  await paneel.getByRole('button', { name: /^Gesloten \(/ }).click();
  await expect(rij).toHaveAttribute('data-gesloten', '');

  // Lotte appt opnieuw: hetzelfde gesprek gaat open, met het eerste bericht er nog in.
  await webhook(page, bericht(`Is hij al gevonden? ${k}`));
  await expect(rij).not.toHaveAttribute('data-gesloten', '', { timeout: 15_000 });
  await rij.getByRole('button', { name: /Lotte/ }).click();
  await expect(rij.getByText(`Mijn jas is weg, zwart met bontkraag ${k}`)).toBeVisible();
  await expect(rij.getByText(`Is hij al gevonden? ${k}`)).toBeVisible();
  await rij.getByLabel('Antwoord aan de melder').fill(`Ja, hij ligt bij de garderobe ${k}`);
  await rij.getByRole('button', { name: 'Stuur' }).click();
  await expect(rij.getByText(`Ja, hij ligt bij de garderobe ${k}`)).toBeVisible();
  await shot(mk, 'meldkamer-gesprek-weer-open');
  expect(await paneel.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);

  // Het rapport: het gesprek woord voor woord, en in de tijdlijn.
  await mk.goto(`/sak/rapport?project=${pid}`);
  const sectie = mk.getByRole('region', { name: 'Gesprekken: WhatsApp en meldpagina' });
  const blok = sectie.locator('[data-rapport-gesprek]').filter({ hasText: `bontkraag ${k}` });
  await expect(blok).toContainText(`Is hij al gevonden? ${k}`);
  await expect(blok).toContainText(`Ja, hij ligt bij de garderobe ${k}`);
  await expect(blok).toContainText('bewaard');
  await expect(blok).not.toContainText(nr);                     // alleen de laatste cijfers
  await expect(mk.getByRole('region', { name: 'Volledige tijdlijn' })).toContainText(`WhatsApp: Is hij al gevonden? ${k}`);
  await blok.scrollIntoViewIfNeeded();
  if (process.env.SCHERMAFDRUK_MAP) await blok.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/rapport-gesprekken.png` });
  expect(fouten).toEqual([]);
});

test('whatsapp · een nieuw bericht valt op: geluid, kaartje, titel, pop-up, en goud in het gesprek', async ({ page }) => {
  test.setTimeout(120_000);
  bewaak(page);
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/beheer');
  await expect.poll(async () => (await (await page.request.get('/api/sak/whatsapp')).json()).aangesloten, { timeout: 25_000 }).toBe(true);
  const pid = await sineRegno(page);
  await page.request.put('/api/sak/whatsapp', { data: { project: pid } });

  const nr = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const k = randomUUID().slice(0, 6);
  const bericht = (tekst: string) => ({ contacts: [{ profile: { name: 'Noor' }, wa_id: nr }],
    messages: [{ from: nr, id: `wamid.${randomUUID()}`, timestamp: '1', type: 'text', text: { body: tekst } }] });

  // De centralist staat op "Alle opdrachtgevers", met de meldkamer achter een ander venster.
  const mk = await page.context().browser()!.newPage({ viewport: { width: 1440, height: 900 } });
  bewaak(mk);
  await mk.addInitScript(() => {
    const w = window as unknown as { __sakGeluid: string[]; __popups: { titel: string; tekst: string }[]; Notification: unknown };
    w.__sakGeluid = []; w.__popups = [];
    class NepMelding { static permission = 'granted'; static requestPermission = async () => 'granted'; onclick: (() => void) | null = null;
      constructor(titel: string, o: { body: string }) { w.__popups.push({ titel, tekst: o.body }); } close() {} }
    w.Notification = NepMelding;
    document.hasFocus = () => false;
  });
  const c = maakAccount('Sam Centralist', 'centralist');
  await inloggen(mk, c, '/sak/meldkamer?project=all');
  await mk.locator('header').click({ position: { x: 600, y: 20 } });
  await expect(mk.getByRole('button', { name: 'Geluid uitzetten' })).toContainText('Geluid aan');
  await expect(mk.getByRole('button', { name: /Pop-up aan/ })).toBeVisible();
  await mk.waitForTimeout(600);

  await webhook(page, bericht(`Er ligt iemand op de grond bij de garderobe ${k}`));
  const kaartje = mk.getByRole('region', { name: 'Nieuwe berichten' }).locator('[data-bericht-kaartje]').filter({ hasText: '…' + nr.slice(-4) });
  await expect(kaartje).toContainText(`Er ligt iemand op de grond bij de garderobe ${k}`, { timeout: 15_000 });
  await expect(kaartje).toContainText('Nieuw WhatsApp-bericht');
  await expect(kaartje).toContainText('Bij Sine Regno');                      // niet het gekozen evenement
  await expect.poll(() => mk.evaluate(() => (window as unknown as { __sakGeluid: string[] }).__sakGeluid)).toContain('bericht');
  await expect.poll(() => mk.evaluate(() => (window as unknown as { __popups: { tekst: string }[] }).__popups.map(p => p.tekst).join('|'))).toContain(`garderobe ${k}`);
  await expect.poll(() => mk.title()).toMatch(/Bericht van Noor|✉\d+ SAK · Meldkamer/);
  await shot(mk, 'meldkamer-nieuw-bericht-kaartje');

  // Openen: naar het evenement, Gesprekken open, het gesprek uitgeklapt, het bericht goud.
  await kaartje.getByRole('button', { name: 'Openen' }).click();
  await expect(mk).toHaveURL(new RegExp(`project=${pid}`));
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  const rij = paneel.locator('[data-gesprek-rij]').filter({ hasText: '…' + nr.slice(-4) });
  const eerste = rij.locator('[data-richting="in"]').filter({ hasText: `garderobe ${k}` });
  await expect(eerste).toHaveAttribute('data-nieuw', '');
  await expect(rij.getByRole('separator', { name: 'Nieuwe berichten' })).toBeVisible();
  await expect(kaartje).toHaveCount(0);                                        // gelezen: geen kaartje meer

  // Terwijl het gesprek open staat, komt er nog een bericht: ook dat valt op, in het gesprek.
  const voor = await mk.evaluate(() => (window as unknown as { __sakGeluid: string[] }).__sakGeluid.length);
  await webhook(page, bericht(`Hij reageert niet meer ${k}`));
  const tweede = rij.locator('[data-richting="in"]').filter({ hasText: `Hij reageert niet meer ${k}` });
  await expect(tweede).toHaveAttribute('data-nieuw', '', { timeout: 15_000 });
  await expect.poll(() => mk.evaluate(() => (window as unknown as { __sakGeluid: string[] }).__sakGeluid.length)).toBeGreaterThan(voor);
  await shot(mk, 'meldkamer-nieuw-bericht-in-gesprek');

  // Antwoorden: dan is het gezien, het goud gaat eraf.
  await rij.getByLabel('Antwoord aan de melder').fill(`We komen eraan ${k}`);
  await rij.getByRole('button', { name: 'Stuur' }).click();
  await expect(rij.locator('[data-nieuw]')).toHaveCount(0);
  await rij.getByRole('button', { name: 'Gesprek sluiten' }).click();
  expect(fouten).toEqual([]);
});

// Boaz, 17-12-2026: een team meldt zich zelf aan met de groepscode. "ik voeg een
// team schoonmakers toe [...] je opent met 0101. dan moet sak de naam en nummer in
// de schoonmakers groep zetten zodat de aansturing weer centraal gaat".
test('whatsapp · team meldt zich aan met de groepscode en krijgt de taak', async ({ page }) => {
  test.setTimeout(120_000);
  bewaak(page);
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/beheer');
  await expect.poll(async () => (await (await page.request.get('/api/sak/whatsapp')).json()).aangesloten, { timeout: 25_000 }).toBe(true);
  const pid = await sineRegno(page);
  await page.request.put('/api/sak/whatsapp', { data: { project: pid } });
  sjablonen.sak_bericht = 'APPROVED'; sjablonen.sak_taak = 'APPROVED';
  await page.request.post('/api/sak/whatsapp/sjablonen/vernieuwen');
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.whatsapp_contact set afgemeld = now() where afgemeld is null")`);

  // Beheer → Groepen en posities: groep Schoonmakers met code, werkplek Schoonmaak.
  const groep = 'Schoonmakers ' + randomUUID().slice(0, 4);
  const code = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  await page.goto(`/sak/beheer?project=${pid}&tab=indeling`);
  const groepen = page.locator('section[aria-label="Groepen"]');
  await groepen.getByLabel('Nieuwe groep').fill(groep);
  await groepen.getByRole('button', { name: 'Toevoegen' }).click();
  await groepen.getByRole('button', { name: `WhatsApp-code voor ${groep}` }).click();
  const vorm = groepen.getByRole('form', { name: `WhatsApp-code ${groep}` });
  await vorm.getByLabel('Groepscode').fill(code);
  await vorm.getByLabel('Werkplek van de groep').selectOption('schoonmaak');
  await shot(page, 'beheer-groepscode-invullen');
  await vorm.getByRole('button', { name: 'Opslaan' }).click();
  const rij = groepen.locator(`[data-groep="${groep}"]`);
  await expect(rij.locator(`[data-groepscode="${code}"]`)).toContainText('nog niemand aangemeld');

  // Fatima appt het SAK-nummer: "<code> Fatima de Wit". Ze krijgt een welkom.
  const fatima = '316' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  await webhook(page, { contacts: [{ profile: { name: 'Fatty' }, wa_id: fatima }], messages: [{
    from: fatima, id: `wamid.${randomUUID()}`, type: 'text', text: { body: `${code} Fatima de Wit` } }] });
  await expect.poll(() => ontvangen.filter(o => o.body.to === fatima).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const welkom = ontvangen.filter(o => o.body.to === fatima)[0].body.text.body as string;
  expect(welkom).toContain(`Je bent aangemeld bij ${groep}`);
  await page.reload();
  await expect(groepen.locator(`[data-groep="${groep}"] [data-groepscode="${code}"]`)).toContainText('1 aangemeld');
  await groepen.locator(`[data-groep="${groep}"]`).scrollIntoViewIfNeeded();
  if (process.env.SCHERMAFDRUK_MAP) await groepen.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/beheer-groepscode.png` });

  // Meldkamer: ze staat bij Contacten in de groep, en de taak gaat naar de hele groep.
  const c = maakAccount('Sam Centralist', 'centralist');
  const mk = await page.context().browser()!.newPage({ viewport: { width: 1440, height: 900 } });
  bewaak(mk);
  await inloggen(mk, c, `/sak/meldkamer?project=${pid}`);
  await mk.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  await paneel.getByRole('tab', { name: 'Contacten' }).click();
  const contact = paneel.getByRole('listitem').filter({ hasText: '…' + fatima.slice(-4) });   // op nummer: eerdere tests lieten ook een Fatima achter
  await expect(contact).toContainText(`${groep} · zelf aangemeld met code ${code}`);
  await shot(mk, 'meldkamer-groepscode-contacten');
  await paneel.getByRole('tab', { name: 'Taken' }).click();
  await paneel.getByRole('button', { name: 'Taak via WhatsApp' }).click();
  await paneel.getByLabel('Taak', { exact: true }).fill('Glas opruimen bij de bar');
  await paneel.getByRole('button', { name: `${groep} (1)` }).click();
  await shot(mk, 'meldkamer-groepscode-taak');
  await paneel.getByRole('button', { name: 'Verstuur naar 1' }).click();
  const regel = paneel.locator('div:has(> button:has-text("Glas opruimen bij de bar")) [data-taak]').filter({ hasText: 'Fatima de Wit' }).first();
  await expect(regel).toHaveAttribute('data-status', 'Verstuurd');
  // Ze schreef net: binnen 24 uur, dus echte knoppen. "klaar" terug zet de stand.
  await expect.poll(() => ontvangen.filter(o => o.body.to === fatima && o.body.type === 'interactive').length, { timeout: 15_000 }).toBe(1);
  await webhook(mk, { contacts: [{ profile: { name: 'Fatty' }, wa_id: fatima }], messages: [{
    from: fatima, id: `wamid.${randomUUID()}`, type: 'text', text: { body: 'klaar' } }] });
  await expect(regel).toHaveAttribute('data-status', 'Afgerond', { timeout: 15_000 });
  await shot(mk, 'meldkamer-groepscode-afgerond');
  expect(fouten).toEqual([]);
});
